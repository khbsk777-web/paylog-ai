export interface PendingNotification {
  id: string;
  service: 'paypay' | 'rakuten' | string;
  title: string;
  text: string;
  postedAt: number; // ミリ秒
}
