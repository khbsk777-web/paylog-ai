// 取引の詳細：カテゴリ変更（同じ店を次から自動で分類）・メモ・削除
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { Button, Card, Screen, ServiceBadge, T } from '@/components/ui';
import { CATEGORIES } from '@/lib/core/categories';
import { confirm } from '@/lib/confirm';
import { useData } from '@/lib/DataContext';
import { SERVICE_STYLE, useTheme, yen } from '@/lib/theme';

const SOURCE_LABEL = { csv: 'CSV取り込み', email: 'メール自動取り込み', notification: '通知', manual: '手入力' };

export default function TxDetail() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { txs, setCategory, remove } = useData();
  const tx = txs.find((x) => x.id === id);
  const [learn, setLearn] = useState(true);

  if (!tx)
    return (
      <Screen>
        <T color={t.sub}>取引が見つかりません。</T>
      </Screen>
    );

  return (
    <Screen>
      <Card style={{ alignItems: 'center' }}>
        <ServiceBadge service={tx.service} size={44} />
        <T size={13} color={t.sub} style={{ marginTop: 10 }}>{SERVICE_STYLE[tx.service].label}・{SOURCE_LABEL[tx.source]}</T>
        <T size={20} weight="600" style={{ marginTop: 6, textAlign: 'center' }}>{tx.merchant}</T>
        <T size={34} weight="700" color={tx.direction === 'refund' ? t.good : t.text} style={{ marginTop: 6 }}>
          {tx.direction === 'refund' ? '返金 ' : ''}
          {yen(tx.amount)}
        </T>
        <T size={13} color={t.sub} style={{ marginTop: 6 }}>
          {new Date(tx.occurredAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}
        </T>
        {tx.externalId && <T size={11} color={t.faint} style={{ marginTop: 4 }}>番号 {tx.externalId}</T>}
        {tx.status === 'cancelled' && (
          <T size={12} color={t.bad} style={{ marginTop: 8, textAlign: 'center' }}>集計に含めていません</T>
        )}
        {!!tx.memo && <T size={12} color={t.sub} style={{ marginTop: 4, textAlign: 'center' }}>{tx.memo}</T>}
      </Card>

      <Card>
        <T weight="600">カテゴリ</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          {CATEGORIES.map((c) => {
            const on = c.id === tx.categoryId;
            return (
              <Pressable
                key={c.id}
                onPress={() => setCategory(tx, c.id, learn)}
                style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: on ? c.color : t.line, backgroundColor: on ? c.color + '22' : 'transparent' }}
              >
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.color, marginRight: 6 }} />
                <T size={13} weight={on ? '700' : '400'}>{c.name}</T>
              </Pressable>
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14 }}>
          <T size={13} color={t.sub} style={{ flex: 1 }}>この店は次から自動でこのカテゴリにする</T>
          <Switch value={learn} onValueChange={setLearn} />
        </View>
      </Card>

      <Button
        kind="danger"
        title="この取引を削除"
        onPress={async () => {
          if (await confirm('取引を削除', `${tx.merchant} ${yen(tx.amount)} を削除します。`, '削除する')) {
            await remove(tx.id);
            router.back();
          }
        }}
      />
    </Screen>
  );
}
