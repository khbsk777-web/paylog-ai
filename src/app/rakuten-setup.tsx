// 楽天ペイの自動取り込み設定（Gmail自動転送）
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Divider, Screen, T } from '@/components/ui';
import { confirm } from '@/lib/confirm';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';

const DOMAIN = process.env.EXPO_PUBLIC_INBOUND_DOMAIN ?? 'in.example.com';

export default function RakutenSetup() {
  const t = useTheme();
  const [local, setLocal] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [queue, setQueue] = useState<{ id: string; subject: string | null; reason: string; received_at: string }[]>([]);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.from('inbound_addresses').select('local_part, forwarding_code').single();
    if (data) {
      setLocal(data.local_part);
      setCode(data.forwarding_code);
    }
    const { data: q } = await supabase.from('review_queue').select('*').order('received_at', { ascending: false }).limit(20);
    setQueue(q ?? []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const address = local ? `${local}@${DOMAIN}` : '読み込み中…';

  async function rotate() {
    if (!supabase) return;
    if (!(await confirm('転送用アドレスを作り直す', '今のアドレスは使えなくなります。Gmailの転送設定もやり直しが必要です。', '作り直す'))) return;
    const { error } = await supabase.rpc('rotate_inbound_address');
    if (error) {
      setMsg('この操作には二段階認証が必要です。');
      return router.push('/mfa');
    }
    await load();
    setMsg('新しいアドレスを作りました。Gmailの転送設定を更新してください。');
  }

  const steps = [
    'パソコンでGmailを開き、右上の歯車 →「すべての設定を表示」→「メール転送とPOP/IMAP」→「転送先アドレスを追加」に、下のアドレスを入力します。',
    'Googleから確認コードが届きます。PAYLOGが受け取り、下の「確認コード」に表示します（数分かかることがあります。「更新」を押してください）。そのコードをGmailに入力します。',
    'Gmailの検索欄で「from:(楽天ペイ) ご利用内容確認」などと検索 →「フィルタを作成」→「次のアドレスに転送する」で上のアドレスを選んで保存します。※転送は「全部のメール」にはしないでください。',
    '楽天ペイで支払うと、数分以内に自動で登録されます。',
  ];

  return (
    <Screen>
      <Card>
        <T size={12} color={t.sub}>あなた専用の転送アドレス</T>
        <T size={16} weight="700" style={{ marginTop: 6 }} selectable>{address}</T>
        <Button kind="ghost" title="アドレスをコピー" onPress={() => local && Clipboard.setStringAsync(address)} />
        <Divider />
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 12 }}>
          <T size={12} color={t.sub} style={{ flex: 1 }}>Gmailの確認コード</T>
          <T weight="700" selectable>{code ?? 'まだ届いていません'}</T>
        </View>
        <Button kind="ghost" title="更新" onPress={load} />
      </Card>

      <Card>
        <T weight="600">設定のしかた</T>
        {steps.map((s, i) => (
          <View key={i} style={{ flexDirection: 'row', marginTop: 12 }}>
            <T weight="700" color={t.gold} style={{ width: 22 }}>{i + 1}</T>
            <T size={13} style={{ flex: 1, lineHeight: 20 }}>{s}</T>
          </View>
        ))}
        <T size={12} color={t.sub} style={{ marginTop: 14, lineHeight: 18 }}>
          安全のため：楽天の電子署名が確認できたメールだけを登録します。メールの本文は読み取ったらすぐ消し、保存しません。
        </T>
      </Card>

      {queue.length > 0 && (
        <Card>
          <T weight="600">登録できなかったメール</T>
          {queue.map((q) => (
            <View key={q.id} style={{ marginTop: 10 }}>
              <T size={13} numberOfLines={1}>{q.subject || '(件名なし)'}</T>
              <T size={12} color={t.sub}>{q.reason}</T>
            </View>
          ))}
        </Card>
      )}

      {!!msg && <T size={13} style={{ marginBottom: 8 }}>{msg}</T>}
      <Button kind="danger" title="アドレスを作り直す（漏れたとき）" onPress={rotate} />
    </Screen>
  );
}
