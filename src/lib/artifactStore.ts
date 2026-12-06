// claude.ai のページ用データベースに保存する DataStore
//
// 保存場所：data/users/<本人のID>/ … 本人以外（ページの持ち主も含む）は読めない領域
// 文書の作り方（1ページあたり文書数に上限があるため、月ごとにまとめる）:
//   data/users/<id>/tx-2026-11~0 … その月の取引（items 配列）。
//     1文書256KBの上限を超えないよう、約190KBごとに ~1, ~2 … と分ける
//   data/users/<id>/rules        … 店名→カテゴリの学習ルール
//   data/users/<id>/prefs        … 設定（AIのオン/オフなど）

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LearnedRule } from './core/categories';
import { monthKey } from './core/stats';
import type { Transaction } from './core/types';
import type { DataStore } from './store';

export interface Prefs {
  aiEnabled: boolean;
  /** Gmailから楽天ペイを自動で取り込むか */
  gmailSync: boolean;
  /** 最後にGmailを確認した日時（ISO） */
  gmailLastSync?: string;
  /** 読み終えたメールのID（同じメールを何度も読みに行かないため。最新1000件） */
  gmailSeen: string[];
  /** 取り込み方式の版。2未満なら、スレッドの取りこぼしを拾うため過去90日を一度だけ読み直す */
  gmailScanVersion?: number;
}

export interface ArtifactStore extends DataStore {
  getPrefs(): Promise<Prefs>;
  /** 指定した項目だけ更新（他の項目はそのまま） */
  setPrefs(p: Partial<Prefs>): Promise<void>;
}

const CHUNK_BYTES = 190 * 1024; // 1文書 256KB の上限に余裕を持たせる
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** 取引の配列を、1文書に収まる大きさごとに分ける */
export function chunkItems(items: Transaction[]): Transaction[][] {
  const chunks: Transaction[][] = [];
  let cur: Transaction[] = [];
  let size = 0;
  for (const t of items) {
    const b = bytes(t) + 1;
    if (cur.length > 0 && size + b > CHUNK_BYTES) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(t);
    size += b;
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

export function artifactStore(db: any, uid: string): ArtifactStore {
  const col = () => db.collection(`data/users/${uid}`);
  const doc = (name: string) => col().doc(name);
  // 月ごとの取引（読み込んだものを覚えておき、更新時に使う）
  let months = new Map<string, Transaction[]>();
  let chunkCount = new Map<string, number>(); // 月ごとの文書数
  let loaded = false;
  // 同じ文書への書き込みは1つずつ
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn, fn);
    chain = p.catch(() => {});
    return p;
  };

  async function loadAll() {
    const snap = await col().limit(1000).get();
    const next = new Map<string, Transaction[]>();
    const counts = new Map<string, number>();
    for (const d of snap.docs) {
      const m = d.id.match(/^tx-(\d{4}-\d{2})~(\d+)$/);
      if (!m) continue;
      const items = d.data()?.items;
      next.set(m[1], [...(next.get(m[1]) ?? []), ...(Array.isArray(items) ? (items as Transaction[]) : [])]);
      counts.set(m[1], Math.max(counts.get(m[1]) ?? 0, Number(m[2]) + 1));
    }
    months = next;
    chunkCount = counts;
    loaded = true;
  }

  async function writeMonth(ym: string, items: Transaction[]) {
    const chunks = chunkItems(items);
    const before = chunkCount.get(ym) ?? 0;
    const at = new Date().toISOString();
    for (let i = 0; i < chunks.length; i++) await doc(`tx-${ym}~${i}`).set({ items: chunks[i], updatedAt: at });
    for (let i = chunks.length; i < before; i++) await doc(`tx-${ym}~${i}`).delete();
    months.set(ym, items);
    chunkCount.set(ym, chunks.length);
  }

  async function readPrefs(): Promise<Prefs> {
    const s = await doc('prefs').get();
    const p = s.exists ? s.data() : null;
    return {
      aiEnabled: p?.aiEnabled !== false,
      gmailSync: p?.gmailSync === true,
      gmailLastSync: typeof p?.gmailLastSync === 'string' ? p.gmailLastSync : undefined,
      gmailSeen: Array.isArray(p?.gmailSeen) ? (p.gmailSeen as unknown[]).filter((x): x is string => typeof x === 'string') : [],
      gmailScanVersion: typeof p?.gmailScanVersion === 'number' ? p.gmailScanVersion : undefined,
    };
  }

  async function ensure() {
    if (!loaded) await loadAll();
  }

  return {
    kind: 'claude',
    async list() {
      await loadAll();
      return [...months.values()].flat();
    },
    insertMany: (txs) =>
      serial(async () => {
        await ensure();
        const keys = new Set([...months.values()].flat().map((t) => t.dedupeKey));
        const byMonth = new Map<string, Transaction[]>();
        for (const t of txs) {
          if (keys.has(t.dedupeKey)) continue;
          keys.add(t.dedupeKey);
          const ym = monthKey(t.occurredAt);
          byMonth.set(ym, [...(byMonth.get(ym) ?? []), t]);
        }
        let n = 0;
        for (const [ym, add] of byMonth) {
          await writeMonth(ym, [...(months.get(ym) ?? []), ...add]);
          n += add.length;
        }
        return n;
      }),
    update: (id, patch) =>
      serial(async () => {
        await ensure();
        for (const [ym, items] of months) {
          if (items.some((t) => t.id === id)) {
            await writeMonth(ym, items.map((t) => (t.id === id ? { ...t, ...patch } : t)));
            return;
          }
        }
      }),
    remove: (id) =>
      serial(async () => {
        await ensure();
        for (const [ym, items] of months) {
          if (items.some((t) => t.id === id)) {
            await writeMonth(ym, items.filter((t) => t.id !== id));
            return;
          }
        }
      }),
    removeMany: (ids) =>
      serial(async () => {
        await ensure();
        const set = new Set(ids);
        for (const [ym, items] of [...months]) {
          const kept = items.filter((t) => !set.has(t.id));
          if (kept.length !== items.length) await writeMonth(ym, kept);
        }
      }),
    async rules() {
      const s = await doc('rules').get();
      const list = s.exists ? (s.data()?.list as LearnedRule[]) : [];
      return Array.isArray(list) ? list : [];
    },
    setRule: (rule) =>
      serial(async () => {
        const s = await doc('rules').get();
        const cur = (s.exists ? (s.data()?.list as LearnedRule[]) : []) ?? [];
        const list = [...cur.filter((r) => r.merchantKey !== rule.merchantKey), rule];
        await doc('rules').set({ list });
      }),
    async exportAll() {
      await loadAll();
      return [...months.values()].flat();
    },
    clearAll: () =>
      serial(async () => {
        const snap = await col().limit(1000).get();
        for (const d of snap.docs) await doc(d.id).delete();
        months = new Map();
        chunkCount = new Map();
      }),
    getPrefs: () => readPrefs(),
    setPrefs: (p) =>
      serial(async () => {
        const cur = await readPrefs();
        const next = { ...cur, ...p };
        await doc('prefs').set({
          aiEnabled: next.aiEnabled,
          gmailSync: next.gmailSync,
          gmailLastSync: next.gmailLastSync ?? null,
          gmailSeen: next.gmailSeen.slice(-1000),
          gmailScanVersion: next.gmailScanVersion ?? null,
        });
      }),
  };
}
