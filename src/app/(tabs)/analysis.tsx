// 分析：カテゴリ別の円グラフ・年間の月別グラフ・前月比較・AIアドバイス
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Bars, Button, Card, Donut, SectionTitle, Screen, T } from '@/components/ui';
import { categoryById } from '@/lib/core/categories';
import { byCategory, byService, compareWithPrevMonth, detectWaste, forecastMonthEnd, inMonth, inYear, monthKey, monthlySeries, prevMonthKey, total } from '@/lib/core/stats';
import { useData } from '@/lib/DataContext';
import { claudeAiAvailable, claudeInsights, type Insight } from '@/lib/ai';
import { AiError } from '@/lib/claudeHost';
import { isCloudEnabled, supabase } from '@/lib/supabase';
import { SERVICE_STYLE, useTheme, yen } from '@/lib/theme';
import type { Service } from '@/lib/core/types';
import { ServiceBadge } from '@/components/ui';

export default function Analysis() {
  const t = useTheme();
  const { txs } = useData();
  const nowYm = monthKey(new Date().toISOString());
  const [ym, setYm] = useState(nowYm);
  const [ai, setAi] = useState<Insight | null>(null);
  const [aiMsg, setAiMsg] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const year = Number(ym.slice(0, 4));
  const monthIdx = Number(ym.slice(5)) - 1;

  const d = useMemo(() => {
    const month = inMonth(txs, ym);
    const cats = Object.entries(byCategory(month))
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]);
    return {
      cats,
      total: total(month),
      cmp: compareWithPrevMonth(txs, ym),
      prevCats: byCategory(inMonth(txs, prevMonthKey(ym))),
      series: monthlySeries(txs, year),
      yearTotal: total(inYear(txs, year)),
      svcMonth: byService(month),
      svcYear: byService(inYear(txs, year)),
      waste: detectWaste(txs, ym, (id) => categoryById(id).name),
      forecast: ym === nowYm ? forecastMonthEnd(txs, ym, new Date()) : null,
    };
  }, [txs, ym, year, nowYm]);

  const shift = (n: number) => {
    const [y, m] = ym.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + n, 1));
    const next = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    if (next <= nowYm) {
      setYm(next);
      setAi(null);
      setAiMsg('');
    }
  };

  const aiUsable = isCloudEnabled || claudeAiAvailable();

  async function runAi() {
    setAiBusy(true);
    setAiMsg('');
    try {
      if (supabase) {
        const { data, error } = await supabase.functions.invoke('ai-insights', { body: { mode: 'insights', month: ym } });
        if (error || !data?.content) throw new AiError('failed', 'AI分析に失敗しました。時間をおいてお試しください。');
        setAi(data.content as Insight);
      } else {
        setAi(await claudeInsights(txs, ym));
      }
    } catch (e) {
      setAiMsg(e instanceof Error ? e.message : 'AI分析に失敗しました。');
    } finally {
      setAiBusy(false);
    }
  }

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T size={26} weight="700">分析</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Pressable hitSlop={12} onPress={() => shift(-1)}><T size={22} color={t.sub}>‹</T></Pressable>
          <T weight="600" style={{ minWidth: 92, textAlign: 'center' }}>{year}年{monthIdx + 1}月</T>
          <Pressable hitSlop={12} onPress={() => shift(1)}><T size={22} color={ym === nowYm ? t.line : t.sub}>›</T></Pressable>
        </View>
      </View>

      <Card style={{ marginTop: 16, alignItems: 'center' }}>
        <View style={{ alignItems: 'center', justifyContent: 'center' }}>
          <Donut parts={d.cats.map(([id, v]) => ({ value: v, color: categoryById(id).color }))} size={180} />
          <View style={{ position: 'absolute', alignItems: 'center' }}>
            <T size={12} color={t.sub}>合計</T>
            <T size={22} weight="700">{yen(d.total)}</T>
          </View>
        </View>
        {d.forecast !== null && <T size={13} color={t.sub} style={{ marginTop: 10 }}>月末予測 {yen(d.forecast)}</T>}
        <View style={{ alignSelf: 'stretch', marginTop: 14 }}>
          {d.cats.length === 0 && <T color={t.sub} style={{ textAlign: 'center' }}>この月の支出はありません</T>}
          {d.cats.map(([id, v]) => {
            const c = categoryById(id);
            const prev = d.prevCats[id] ?? 0;
            return (
              <View key={id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 7 }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.color, marginRight: 10 }} />
                <T style={{ flex: 1 }}>{c.name}</T>
                <T size={12} color={v > prev ? t.bad : t.good} style={{ marginRight: 12 }}>
                  {prev > 0 ? `${v > prev ? '▲' : '▼'}${yen(Math.abs(v - prev))}` : ''}
                </T>
                <T weight="600">{yen(v)}</T>
              </View>
            );
          })}
        </View>
      </Card>

      <SectionTitle>サービス別</SectionTitle>
      <Card style={{ paddingVertical: 8 }}>
        <View style={{ flexDirection: 'row', paddingVertical: 6 }}>
          <View style={{ flex: 1 }} />
          <T size={12} color={t.sub} style={{ width: 96, textAlign: 'right' }}>{monthIdx + 1}月</T>
          <T size={12} color={t.sub} style={{ width: 104, textAlign: 'right' }}>{year}年</T>
        </View>
        {(['paypay', 'rakuten'] as Service[]).map((sv) => (
          <View key={sv} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8 }}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ServiceBadge service={sv} size={22} />
              <T>{SERVICE_STYLE[sv].label}</T>
            </View>
            <T weight="700" style={{ width: 96, textAlign: 'right' }}>{yen(d.svcMonth[sv] ?? 0)}</T>
            <T weight="600" color={t.sub} style={{ width: 104, textAlign: 'right' }}>{yen(d.svcYear[sv] ?? 0)}</T>
          </View>
        ))}
      </Card>

      <SectionTitle>前月との比較</SectionTitle>
      <Card style={{ flexDirection: 'row' }}>
        <View style={{ flex: 1 }}>
          <T size={12} color={t.sub}>前月</T>
          <T size={18} weight="700">{yen(d.cmp.previous)}</T>
        </View>
        <View style={{ flex: 1 }}>
          <T size={12} color={t.sub}>差</T>
          <T size={18} weight="700" color={d.cmp.diff > 0 ? t.bad : t.good}>
            {d.cmp.diff > 0 ? '+' : ''}
            {yen(d.cmp.diff)}
          </T>
        </View>
        <View style={{ flex: 1 }}>
          <T size={12} color={t.sub}>比率</T>
          <T size={18} weight="700">{d.cmp.ratio ? `${Math.round(d.cmp.ratio * 100)}%` : '—'}</T>
        </View>
      </Card>

      <SectionTitle>{year}年の推移（年間 {yen(d.yearTotal)}）</SectionTitle>
      <Card>
        <Bars values={d.series} labels={d.series.map((_, i) => String(i + 1))} highlight={monthIdx} />
      </Card>

      <SectionTitle>ムダ遣いのサイン</SectionTitle>
      <Card>
        {d.waste.length === 0 ? (
          <T color={t.sub}>目立つムダ遣いのサインはありません。</T>
        ) : (
          d.waste.map((w) => (
            <View key={w.title} style={{ paddingVertical: 6 }}>
              <T weight="600">{w.title}</T>
              <T size={13} color={t.sub}>{w.detail}</T>
            </View>
          ))
        )}
      </Card>

      <SectionTitle>AIアドバイス</SectionTitle>
      <Card>
        {!aiUsable ? (
          <T size={13} color={t.sub}>AIアドバイスは、アカウント版か claude.ai 上で開いたときに使えます（設定でAIをオフにしている場合も使えません）。</T>
        ) : ai ? (
          <>
            <T weight="600" style={{ lineHeight: 22 }}>{ai.summary}</T>
            {[
              ['良かった点', ai.good],
              ['気をつけたい点', ai.waste],
              ['節約のヒント', ai.tips],
            ].map(([label, items]) =>
              (items as string[])?.length ? (
                <View key={label as string} style={{ marginTop: 12 }}>
                  <T size={12} weight="700" color={t.gold}>{label as string}</T>
                  {(items as string[]).map((x) => (
                    <T key={x} size={14} style={{ marginTop: 4, lineHeight: 20 }}>・{x}</T>
                  ))}
                </View>
              ) : null,
            )}
          </>
        ) : (
          <>
            <T size={13} color={t.sub} style={{ lineHeight: 20 }}>
              AIに送るのは「カテゴリ別の合計」と「よく使う店の名前と金額」だけです。名前やメールアドレスは送りません。{isCloudEnabled ? '' : '（Claudeを使うため、ご自身のClaude利用枠を少し使います）'}
            </T>
            {!!aiMsg && <T size={13} color={t.bad} style={{ marginTop: 8 }}>{aiMsg}</T>}
            <Button title={aiBusy ? '分析中…' : 'この月をAIで分析する'} onPress={runAi} disabled={aiBusy || d.total === 0} />
          </>
        )}
      </Card>
    </Screen>
  );
}
