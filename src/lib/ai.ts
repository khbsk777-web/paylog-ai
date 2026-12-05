// AI（カテゴリ分類・月の分析）
//  - アカウント版（Supabase）：サーバーのAI関数（Gemini）
//  - claude.ai のページ版：Claude に直接たずねる（APIキー不要。本人のClaude利用枠を使う）
// どちらも送るのは「店名・金額・カテゴリ別の合計」だけ。失敗しても取り込みは止めない。

import { CATEGORIES, categoryById } from './core/categories';
import { byCategory, inMonth, prevMonthKey, total } from './core/stats';
import type { Transaction } from './core/types';
import { AiError, askClaudeJson, isClaudeHost } from './claudeHost';
import { supabase } from './supabase';

let claudeAiEnabled = true;
export const setClaudeAiEnabled = (v: boolean) => {
  claudeAiEnabled = v;
};
export const claudeAiAvailable = () => !supabase && isClaudeHost() && claudeAiEnabled;

const IDS = CATEGORIES.map((c) => c.id);

export async function aiCategorize(merchants: string[]): Promise<Record<string, string>> {
  const list = merchants.slice(0, 50);
  if (list.length === 0) return {};
  if (supabase) {
    try {
      const { data, error } = await supabase.functions.invoke('ai-insights', { body: { mode: 'categorize', merchants: list } });
      return error || !data?.result ? {} : (data.result as Record<string, string>);
    } catch {
      return {};
    }
  }
  if (!claudeAiAvailable()) return {};
  try {
    const out = await askClaudeJson<Record<string, string>>(
      `日本の店舗名を家計簿のカテゴリに分類してください。カテゴリIDは次のどれか1つ：${IDS.join(', ')}` +
        `（${CATEGORIES.map((c) => `${c.id}=${c.name}`).join('、')}）。分からなければ other。\n` +
        `JSONオブジェクト {"店舗名":"カテゴリID"} だけを返してください。\n店舗名：\n` +
        list.map((m) => `- ${m}`).join('\n'),
      true,
    );
    const result: Record<string, string> = {};
    for (const m of list) {
      const v = out?.[m];
      result[m] = typeof v === 'string' && IDS.includes(v) ? v : 'other';
    }
    return result;
  } catch {
    return {};
  }
}

export interface Insight {
  summary: string;
  good: string[];
  waste: string[];
  tips: string[];
}

function summarize(txs: Transaction[]) {
  const shops: Record<string, number> = {};
  txs
    .filter((t) => t.status !== 'cancelled')
    .forEach((t) => (shops[t.merchant] = (shops[t.merchant] ?? 0) + (t.direction === 'refund' ? -t.amount : t.amount)));
  const byCat = Object.fromEntries(Object.entries(byCategory(txs)).map(([k, v]) => [categoryById(k).name, v]));
  return {
    合計: total(txs),
    件数: txs.length,
    カテゴリ別: byCat,
    よく使う店: Object.entries(shops).sort((a, b) => b[1] - a[1]).slice(0, 10),
  };
}

const strList = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 5) : []);

/** その月の分析（claude.ai のページ版） */
export async function claudeInsights(all: Transaction[], ym: string): Promise<Insight> {
  if (!claudeAiAvailable()) throw new AiError('unavailable', 'AI分析はオフになっています');
  const cur = summarize(inMonth(all, ym));
  const prev = summarize(inMonth(all, prevMonthKey(ym)));
  const out = await askClaudeJson<Partial<Insight>>(
    `あなたは家計のアドバイザーです。中学生でも分かるやさしい日本語で答えてください。` +
      `数字は下のデータだけを使い、推測で数字を作らないこと。\n` +
      `JSONで {"summary":"2文以内","good":["良かった点"],"waste":["ムダ遣いかもしれない点"],"tips":["具体的な節約アドバイス(3つまで)"]} だけを返してください。\n` +
      `今月(${ym})：${JSON.stringify(cur)}\n前月：${JSON.stringify(prev)}`,
  );
  return {
    summary: typeof out?.summary === 'string' ? out.summary : '',
    good: strList(out?.good),
    waste: strList(out?.waste),
    tips: strList(out?.tips).slice(0, 3),
  };
}
