import type { Session } from '@supabase/supabase-js';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { notificationsSupported, syncNotifications } from './notificationSync';
import { normalizeMerchant } from './core/dedupe';
import type { Transaction } from './core/types';
import { setClaudeAiEnabled } from './ai';
import { GmailSyncError, runGmailSync, type SyncSummary } from './gmailSync';
import { artifactStore, type ArtifactStore } from './artifactStore';
import { isClaudeHost, useCapability } from './claudeHost';
import { cloudStore, localStore, type DataStore } from './store';
import { isCloudEnabled, supabase } from './supabase';

/** cloud = Supabase / claude = claude.ai のページ用データベース / local = この端末だけ */
export type StoreMode = 'cloud' | 'claude' | 'local';

interface DataState {
  ready: boolean;
  mode: StoreMode;
  /** claude モードのときだけ（設定の保存に使う） */
  claudeStore: ArtifactStore | null;
  /** 読み込み失敗時のメッセージ */
  loadError: string;
  /** Gmail自動取り込みの結果・状態のお知らせ */
  gmailNote: string;
  gmailBusy: boolean;
  /** Gmailから楽天ペイを取り込む（初回は過去 firstDays 日分） */
  syncGmail(firstDays?: number): Promise<SyncSummary | null>;
  session: Session | null;
  /** cloud: ログイン＋（設定していれば）二段階認証まで完了しているか */
  signedIn: boolean;
  needsMfa: boolean;
  store: DataStore;
  txs: Transaction[];
  reload(): Promise<void>;
  setCategory(tx: Transaction, categoryId: string, learn: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  refreshAuth(): Promise<void>;
}

const Ctx = createContext<DataState | null>(null);

export function DataProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [needsMfa, setNeedsMfa] = useState(false);
  const [authReady, setAuthReady] = useState(!isCloudEnabled);
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [loadError, setLoadError] = useState('');
  // claude.ai 上で開かれたときは、ページ用データベースに保存する
  const useHost = !isCloudEnabled && isClaudeHost();
  const [hostReady, setHostReady] = useState(!useHost);
  const [claudeStore, setClaudeStore] = useState<ArtifactStore | null>(null);

  useEffect(() => {
    if (!useHost) return;
    let alive = true;
    (async () => {
      const [db, user] = await Promise.all([useCapability('db'), useCapability('user')]);
      const uid: string | null = user ? await user.id().catch(() => null) : null;
      if (!alive) return;
      if (db && uid) {
        const cs = artifactStore(db, uid);
        cs.getPrefs().then((p) => setClaudeAiEnabled(p.aiEnabled)).catch(() => {});
        setClaudeStore(cs);
      }
      else setLoadError('保存先（Claude）に接続できなかったため、この画面だけで動いています。閉じるとデータは消えます。');
      setHostReady(true);
    })();
    return () => {
      alive = false;
    };
  }, [useHost]);

  const mode: StoreMode = isCloudEnabled ? 'cloud' : claudeStore ? 'claude' : 'local';
  const store = useMemo<DataStore>(
    () => (isCloudEnabled && session ? cloudStore(session.user.id) : claudeStore ?? localStore),
    [session, claudeStore],
  );

  const refreshAuth = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    if (data.session) {
      // 二段階認証を登録済みなのに、まだ認証していない状態か
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      setNeedsMfa(aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2');
    } else setNeedsMfa(false);
    setAuthReady(true);
  }, []);

  useEffect(() => {
    if (!supabase) return;
    refreshAuth();
    const { data } = supabase.auth.onAuthStateChange(() => {
      refreshAuth();
    });
    return () => data.subscription.unsubscribe();
  }, [refreshAuth]);

  const signedIn = !isCloudEnabled || (!!session && !needsMfa);

  const reload = useCallback(async () => {
    if (!signedIn || !hostReady) return setTxs([]);
    try {
      const list = await store.list();
      list.sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
      setTxs(list);
      setLoadError((e) => (e.startsWith('データを読み込めません') ? '' : e));
    } catch {
      setLoadError('データを読み込めませんでした。通信状態を確認して、もう一度開いてください。');
    }
  }, [store, signedIn, hostReady]);

  useEffect(() => {
    reload().catch(console.warn);
  }, [reload]);

  // Android：アプリを開いた時・前面に戻った時に、たまった支払い通知を仮登録
  useEffect(() => {
    if (!signedIn || !notificationsSupported) return;
    const run = async () => {
      try {
        const n = await syncNotifications(store, await store.list());
        if (n > 0) await reload();
      } catch (e) {
        console.warn('通知の取り込みに失敗', e);
      }
    };
    run();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && run());
    return () => sub.remove();
  }, [signedIn, store, reload]);

  // アカウント版：アプリに戻ってきたとき、最新のデータを読み直す（Googleスクリプトが10分ごとに登録するため）。
  // 通信を減らすため、前回から1分以上たったときだけ。
  const lastReload = useRef(Date.now());
  useEffect(() => {
    if (!signedIn || mode !== 'cloud') return;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active' && Date.now() - lastReload.current > 60_000) {
        lastReload.current = Date.now();
        reload();
      }
    });
    return () => sub.remove();
  }, [signedIn, mode, reload]);

  const setCategory = useCallback(
    async (tx: Transaction, categoryId: string, learn: boolean) => {
      await store.update(tx.id, { categoryId, needsReview: false });
      if (learn) await store.setRule({ merchantKey: normalizeMerchant(tx.merchant), categoryId });
      await reload();
    },
    [store, reload],
  );

  // ---- Gmail（楽天ペイ）自動取り込み ----
  const [gmailNote, setGmailNote] = useState('');
  const [gmailBusy, setGmailBusy] = useState(false);
  const syncGmail = useCallback(
    async (firstDays?: number): Promise<SyncSummary | null> => {
      if (!claudeStore || gmailBusy) return null;
      setGmailBusy(true);
      setGmailNote('Gmailで支払いのメールを確認しています…');
      try {
        const r = await runGmailSync(claudeStore, await claudeStore.list(), {
          firstDays,
          onProgress: (d, t) => setGmailNote(`支払いのメールを読んでいます（${d}/${t}）…`),
        });
        await reload();
        setGmailNote(
          r.inserted > 0
            ? `Gmailから支払いを${r.inserted}件、自動で取り込みました。${r.more ? '（続きは次回取り込みます）' : ''}`
            : r.unreadable > 0
              ? `支払いのメールのうち${r.unreadable}件は読み取れませんでした。`
              : '',
        );
        return r;
      } catch (e) {
        setGmailNote(e instanceof GmailSyncError ? e.message : 'Gmailからの取り込みに失敗しました。');
        return null;
      } finally {
        setGmailBusy(false);
      }
    },
    [claudeStore, gmailBusy, reload],
  );

  // 一度オンにした人は、アプリを開くたびに自動で取り込む
  useEffect(() => {
    if (!claudeStore) return;
    let done = false;
    claudeStore
      .getPrefs()
      .then((p) => {
        if (p.gmailSync && !done) syncGmail();
      })
      .catch(() => {});
    return () => {
      done = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claudeStore]);

  const remove = useCallback(
    async (id: string) => {
      await store.remove(id);
      await reload();
    },
    [store, reload],
  );

  const value: DataState = { ready: authReady && hostReady, mode, claudeStore, loadError, gmailNote, gmailBusy, syncGmail, session, signedIn, needsMfa, store, txs, reload, setCategory, remove, refreshAuth };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): DataState {
  const v = useContext(Ctx);
  if (!v) throw new Error('DataProvider がありません');
  return v;
}
