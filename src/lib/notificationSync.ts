// Android：保存された支払い通知を家計簿に「仮登録」する
import { Platform } from 'react-native';
import PaylogNotifications from '../../modules/paylog-notifications';
import { parsePaymentNotification } from './core/notification';
import type { Transaction, TxDraft } from './core/types';
import { aiCategorize } from './ai';
import { applyAiCategories, commitImport, previewImport } from './importer';
import type { DataStore } from './store';

export const notificationsSupported = Platform.OS === 'android' && PaylogNotifications !== null;

export function notificationPermissionGranted(): boolean {
  try {
    return notificationsSupported && !!PaylogNotifications?.isPermissionGranted();
  } catch {
    return false;
  }
}

export function openNotificationSettings() {
  PaylogNotifications?.openPermissionSettings();
}

/** 戻り値：新しく仮登録した件数 */
export async function syncNotifications(store: DataStore, existing: Transaction[]): Promise<number> {
  if (!notificationPermissionGranted() || !PaylogNotifications) return 0;
  const raw = PaylogNotifications.getPending();
  if (raw.length === 0) return 0;

  const drafts = raw.map(parsePaymentNotification).filter((d): d is TxDraft => d !== null);
  let inserted = 0;
  if (drafts.length > 0) {
    const preview = await previewImport(store, drafts, existing);
    preview.ready = applyAiCategories(preview.ready, await aiCategorize(preview.unknownMerchants));
    inserted = await commitImport(store, preview);
  }
  // 登録できたもの・支払いではなかったもの、どちらも端末から消す
  PaylogNotifications.removePending(raw.map((r) => r.id));
  return inserted;
}
