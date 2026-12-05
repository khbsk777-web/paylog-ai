// データの保存先
//  - LocalStore：この端末だけに保存（アカウント不要・すぐ試せる）
//  - CloudStore：Supabase に保存（ログイン必須・RLSで本人のデータだけ）

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LearnedRule } from './core/categories';
import type { Transaction } from './core/types';
import { supabase } from './supabase';

export interface DataStore {
  kind: 'local' | 'cloud' | 'claude';
  list(): Promise<Transaction[]>;
  /** 重複キーがあるものは無視して登録。登録できた件数を返す */
  insertMany(txs: Transaction[]): Promise<number>;
  update(id: string, patch: Partial<Pick<Transaction, 'categoryId' | 'memo' | 'status' | 'needsReview'>>): Promise<void>;
  remove(id: string): Promise<void>;
  /** まとめて削除（対応していない保存先は1件ずつ） */
  removeMany?(ids: string[]): Promise<void>;
  rules(): Promise<LearnedRule[]>;
  setRule(rule: LearnedRule): Promise<void>;
  exportAll(): Promise<Transaction[]>;
  clearAll(): Promise<void>;
}

const TX_KEY = 'paylog.transactions.v1';
const RULE_KEY = 'paylog.rules.v1';

// 端末の保存領域が使えない環境（一部のブラウザなど）では、メモリに保存して動き続ける
const memory = new Map<string, string>();
export let storageIsVolatile = false;

async function getItem(key: string): Promise<string | null> {
  try {
    return (await AsyncStorage.getItem(key)) ?? memory.get(key) ?? null;
  } catch {
    storageIsVolatile = true;
    return memory.get(key) ?? null;
  }
}

async function setItem(key: string, value: string): Promise<void> {
  memory.set(key, value);
  try {
    await AsyncStorage.setItem(key, value);
  } catch {
    storageIsVolatile = true;
  }
}

async function removeItems(keys: string[]): Promise<void> {
  keys.forEach((k) => memory.delete(k));
  try {
    await AsyncStorage.multiRemove(keys);
  } catch {
    storageIsVolatile = true;
  }
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export const localStore: DataStore = {
  kind: 'local',
  list: () => readJson<Transaction[]>(TX_KEY, []),
  async insertMany(txs) {
    const cur = await readJson<Transaction[]>(TX_KEY, []);
    const keys = new Set(cur.map((t) => t.dedupeKey));
    const fresh = txs.filter((t) => !keys.has(t.dedupeKey));
    await setItem(TX_KEY, JSON.stringify([...cur, ...fresh]));
    return fresh.length;
  },
  async update(id, patch) {
    const cur = await readJson<Transaction[]>(TX_KEY, []);
    await setItem(TX_KEY, JSON.stringify(cur.map((t) => (t.id === id ? { ...t, ...patch } : t))));
  },
  async remove(id) {
    const cur = await readJson<Transaction[]>(TX_KEY, []);
    await setItem(TX_KEY, JSON.stringify(cur.filter((t) => t.id !== id)));
  },
  rules: () => readJson<LearnedRule[]>(RULE_KEY, []),
  async setRule(rule) {
    const cur = (await readJson<LearnedRule[]>(RULE_KEY, [])).filter((r) => r.merchantKey !== rule.merchantKey);
    await setItem(RULE_KEY, JSON.stringify([...cur, rule]));
  },
  exportAll: () => readJson<Transaction[]>(TX_KEY, []),
  async clearAll() {
    await removeItems([TX_KEY, RULE_KEY]);
  },
};

// ---- Cloud (Supabase) -----------------------------------------------------

type Row = {
  id: string;
  service: Transaction['service'];
  occurred_at: string;
  merchant: string;
  amount: number;
  direction: Transaction['direction'];
  status: Transaction['status'];
  category_id: string;
  source: Transaction['source'];
  external_id: string | null;
  dedupe_key: string;
  memo: string | null;
  needs_review: boolean;
};

const fromRow = (r: Row): Transaction => ({
  id: r.id,
  service: r.service,
  occurredAt: r.occurred_at,
  merchant: r.merchant,
  amount: r.amount,
  direction: r.direction,
  status: r.status,
  categoryId: r.category_id,
  source: r.source,
  externalId: r.external_id ?? undefined,
  dedupeKey: r.dedupe_key,
  memo: r.memo ?? undefined,
  needsReview: r.needs_review,
});

function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export function cloudStore(userId: string): DataStore {
  const db = supabase!;
  return {
    kind: 'cloud',
    async list() {
      const rows: Row[] = [];
      // 1回1000件ずつ、全件を読む
      for (let from = 0; ; from += 1000) {
        const page = must(
          await db.from('transactions').select('*').order('occurred_at', { ascending: false }).range(from, from + 999),
        ) as Row[];
        rows.push(...page);
        if (page.length < 1000) break;
      }
      return rows.map(fromRow);
    },
    async insertMany(txs) {
      if (txs.length === 0) return 0;
      let inserted = 0;
      for (let i = 0; i < txs.length; i += 500) {
        const chunk = txs.slice(i, i + 500).map((t) => ({
          user_id: userId,
          service: t.service,
          occurred_at: t.occurredAt,
          merchant: t.merchant,
          amount: t.amount,
          direction: t.direction,
          status: t.status,
          category_id: t.categoryId,
          source: t.source,
          external_id: t.externalId ?? null,
          dedupe_key: t.dedupeKey,
          memo: t.memo ?? null,
          needs_review: !!t.needsReview,
        }));
        const data = must(
          await db.from('transactions').upsert(chunk, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true }).select('id'),
        ) as { id: string }[];
        inserted += data.length;
      }
      return inserted;
    },
    async update(id, patch) {
      const row: Record<string, unknown> = {};
      if (patch.categoryId !== undefined) row.category_id = patch.categoryId;
      if (patch.memo !== undefined) row.memo = patch.memo;
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.needsReview !== undefined) row.needs_review = patch.needsReview;
      must(await db.from('transactions').update(row).eq('id', id));
    },
    async remove(id) {
      must(await db.from('transactions').delete().eq('id', id));
    },
    async rules() {
      const rows = must(await db.from('merchant_rules').select('merchant_key, category_id')) as {
        merchant_key: string;
        category_id: string;
      }[];
      return rows.map((r) => ({ merchantKey: r.merchant_key, categoryId: r.category_id }));
    },
    async setRule(rule) {
      must(
        await db
          .from('merchant_rules')
          .upsert({ user_id: userId, merchant_key: rule.merchantKey, category_id: rule.categoryId, updated_at: new Date().toISOString() }),
      );
    },
    exportAll() {
      return this.list();
    },
    async clearAll() {
      // 二段階認証が必要なサーバー側の関数で、アカウントごと削除
      must(await db.rpc('delete_my_account'));
    },
  };
}
