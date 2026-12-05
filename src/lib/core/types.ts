// PAYLOG AI の共通データ型

export type Service = 'paypay' | 'rakuten';

/** payment = 支払い / refund = 返金・取消（金額はプラスで持ち、集計で差し引く） */
export type Direction = 'payment' | 'refund';

/** confirmed = 確定 / pending = 仮登録（通知など） / cancelled = 取消済み */
export type TxStatus = 'confirmed' | 'pending' | 'cancelled';

export type TxSource = 'csv' | 'email' | 'notification' | 'manual';

export interface Transaction {
  id: string;
  service: Service;
  occurredAt: string; // ISO 8601（日本時間 +09:00 付き）
  merchant: string;
  amount: number; // 円・正の整数
  direction: Direction;
  status: TxStatus;
  categoryId: string;
  source: TxSource;
  externalId?: string; // 取引番号・伝票番号
  dedupeKey: string; // 二重登録防止キー
  memo?: string;
  needsReview?: boolean; // 自動判定に自信がないもの
}

/** 取り込み前の「候補」データ（id・カテゴリはまだない） */
export type TxDraft = Omit<Transaction, 'id' | 'categoryId' | 'dedupeKey'> & {
  categoryId?: string;
};

export interface ParseResult {
  drafts: TxDraft[];
  skipped: { line: number; reason: string }[];
  warnings: string[];
}
