import { Linking, Platform } from 'react-native';

// claude.ai の画面の中からは「paypay://」のようなアプリ直通リンクが止められるため、
// Web では App Store のページ（https）を開く → App Store の「開く」で目的のアプリへ。
// ネイティブ版（将来のiPhoneアプリ）では直接アプリを開く。
export const APPS = {
  paypay: { scheme: 'paypay://', store: 'https://apps.apple.com/jp/app/id1435783608' },
  shortcuts: { scheme: 'shortcuts://', store: 'https://apps.apple.com/jp/app/id1462947752' },
} as const;

export type AppKey = keyof typeof APPS;

/** アプリを開く。Webでは App Store のページを新しいタブで開く。失敗したら false */
export async function openApp(key: AppKey): Promise<boolean> {
  const app = APPS[key];
  try {
    if (Platform.OS !== 'web') {
      await Linking.openURL(app.scheme);
      return true;
    }
    const w = window.open(app.store, '_blank', 'noopener');
    return w !== null || true; // noopener 指定時は null が返るブラウザがあるため成功扱い
  } catch {
    return false;
  }
}
