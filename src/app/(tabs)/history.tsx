// 履歴：検索（店名・金額・カテゴリ）・サービス別／月別の絞り込み・表示中の合計
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Divider, T, TxRow } from '@/components/ui';
import { categoryById } from '@/lib/core/categories';
import { monthKey, total } from '@/lib/core/stats';
import { useData } from '@/lib/DataContext';
import { useTheme, yen } from '@/lib/theme';

type Filter = 'all' | 'paypay' | 'rakuten' | 'review';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'すべて' },
  { id: 'paypay', label: 'PayPay' },
  { id: 'rakuten', label: '楽天ペイ' },
  { id: 'review', label: '要確認' },
];

export default function History() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { txs } = useData();
  const params = useLocalSearchParams<{ filter?: Filter }>();
  const [filter, setFilter] = useState<Filter>(params.filter ?? 'all');
  const [q, setQ] = useState('');
  const [month, setMonth] = useState<string>('all');
  // データがある月（新しい順）
  const months = useMemo(() => [...new Set(txs.map((x) => monthKey(x.occurredAt)))].sort().reverse(), [txs]);

  const list = useMemo(() => {
    const query = q.trim().normalize('NFKC').toLowerCase();
    const num = Number(query.replace(/[,円¥]/g, ''));
    return txs.filter((x) => {
      if (month !== 'all' && monthKey(x.occurredAt) !== month) return false;
      if (filter === 'review' && !x.needsReview) return false;
      if ((filter === 'paypay' || filter === 'rakuten') && x.service !== filter) return false;
      if (!query) return true;
      if (Number.isFinite(num) && num > 0) return x.amount === num;
      return x.merchant.normalize('NFKC').toLowerCase().includes(query) || categoryById(x.categoryId).name.includes(query);
    });
  }, [txs, filter, q, month]);
  const sum = useMemo(() => total(list), [list]);

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top + 12 }}>
      <View style={{ paddingHorizontal: 20 }}>
        <T size={26} weight="700">履歴</T>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="店名・金額・カテゴリで検索"
          placeholderTextColor={t.faint}
          style={{ marginTop: 12, backgroundColor: t.surface, borderRadius: 12, padding: 12, fontSize: 15, color: t.text }}
        />
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, marginBottom: 6 }}>
          {FILTERS.map((f) => (
            <Pressable
              key={f.id}
              onPress={() => setFilter(f.id)}
              style={{ paddingVertical: 7, paddingHorizontal: 13, borderRadius: 20, backgroundColor: filter === f.id ? t.accent : t.surface }}
            >
              <T size={13} weight="600" color={filter === f.id ? t.onAccent : t.sub}>{f.label}</T>
            </Pressable>
          ))}
        </View>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={['all', ...months]}
          keyExtractor={(x) => x}
          style={{ flexGrow: 0, marginTop: 4 }}
          contentContainerStyle={{ gap: 6 }}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => setMonth(item)}
              style={{ paddingVertical: 5, paddingHorizontal: 11, borderRadius: 16, borderWidth: 1, borderColor: month === item ? t.accent : t.line }}
            >
              <T size={12} weight={month === item ? '700' : '400'} color={month === item ? t.text : t.sub}>
                {item === 'all' ? '全期間' : `${Number(item.slice(0, 4))}年${Number(item.slice(5))}月`}
              </T>
            </Pressable>
          )}
        />
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 12, marginBottom: 4 }}>
          <T size={12} color={t.sub}>表示中の合計（{list.length}件・返金を差し引き）</T>
          <T size={20} weight="700">{yen(sum)}</T>
        </View>
      </View>
      <FlatList
        data={list}
        keyExtractor={(x) => x.id}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}
        ItemSeparatorComponent={Divider}
        renderItem={({ item }) => <TxRow tx={item} onPress={() => router.push(`/tx/${item.id}`)} />}
        ListEmptyComponent={<T color={t.sub} style={{ textAlign: 'center', marginTop: 40 }}>該当する取引はありません</T>}
      />
    </View>
  );
}
