// Supabase への接続
// URL と anon キーは「公開してよい値」。環境変数（.env）から読み込み、コードには書かない。
// 未設定のときは「ローカルモード」（この端末だけに保存）で動く。

import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export const isCloudEnabled = !!(url && anonKey);

export const supabase: SupabaseClient | null = isCloudEnabled
  ? createClient(url!, anonKey!, {
      auth: {
        storage: Platform.OS === 'web' ? undefined : AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        // Web：確認メールのリンクから戻ったとき、URLのログイン情報を読み取ってそのままログインする
        detectSessionInUrl: Platform.OS === 'web',
      },
    })
  : null;

// アプリが前面にある時だけトークンを自動更新（Supabase推奨の書き方）
if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

/** Web版のトップページのURL（例：https://khbsk777-web.github.io/paylog-ai/）。確認メールの戻り先に使う */
export function webAppUrl(): string | undefined {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
  const path = window.location.pathname.replace(/\/(login|mfa)\/?$/, '/').replace(/\/?$/, '/');
  return window.location.origin + path;
}
