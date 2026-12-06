// ホーム：月ごとの合計（‹ › で切り替え）・月末予測・前月比・サービス別・最近の取引
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Card, Divider, SectionTitle, ServiceBadge, Screen, T, TxRow } from '@/components/ui';
import { categoryById } from '@/lib/core/categories';
import { byService, compareWithPrevMonth, detectWaste, forecastMonthEnd, inMonth, monthKey, prevMonthKey } from '@/lib/core/stats';
import type { Service } from '@/lib/core/types';
import { useData } from '@/lib/DataContext';
import { storageIsVolatile } from '@/lib/store';
import { isCloudEnabled } from '@/lib/supabase';
import { SERVICE_STYLE, useTheme, yen } from '@/lib/theme';

export default function Home() {
  const t = useTheme();
  const { txs, mode, loadError, gmailNote } = useData();
  const now = new Date();
  const nowYm = monthKey(now.toISOString());
  const [ym, setYm] = useState(nowYm);
  const isNow = ym === nowYm;
  const shift = (n: number) => {
    const [yy, mm] = ym.split('-').map(Number);
    const d = new Date(Date.UTC(yy, mm - 1 + n, 1));
    const next = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (next <= nowYm) setYm(next);
  };

  const s = useMemo(() => {
    const cmp = compareWithPrevMonth(txs, ym);
    // 直近3か月（選んだ月を含む）のサービス別合計
    const m3 = [ym, prevMonthKey(ym), prevMonthKey(prevMonthKey(ym))];
    const recent = byService(txs.filter((x) => m3.includes(monthKey(x.occurredAt))));
    const all = byService(txs);
    const counted = (sv: Service) => inMonth(txs, ym).filter((x) => x.service === sv && x.direction === 'payment' && x.status !== 'cancelled').length;
    const months = txs.map((x) => monthKey(x.occurredAt)).sort();
    const lastUse = (sv: Service) =>
      txs.filter((x) => x.service === sv && x.direction === 'payment' && x.status !== 'cancelled').reduce((a, x) => (x.occurredAt > a ? x.occurredAt : a), '');
    return {
      cmp,
      forecast: forecastMonthEnd(txs, ym, now),
      services: byService(inMonth(txs, ym)),
      recent,
      all,
      allTotal: (all.paypay ?? 0) + (all.rakuten ?? 0),
      firstMonth: months[0],
      counts: { paypay: counted('paypay'), rakuten: counted('rakuten') } as Record<Service, number>,
      last: { paypay: lastUse('paypay'), rakuten: lastUse('rakuten') } as Record<Service, string>,
      waste: detectWaste(txs, ym, (id) => categoryById(id).name)[0],
      review: txs.filter((x) => x.needsReview && x.status !== 'cancelled').length,
      monthTxs: inMonth(txs, ym),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txs, ym]);

  const [y, m] = ym.split('-');
  const up = s.cmp.diff > 0;
  const list = isNow ? txs : s.monthTxs;
  const hasPaypay = txs.some((x) => x.service === 'paypay');

  return (
    <Screen>
      <T size={13} weight="700" color={t.gold} style={{ letterSpacing: 3 }}>PAYLOG AI</T>
      {mode === 'claude' && (
        <T size={11} color={t.faint} style={{ marginTop: 4 }}>Claudeに保存中：同じClaudeアカウントなら、どの端末からでも見られます</T>
      )}
      {mode === 'local' && !isCloudEnabled && (
        <T size={11} color={storageIsVolatile ? t.bad : t.faint} style={{ marginTop: 4 }}>
          {storageIsVolatile
            ? 'お試しモード：この画面では保存できないため、閉じるとデータは消えます'
            : 'ローカルモード：データはこの端末だけに保存されています'}
        </T>
      )}
      {!!gmailNote && (
        <Card style={{ marginTop: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <T size={13} style={{ flex: 1 }}>{gmailNote}</T>
          </View>
        </Card>
      )}
      {!!loadError && (
        <Card style={{ marginTop: 10, borderColor: t.bad }}>
          <T size={13} color={t.bad}>{loadError}</T>
        </Card>
      )}

      <View style={{ marginTop: 22, marginBottom: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Pressable hitSlop={14} onPress={() => shift(-1)} accessibilityLabel="前の月">
            <T size={20} color={t.sub}>‹</T>
          </Pressable>
          <T size={13} color={t.sub} style={{ minWidth: 112, textAlign: 'center' }}>{Number(y)}年{Number(m)}月の支出</T>
          <Pressable hitSlop={14} onPress={() => shift(1)} accessibilityLabel="次の月">
            <T size={20} color={isNow ? t.line : t.sub}>›</T>
          </Pressable>
          {!isNow && (
            <T size={12} color={t.accent} weight="600" onPress={() => setYm(nowYm)} style={{ marginLeft: 6 }}>
              今月に戻る
            </T>
          )}
        </View>
        <T size={44} weight="700" style={{ marginTop: 4, letterSpacing: -0.5 }}>{yen(s.cmp.current)}</T>
        <T size={12} color={t.sub} style={{ marginTop: 2 }}>
          PayPay {yen(s.services.paypay ?? 0)} ＋ 楽天ペイ {yen(s.services.rakuten ?? 0)}
        </T>
        <View style={{ flexDirection: 'row', marginTop: 6, gap: 14 }}>
          {isNow && (
            <T size={13} color={t.sub}>
              月末予測 <T size={13} weight="600">{yen(s.forecast)}</T>
            </T>
          )}
          {s.cmp.previous > 0 && (
            <T size={13} color={up ? t.bad : t.good} weight="600">
              前月比 {up ? '▲' : '▼'}{yen(Math.abs(s.cmp.diff))}
            </T>
          )}
        </View>
      </View>

      <Card style={{ flexDirection: 'row', padding: 0 }}>
        {(['paypay', 'rakuten'] as Service[]).map((sv, i) => (
          <View key={sv} style={{ flex: 1, padding: 16, borderLeftWidth: i ? 1 : 0, borderColor: t.line }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ServiceBadge service={sv} size={22} />
              <T size={13} color={t.sub}>{SERVICE_STYLE[sv].label}</T>
            </View>
            <T size={11} color={t.faint} style={{ marginTop: 8 }}>{Number(m)}月の合計（{s.counts[sv]}件）</T>
            <T size={22} weight="700" style={{ marginTop: 2 }}>{yen(s.services[sv] ?? 0)}</T>
            {!s.counts[sv] && !!s.last[sv] && (
              <T size={11} color={t.sub} style={{ marginTop: 2 }}>
                この月の利用なし（最後：{Number(s.last[sv].slice(5, 7))}月{Number(s.last[sv].slice(8, 10))}日）
              </T>
            )}
            {mode === 'claude' && (
              <T size={12} weight="600" color={t.gold} style={{ marginTop: 6 }} onPress={() => router.push('/screenshot-import' as never)}>
                履歴のスクショから読み取る ›
              </T>
            )}
            <View style={{ marginTop: 8, gap: 2 }}>
              <T size={11} color={t.sub}>直近3か月　{yen(s.recent[sv] ?? 0)}</T>
              <T size={11} color={t.sub}>これまで　{yen(s.all[sv] ?? 0)}</T>
            </View>
            {sv === 'paypay' && !hasPaypay && (
              <T size={12} weight="700" color={t.accent} style={{ marginTop: 8 }} onPress={() => router.push('/import')}>
                CSVを取り込む ›
              </T>
            )}
          </View>
        ))}
      </Card>

      {s.allTotal > 0 && !!s.firstMonth && (
        <T size={12} color={t.sub} style={{ marginBottom: 12, marginLeft: 4 }}>
          これまでの合計（{s.firstMonth.slice(0, 4)}年{Number(s.firstMonth.slice(5))}月〜）：<T size={12} weight="700">{yen(s.allTotal)}</T>
        </T>
      )}

      {s.review > 0 && (
        <Card style={{ borderColor: t.gold }}>
          <T weight="600" onPress={() => router.push('/history?filter=review')}>
            確認が必要な取引が{s.review}件あります ›
          </T>
          <T size={12} color={t.sub} style={{ marginTop: 4 }}>カテゴリが分からなかったもの・重複かもしれないものです。</T>
        </Card>
      )}

      {s.waste && (
        <Card>
          <T size={12} color={t.gold} weight="700">気づき</T>
          <T weight="600" style={{ marginTop: 6 }}>{s.waste.title}</T>
          <T size={13} color={t.sub} style={{ marginTop: 4 }}>{s.waste.detail}</T>
        </Card>
      )}

      {isNow && s.cmp.current === 0 && txs.length > 0 && (
        <T size={12} color={t.sub} style={{ marginBottom: 10 }}>
          今月の支払いはまだありません。‹ を押すと前の月の合計を見られます。
        </T>
      )}

      <SectionTitle>{isNow ? '最近の支払い' : `${Number(m)}月の支払い`}</SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        {list.length === 0 ? (
          <View style={{ paddingVertical: 24, alignItems: 'center' }}>
            <T color={t.sub}>{txs.length === 0 ? 'まだ取引がありません' : 'この月の支払いはありません'}</T>
            <T weight="600" color={t.accent} style={{ marginTop: 10 }} onPress={() => router.push('/import')}>
              PayPayのCSVを取り込む ›
            </T>
          </View>
        ) : (
          list.slice(0, isNow ? 6 : 50).map((x, i) => (
            <View key={x.id}>
              {i > 0 && <Divider />}
              <TxRow tx={x} onPress={() => router.push(`/tx/${x.id}`)} />
            </View>
          ))
        )}
      </Card>
    </Screen>
  );
}
