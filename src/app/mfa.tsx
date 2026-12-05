// 二段階認証（認証アプリの6桁コード）
//  - 登録済みの人：ログイン後にコード入力
//  - 未登録の人：設定画面からここに来て登録（QRコードの代わりに設定キーを表示）

import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Text, TextInput } from 'react-native';
import { Button, Card, Screen, T } from '@/components/ui';
import { useData } from '@/lib/DataContext';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';

export default function Mfa() {
  const t = useTheme();
  const { refreshAuth, needsMfa } = useData();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const { next } = useLocalSearchParams<{ next?: string }>();
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    (async () => {
      if (!supabase) return;
      const { data } = await supabase.auth.mfa.listFactors();
      const verified = data?.totp?.find((f) => f.status === 'verified');
      if (verified) return setFactorId(verified.id);
      // 途中でやめた登録が残っていたら消してから、新しく登録を始める
      for (const f of data?.all ?? []) if (f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
      const { data: en, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'PAYLOG AI' });
      if (error) return setMsg(error.message);
      setFactorId(en.id);
      setSecret(en.totp.secret);
      setUri(en.totp.uri);
    })();
  }, []);

  async function verify() {
    if (!supabase || !factorId) return;
    setMsg('');
    const { data: ch, error: e1 } = await supabase.auth.mfa.challenge({ factorId });
    if (e1) return setMsg(e1.message);
    const { error: e2 } = await supabase.auth.mfa.verify({ factorId, challengeId: ch.id, code: code.trim() });
    if (e2) return setMsg('コードが違うか、時間切れです。もう一度入力してください。');
    await refreshAuth();
    // 設定の途中から来た場合は、元の画面に戻る（アプリ内のパスだけ許可）
    router.replace(next && /^\/[a-z-]+$/.test(next) ? (next as never) : '/');
  }

  return (
    <Screen>
      <Card>
        {secret ? (
          <>
            <T weight="600">① 認証アプリに登録</T>
            {Platform.OS === 'web' && uri && (
              <>
                <T size={13} color={t.sub} style={{ marginTop: 6, lineHeight: 20 }}>
                  iPhoneなら下のボタンを押すだけで、iPhoneの「パスワード」アプリ（またはGoogle認証システム）に登録できます。
                </T>
                <Text
                  accessibilityRole="link"
                  // @ts-expect-error react-native-web のみ
                  href={uri}
                  style={{ marginTop: 10, paddingVertical: 13, borderRadius: 14, backgroundColor: t.text, color: t.bg, textAlign: 'center', fontWeight: '700', fontSize: 15 }}
                >
                  認証アプリに追加する
                </Text>
              </>
            )}
            <T size={13} color={t.sub} style={{ marginTop: 10 }}>
              うまく開かないときは、認証アプリで「セットアップキーを入力」を選び、下のキーを貼り付けてください。
            </T>
            <T size={15} weight="700" style={{ marginTop: 12, letterSpacing: 1 }}>
              {secret}
            </T>
            <Button kind="ghost" title="キーをコピー" onPress={() => Clipboard.setStringAsync(secret)} />
            <T weight="600" style={{ marginTop: 18 }}>② アプリに出た6桁を入力</T>
            <T size={12} color={t.sub} style={{ marginTop: 4 }}>iPhoneでは、入力欄を押すとキーボードの上に6桁が出ることがあります。</T>
          </>
        ) : (
          <T weight="600">{needsMfa ? '認証アプリに表示されている6桁のコードを入力してください。' : '読み込み中…'}</T>
        )}
        <TextInput
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="123456"
          placeholderTextColor={t.faint}
          style={{ borderWidth: 1, borderColor: t.line, borderRadius: 12, padding: 14, fontSize: 22, letterSpacing: 6, color: t.text, marginTop: 12, textAlign: 'center' }}
        />
        {!!msg && <T size={13} color={t.bad} style={{ marginTop: 10 }}>{msg}</T>}
        <Button title="確認する" onPress={verify} disabled={code.trim().length !== 6} />
      </Card>
    </Screen>
  );
}
