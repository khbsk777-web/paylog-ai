// claude.ai ページ用データベースへの保存（ニセモノのDBで検証）
import { describe, expect, it } from 'vitest';
import { artifactStore } from '../src/lib/artifactStore';
import { makeDedupeKey } from '../src/lib/core/dedupe';
import type { Transaction } from '../src/lib/core/types';

/** 本物と同じ決まり（偶数個のパスは文書、set は丸ごと置き換え、256KB上限）を持つニセDB */
function fakeDb() {
  const docs = new Map<string, Record<string, unknown>>();
  let writes = 0;
  const docRef = (path: string) => {
    if (path.split('/').length % 2 !== 0) throw new TypeError('document path must have even segments: ' + path);
    return {
      id: path.split('/').pop()!,
      async get() {
        const d = docs.get(path);
        return { id: path.split('/').pop()!, exists: !!d, data: () => (d ? structuredClone(d) : undefined) };
      },
      async set(data: Record<string, unknown>) {
        if (new TextEncoder().encode(JSON.stringify(data)).length > 256 * 1024) throw { code: 'invalid_argument', message: 'too large' };
        writes++;
        docs.set(path, structuredClone(data));
      },
      async delete() {
        docs.delete(path);
      },
    };
  };
  const db = {
    doc: docRef,
    collection(path: string) {
      if (path.split('/').length % 2 !== 1) throw new TypeError('collection path must have odd segments: ' + path);
      const q = {
        doc: (id: string) => docRef(`${path}/${id}`),
        limit: () => q,
        async get() {
          const list = [...docs.keys()]
            .filter((k) => k.startsWith(path + '/') && k.split('/').length === path.split('/').length + 1)
            .sort()
            .map((k) => ({ id: k.split('/').pop()!, exists: true, data: () => structuredClone(docs.get(k)) }));
          return { docs: list, size: list.length, empty: list.length === 0 };
        },
      };
      return q;
    },
  };
  return { db, docs, writes: () => writes };
}

const tx = (i: number, month = '11', extra: Partial<Transaction> = {}): Transaction => {
  const b = {
    id: `id-${month}-${i}`,
    service: 'paypay' as const,
    occurredAt: `2026-${month}-${String((i % 28) + 1).padStart(2, '0')}T12:00:00+09:00`,
    merchant: `店${i}`,
    amount: 100 + i,
    direction: 'payment' as const,
    status: 'confirmed' as const,
    categoryId: 'other',
    source: 'csv' as const,
    externalId: `E${month}${i}`,
    ...extra,
  };
  return { ...b, dedupeKey: makeDedupeKey(b) };
};

describe('Claude保存（ページ用データベース）', () => {
  it('本人専用の場所に、月ごとにまとめて保存する', async () => {
    const f = fakeDb();
    const s = artifactStore(f.db, 'U1');
    expect(await s.insertMany([tx(1, '10'), tx(2, '11'), tx(3, '11')])).toBe(3);
    expect([...f.docs.keys()].sort()).toEqual(['data/users/U1/tx-2026-10~0', 'data/users/U1/tx-2026-11~0']);
    expect((await s.list()).length).toBe(3);
  });

  it('同じ取引を2回入れても増えない（読み込み直しても）', async () => {
    const f = fakeDb();
    await artifactStore(f.db, 'U1').insertMany([tx(1), tx(2)]);
    const again = artifactStore(f.db, 'U1'); // 別の端末で開いた想定
    expect(await again.insertMany([tx(1), tx(2), tx(3)])).toBe(1);
    expect((await again.list()).length).toBe(3);
  });

  it('カテゴリ変更・削除が正しい月の文書に反映される', async () => {
    const f = fakeDb();
    const s = artifactStore(f.db, 'U1');
    await s.insertMany([tx(1, '10'), tx(2, '11')]);
    await s.update('id-11-2', { categoryId: 'food' });
    await s.remove('id-10-1');
    const list = await artifactStore(f.db, 'U1').list();
    expect(list).toHaveLength(1);
    expect(list[0].categoryId).toBe('food');
    expect(f.docs.has('data/users/U1/tx-2026-10~0')).toBe(false); // 空になった月は文書ごと消す
  });

  it('1か月3,000件でも、256KB以下の文書に自動で分けて保存・削除で元に戻る', async () => {
    const f = fakeDb();
    const s = artifactStore(f.db, 'U1');
    const many = Array.from({ length: 3000 }, (_, i) => tx(i, '11', { merchant: 'セブン-イレブン 篠栗駅前店 テスト店舗名', memo: 'メモ'.repeat(10) }));
    expect(await s.insertMany(many)).toBe(3000);
    const chunks = [...f.docs.keys()].filter((k) => k.includes('tx-2026-11~'));
    expect(chunks.length).toBeGreaterThan(1);
    for (const k of chunks) expect(new TextEncoder().encode(JSON.stringify(f.docs.get(k))).length).toBeLessThan(256 * 1024);
    expect((await artifactStore(f.db, 'U1').list()).length).toBe(3000);
    // 減ったら余った文書は消える
    await s.removeMany!(many.slice(0, 2990).map((t) => t.id));
    expect([...f.docs.keys()].filter((k) => k.includes('tx-2026-11~'))).toEqual(['data/users/U1/tx-2026-11~0']);
    expect((await artifactStore(f.db, 'U1').list()).length).toBe(10);
  });

  it('学習ルール・設定・全削除', async () => {
    const f = fakeDb();
    const s = artifactStore(f.db, 'U1');
    await s.setRule({ merchantKey: 'a', categoryId: 'food' });
    await s.setRule({ merchantKey: 'a', categoryId: 'cafe' });
    expect(await s.rules()).toEqual([{ merchantKey: 'a', categoryId: 'cafe' }]);
    expect((await s.getPrefs()).aiEnabled).toBe(true);
    await s.setPrefs({ aiEnabled: false });
    expect((await s.getPrefs()).aiEnabled).toBe(false);
    await s.insertMany([tx(1)]);
    await s.clearAll();
    expect(f.docs.size).toBe(0);
  });

  it('同時に書き込んでも取りこぼさない（1つずつ順番に書く）', async () => {
    const f = fakeDb();
    const s = artifactStore(f.db, 'U1');
    await Promise.all([s.insertMany([tx(1)]), s.insertMany([tx(2)]), s.insertMany([tx(3)])]);
    expect((await artifactStore(f.db, 'U1').list()).length).toBe(3);
  });

  it('他の人の場所には書かない', async () => {
    const f = fakeDb();
    await artifactStore(f.db, 'U1').insertMany([tx(1)]);
    expect((await artifactStore(f.db, 'U2').list()).length).toBe(0);
  });
});
