// Web用の確認ダイアログ（画面内に表示）
import { useEffect, useState } from 'react';
import { Modal, Platform, View } from 'react-native';
import { onConfirmRequest, type ConfirmRequest } from '@/lib/confirm';
import { useTheme } from '@/lib/theme';
import { Button, T } from './ui';

export function ConfirmHost() {
  const t = useTheme();
  const [req, setReq] = useState<ConfirmRequest | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    onConfirmRequest(setReq);
    return () => onConfirmRequest(null);
  }, []);

  if (!req) return null;
  const close = (ok: boolean) => {
    req.resolve(ok);
    setReq(null);
  };
  return (
    <Modal transparent animationType="fade" onRequestClose={() => close(false)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 }}>
        <View style={{ backgroundColor: t.card, borderRadius: 18, padding: 20, maxWidth: 420, width: '100%', alignSelf: 'center' }}>
          <T size={17} weight="700">{req.title}</T>
          <T size={14} color={t.sub} style={{ marginTop: 8, lineHeight: 21 }}>{req.message}</T>
          <Button kind="danger" title={req.okLabel} onPress={() => close(true)} />
          <Button kind="ghost" title="キャンセル" onPress={() => close(false)} />
        </View>
      </View>
    </Modal>
  );
}
