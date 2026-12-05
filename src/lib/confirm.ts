import { Alert, Platform } from 'react-native';

/**
 * 「本当に実行しますか？」の確認
 *  - iPhone / Android：標準のダイアログ
 *  - Web：画面内のダイアログ（ブラウザの confirm() は使えない環境があるため）
 */
type Request = { title: string; message: string; okLabel: string; resolve(ok: boolean): void };
let listener: ((r: Request | null) => void) | null = null;

export function onConfirmRequest(fn: ((r: Request | null) => void) | null) {
  listener = fn;
}

export function confirm(title: string, message: string, okLabel = '実行する'): Promise<boolean> {
  if (Platform.OS === 'web') {
    return new Promise((resolve) => {
      if (!listener) return resolve(false);
      listener({ title, message, okLabel, resolve });
    });
  }
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'キャンセル', style: 'cancel', onPress: () => resolve(false) },
      { text: okLabel, style: 'destructive', onPress: () => resolve(true) },
    ]),
  );
}

export type { Request as ConfirmRequest };
