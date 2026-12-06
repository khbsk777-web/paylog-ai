// 楽天ペイ・PayPay アプリの「履歴」画面のスクショから、支払いを読み取って取り込む（claude.ai 版）
import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Screen, ServiceBadge, T } from '@/components/ui';
import { AiError, askClaudeJsonWithImages, isClaudeHost } from '@/lib/claudeHost';
import { shotPrompt, shotToDrafts } from '@/lib/core/screenshot';
import type { Service, TxDraft } from '@/lib/core/types';
import { useData } from '@/lib/DataContext';
import { commitImport, previewImport, type ImportPreview } from '@/lib/importer';
import { useTheme } from '@/lib/theme';

const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

export default function ScreenshotImport() {
  const t = useTheme();
  const { store, txs, reload } = useData();
  const [service, setService] = useState<Service>('rakuten');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [result, setResult] = useState<{ drafts: TxDraft[]; sum: number; total: number | null; matches: boolean | null } | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [done, setDone] = useState<number | null>(null);

  async function pick() {
    setMsg('');
    setResult(null);
    setPreview(null);
    setDone(null);
    const res = await DocumentPicker.getDocumentAsync({ type: ['image/*'], multiple: true, copyToCacheDirectory: true });
    if (res.canceled) return;
    const files = res.assets.slice(0, 6);
    if (files.some((a) => (a.size ?? 0) > 8 * 1024 * 1024)) return setMsg('画像が大きすぎます（1枚8MBまで）。');
    setBusy(true);
    try {
      const blobs = await Promise.all(files.map(async (a) => (a.file ? a.file : await (await fetch(a.uri)).blob())));
      const raw = await askClaudeJsonWithImages<unknown>(shotPrompt(service), blobs);
      const r = shotToDrafts(raw, service);
      setResult(r);
      if (r.drafts.length === 0) return setMsg('支払いを読み取れませんでした。履歴の画面がはっきり写ったスクショを選んでください。');
      setPreview(await previewImport(store, r.drafts, txs));
    } catch (e) {
      setMsg(e instanceof AiError ? e.message : '読み取りに失敗しました。もう一度お試しください。');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!preview) return;
    setBusy(true);
    try {
      const n = await commitImport(store, preview);
      await reload();
      setDone(n);
      setPreview(null);
    } catch {
      setMsg('保存できませんでした。もう一度お試しください。');
    } finally {
      setBusy(false);
    }
  }

  if (!isClaudeHost()) {
    return (
      <Screen>
        <T color={t.sub}>この機能は claude.ai 版の PAYLOG AI で使えます（画像の読み取りにClaudeを使うため）。</T>
      </Screen>
    );
  }

  const skipped = preview ? preview.result.duplicates.length + preview.result.maybeDuplicates.length : 0;

  return (
    <Screen>
      <T size={13} color={t.sub} style={{ lineHeight: 20 }}>
        アプリの「履歴」画面のスクリーンショットを選ぶと、AIが支払いを1件ずつ読み取って集計します。もう登録されている支払いは、2回数えません。
      </T>

      <Card style={{ marginTop: 12 }}>
        <T weight="600">どのアプリの履歴ですか？</T>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          {(['rakuten', 'paypay'] as Service[]).map((sv) => (
            <View key={sv} style={{ flex: 1 }}>
              <Button
                kind={service === sv ? 'primary' : 'ghost'}
                title={sv === 'rakuten' ? '楽天ペイ' : 'PayPay'}
                onPress={() => setService(sv)}
              />
            </View>
          ))}
        </View>
        <T size={12} color={t.sub} style={{ marginTop: 10, lineHeight: 18 }}>
          {service === 'rakuten'
            ? '楽天ペイアプリ → メニュー →「履歴」→「コード払い」で月を選び、画面のスクショを撮ってください（下までスクロールして数枚に分けてもOK・6枚まで）。'
            : 'PayPayアプリ →「支払い」履歴の画面のスクショを撮ってください（6枚まで）。'}
        </T>
        <Button title={busy ? '読み取り中…（30秒ほど）' : 'スクショを選んで読み取る'} disabled={busy} onPress={pick} />
      </Card>

      {result && result.drafts.length > 0 && (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <ServiceBadge service={service} />
            <T weight="700" style={{ flex: 1 }}>読み取った支払い {result.drafts.length}件</T>
            <T weight="700">{yen(result.sum)}</T>
          </View>
          {result.matches === true && <T size={12} color={t.good} style={{ marginTop: 6 }}>✓ 画面の「利用金額合計」{yen(result.total!)} と一致しました</T>}
          {result.matches === false && (
            <T size={12} color={t.bad} style={{ marginTop: 6 }}>
              ⚠ 画面の合計 {yen(result.total!)} と合いません。写っていない行があるか、読み間違いの可能性があります。下の一覧を確認してください。
            </T>
          )}
          {result.drafts.map((d, i) => (
            <View key={i} style={{ flexDirection: 'row', marginTop: 8 }}>
              <T size={12} color={t.sub} style={{ width: 48 }}>{Number(d.occurredAt.slice(5, 7))}/{Number(d.occurredAt.slice(8, 10))}</T>
              <T size={13} style={{ flex: 1 }} numberOfLines={1}>{d.merchant}</T>
              <T size={13} weight="600">{d.direction === 'refund' ? '−' : ''}{yen(d.amount)}</T>
            </View>
          ))}
          {preview && (
            <>
              <T size={12} color={t.sub} style={{ marginTop: 10 }}>
                新しく追加：{preview.ready.length}件{skipped ? ` ／ 登録済みのため追加しない：${skipped}件` : ''}
              </T>
              <Button title={busy ? '保存中…' : preview.ready.length ? `${preview.ready.length}件を追加する` : '追加する支払いはありません'} disabled={busy || !preview.ready.length} onPress={save} />
            </>
          )}
        </Card>
      )}

      {done != null && (
        <Card>
          <T weight="700" color={t.good}>✓ {done}件を追加しました</T>
          <Button title="ホームで合計を見る" onPress={() => router.replace('/')} />
        </Card>
      )}

      {!!msg && <T size={13} color={t.bad} style={{ marginTop: 8 }}>{msg}</T>}
      <T size={11} color={t.faint} style={{ marginTop: 8, lineHeight: 16 }}>
        ・画像はAIの読み取りにだけ使い、保存しません。保存するのは日付・お店・金額だけです。{'\n'}
        ・AIは読み間違えることがあります。画面の合計と一致するかを必ず確かめてください。
      </T>
    </Screen>
  );
}
