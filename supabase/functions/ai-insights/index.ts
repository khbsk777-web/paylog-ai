// AI分析（Supabase Edge Function / Deno）
//
// 2つの使い方：
//   POST { mode: "categorize", merchants: ["店名", ...] }  → 辞書で決まらなかった店のカテゴリ推定
//   POST { mode: "insights", month: "2026-11" }           → 月の分析・節約アドバイス
//
// 個人情報の扱い：
//   AIに送るのは「店名・金額・カテゴリ別の合計」だけ。名前・メール・ユーザーIDは送らない。
//   GEMINI_API_KEY は Supabase の Secret に置く（アプリには入れない）。

import { createClient } from 'npm:@supabase/supabase-js@2';

const CATEGORY_IDS = ['food', 'convenience', 'cafe', 'daily', 'drug', 'transport', 'shopping', 'hobby', 'utility', 'transfer', 'other'];
const MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-2.5-flash';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function gemini(prompt: string): Promise<unknown> {
  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY が設定されていません');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
  return JSON.parse(text);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  // ログイン中のユーザーとして接続（RLSにより本人のデータしか読めない）
  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth } = await userClient.auth.getUser();
  if (!auth?.user) return json({ error: 'ログインが必要です' }, 401);

  const { data: profile } = await userClient.from('profiles').select('ai_enabled').single();
  if (profile && profile.ai_enabled === false) return json({ error: 'AI機能はオフになっています' }, 403);

  const body = await req.json().catch(() => ({}));

  try {
    if (body.mode === 'categorize') {
      const merchants: string[] = (Array.isArray(body.merchants) ? body.merchants : [])
        .filter((m: unknown) => typeof m === 'string')
        .slice(0, 50)
        .map((m: string) => m.slice(0, 80));
      if (merchants.length === 0) return json({ result: {} });
      const out = (await gemini(
        `日本の店舗名を家計簿のカテゴリに分類してください。カテゴリIDは次のどれか1つ：${CATEGORY_IDS.join(', ')}。` +
          `分からなければ other。JSONで {"店舗名":"カテゴリID"} の形だけを返してください。\n店舗名一覧：\n` +
          merchants.map((m) => `- ${m}`).join('\n'),
      )) as Record<string, string>;
      const result: Record<string, string> = {};
      merchants.forEach((m) => (result[m] = CATEGORY_IDS.includes(out?.[m]) ? out[m] : 'other'));
      return json({ result });
    }

    if (body.mode === 'insights') {
      const month = String(body.month ?? '');
      if (!/^\d{4}-\d{2}$/.test(month)) return json({ error: 'month の形式が正しくありません' }, 400);
      // キャッシュ：同じ月の分析は6時間以内なら保存済みの結果を返す（Geminiの無料枠を節約）
      const { data: cached } = await userClient
        .from('ai_insights')
        .select('content, created_at')
        .eq('month', month)
        .maybeSingle();
      if (cached && Date.now() - Date.parse(cached.created_at) < 6 * 3600e3) {
        return json({ content: cached.content, cached: true });
      }

      const [y, m] = month.split('-').map(Number);
      const start = new Date(Date.UTC(y, m - 2, 1) - 9 * 3600e3).toISOString(); // 前月1日(日本時間)
      const end = new Date(Date.UTC(y, m, 1) - 9 * 3600e3).toISOString();

      const { data: txs, error } = await userClient
        .from('transactions')
        .select('occurred_at, merchant, amount, direction, status, category_id, service')
        .gte('occurred_at', start)
        .lt('occurred_at', end)
        .neq('status', 'cancelled')
        .limit(3000);
      if (error) throw error;

      const thisStart = new Date(Date.UTC(y, m - 1, 1) - 9 * 3600e3).getTime();
      const sum = (rows: typeof txs) => {
        const byCat: Record<string, number> = {};
        const byShop: Record<string, number> = {};
        let total = 0;
        rows!.forEach((t) => {
          const v = t.direction === 'refund' ? -t.amount : t.amount;
          total += v;
          byCat[t.category_id] = (byCat[t.category_id] ?? 0) + v;
          byShop[t.merchant] = (byShop[t.merchant] ?? 0) + v;
        });
        const topShops = Object.entries(byShop).sort((a, b) => b[1] - a[1]).slice(0, 10);
        return { total, byCat, topShops };
      };
      const cur = sum(txs!.filter((t) => new Date(t.occurred_at).getTime() >= thisStart));
      const prev = sum(txs!.filter((t) => new Date(t.occurred_at).getTime() < thisStart));

      const content = await gemini(
        `あなたは家計のアドバイザーです。中学生でも分かるやさしい日本語で答えてください。` +
          `数字は与えたデータだけを使い、推測で数字を作らないこと。\n` +
          `JSONで {"summary":"2文以内","good":["良かった点"],"waste":["ムダ遣いかもしれない点"],"tips":["具体的な節約アドバイス(3つまで)"]} を返してください。\n` +
          `今月(${month})：${JSON.stringify(cur)}\n前月：${JSON.stringify(prev)}`,
      );

      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      await admin.from('ai_insights').upsert({ user_id: auth.user.id, month, content, created_at: new Date().toISOString() });
      return json({ content });
    }

    return json({ error: 'mode が正しくありません' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: 'AI分析に失敗しました。時間をおいて再度お試しください。' }, 502);
  }
});
