// claude.ai 上で公開ページとして開かれたときに使える機能
//  - db：データの保存（本人だけが読める領域）
//  - user：本人のID
//  - sample：Claudeに質問（AI分析・カテゴリ分類）
//  - downloads：ファイルの保存
// claude.ai の外（アプリ版・普通のブラウザ）では何も起きない。

/* eslint-disable @typescript-eslint/no-explicit-any */
type Use = (name: string) => Promise<any>;

function host(): { use: Use } | null {
  if (typeof window === 'undefined') return null;
  const c = (window as any).claude;
  return c && typeof c.use === 'function' ? c : null;
}

export const isClaudeHost = () => host() !== null;

const cache = new Map<string, Promise<any>>();

/** 機能を取り出す。使えなければ null（最大約12秒で諦める） */
export function useCapability<T = any>(name: string): Promise<T | null> {
  const h = host();
  if (!h) return Promise.resolve(null);
  if (!cache.has(name)) {
    const timeout = new Promise((r) => setTimeout(() => r(null), 12000));
    cache.set(
      name,
      Promise.race([h.use(name).catch(() => null), timeout]),
    );
  }
  return cache.get(name)!;
}

// ---- Claude への質問 -------------------------------------------------------

export type AiErrorKind = 'unavailable' | 'denied' | 'busy' | 'failed';

export class AiError extends Error {
  constructor(public kind: AiErrorKind, message: string) {
    super(message);
  }
}

const HIDE = new Set(['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed']);

/** Claude にJSONで答えてもらう。ユーザーの操作（タップ）から呼ぶこと */
export async function askClaudeJson<T>(prompt: string, quick = false): Promise<T> {
  const sample = await useCapability<any>('sample');
  if (!sample) throw new AiError('unavailable', 'この画面ではAIを使えません');
  try {
    return (await sample.json(prompt, quick ? { modelTier: 'quick' } : {})) as T;
  } catch (e: any) {
    const code = e?.code as string | undefined;
    if (code && HIDE.has(code)) throw new AiError('denied', 'AIの利用が許可されていません');
    if (code === 'rate_limited') throw new AiError('busy', 'AIが混み合っています。少し時間をおいてください');
    throw new AiError('failed', 'AIの回答を受け取れませんでした。もう一度お試しください');
  }
}

/** ファイルを保存（ダウンロード）。戻り値：保存できたか */
export async function saveFile(filename: string, data: string): Promise<'saved' | 'declined' | 'unavailable'> {
  const dl = await useCapability<any>('downloads');
  if (!dl) return 'unavailable';
  try {
    await dl.save({ filename, data });
    return 'saved';
  } catch (e: any) {
    return e?.code === 'declined' ? 'declined' : 'unavailable';
  }
}

/** 画像つきでClaudeに質問して、JSONで答えてもらう（画像の読み取りが許可されていなければ AiError） */
export async function askClaudeJsonWithImages<T>(prompt: string, images: Blob[]): Promise<T> {
  const sample = await useCapability<any>('sample');
  if (!sample) throw new AiError('unavailable', 'この画面ではAIを使えません');
  try {
    const limits = typeof sample.limits === 'function' ? await sample.limits() : null;
    if (!limits?.images) throw new AiError('unavailable', 'この画面では画像の読み取りを使えません');
    return (await sample.json(prompt, { images })) as T;
  } catch (e: any) {
    if (e instanceof AiError) throw e;
    const code = e?.code as string | undefined;
    if (code && HIDE.has(code)) throw new AiError('denied', 'AIの利用が許可されていません');
    if (code === 'rate_limited') throw new AiError('busy', 'AIが混み合っています。少し時間をおいてください');
    throw new AiError('failed', '画像を読み取れませんでした。もう一度お試しください');
  }
}
