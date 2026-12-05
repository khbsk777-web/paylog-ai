import { NativeModule, requireNativeModule } from 'expo';
import type { PendingNotification } from './PaylogNotifications.types';

declare class PaylogNotificationsModule extends NativeModule<{}> {
  isPermissionGranted(): boolean;
  openPermissionSettings(): void;
  getPending(): PendingNotification[];
  removePending(ids: string[]): void;
}

/**
 * Android の開発ビルド・本番ビルドだけで使える。
 * Expo Go や iPhone では null になる（アプリは止まらない）。
 */
let mod: PaylogNotificationsModule | null = null;
try {
  mod = requireNativeModule<PaylogNotificationsModule>('PaylogNotifications');
} catch {
  mod = null;
}
export default mod;
