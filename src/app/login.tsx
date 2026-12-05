// ログイン・新規登録（メール＋パスワード、メール認証つき）
// ログイン失敗が5回続いたら5分間ロック（Supabase側にも回数制限あり）

import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { Button, Card, Screen, T } from '@/components/ui';
import { useData } from '@/lib/DataContext';
import { supabase, webAppUrl } from '@/lib/supabase';
import { useTheme } from '@/lib/theme';

const LOCK_KEY = 'paylog.loginLock';
const MAX_FAIL = 5;
const LOCK_MS = 5 * 60 * 1000;

async function getLock(): Promise<{ fails: number; until: number }> {
  try {
    return JSON.parse((await AsyncStorage.getItem(LOCK_KEY)) ?? '') as { fails: number; until: number };
  } catch {
    return { fails: 0, until: 0 };
  }
}

export default function Login() {
  const t = useTheme();
  const { refreshAuth } = useData();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const input = {
    borderWidth: 1,
    borderColor: t.line,
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    color: t.text,
    backgroundColor: t.surface,
    marginTop: 10,
  };

  async function submit() {
    if (!supabase) return;
    setMsg('');
    const lock = await getLock();
    if (lock.until > Date.now()) {
      const min = Math.ceil((lock.until - Date.now()) / 60000);
      return setMsg(`ログインに何度も失敗したため、${min}分ほど待ってからお試しください。`);
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) return setMsg('メールアドレスの形が正しくありません。');
    if (password.length < 10) return setMsg('パスワードは10文字以上にしてください。');

    setBusy(true);
    try {
      if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: webAppUrl() } });
        if (error) throw error;
        setMsg('確認メールを送りました。メールのリンクを開いてから、ログインしてください。');
        setMode('signin');
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          const fails = lock.fails + 1;
          await AsyncStorage.setItem(LOCK_KEY, JSON.stringify(fails >= MAX_FAIL ? { fails: 0, until: Date.now() + LOCK_MS } : { fails, until: 0 }));
          throw error;
        }
        await AsyncStorage.removeItem(LOCK_KEY);
        await refreshAuth();
        router.replace('/');
      }
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setMsg(/Invalid login/i.test(m) ? 'メールアドレスかパスワードが違います。' : /not confirmed/i.test(m) ? 'メール認証がまだです。届いたメールのリンクを開いてください。' : m);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <View style={{ marginTop: 40, marginBottom: 28 }}>
        <T size={13} weight="700" color={t.gold} style={{ letterSpacing: 3 }}>PAYLOG AI</T>
        <T size={28} weight="700" style={{ marginTop: 8 }}>{mode === 'signin' ? 'ログイン' : '新規登録'}</T>
        <T color={t.sub} style={{ marginTop: 6 }}>PayPayと楽天ペイの支払いを、自動で家計簿に。</T>
      </View>
      <Card>
        <TextInput style={input} placeholder="メールアドレス" placeholderTextColor={t.faint} autoCapitalize="none" autoComplete="email" keyboardType="email-address" value={email} onChangeText={setEmail} />
        <TextInput style={input} placeholder="パスワード（10文字以上）" placeholderTextColor={t.faint} secureTextEntry autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChangeText={setPassword} />
        {!!msg && <T size={13} color={t.bad} style={{ marginTop: 12 }}>{msg}</T>}
        <Button title={busy ? '処理中…' : mode === 'signin' ? 'ログイン' : '登録する'} onPress={submit} disabled={busy} />
        <Button kind="ghost" title={mode === 'signin' ? 'はじめての方：新規登録' : 'アカウントをお持ちの方：ログイン'} onPress={() => setMode(mode === 'signin' ? 'signup' : 'signin')} />
      </Card>
      <T size={12} color={t.faint} style={{ textAlign: 'center' }}>
        PayPay・楽天のIDやパスワードを入力することはありません。
      </T>
    </Screen>
  );
}
