// お試し用のサンプルデータ（架空）。メモに「サンプル」と入る。
import type { TxDraft } from './core/types';

const SHOPS: [string, 'paypay' | 'rakuten', number, number][] = [
  // 店名, サービス, 最小金額, 最大金額
  ['セブン-イレブン 篠栗店', 'paypay', 150, 900],
  ['ローソン 篠栗駅前店', 'rakuten', 150, 800],
  ['すき家 篠栗店', 'paypay', 450, 1300],
  ['トライアル 篠栗店', 'paypay', 1800, 7500],
  ['ウエルシア 篠栗店', 'rakuten', 600, 3500],
  ['ENEOS 篠栗SS', 'paypay', 3000, 6000],
  ['ダイソー 篠栗店', 'rakuten', 110, 1100],
  ['スターバックス 福岡店', 'paypay', 500, 900],
  ['ヨドバシカメラ 博多', 'rakuten', 2000, 15000],
];

function rand(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

export function makeSampleDrafts(today = new Date()): TxDraft[] {
  const r = rand(20261129);
  const out: TxDraft[] = [];
  for (let back = 55; back >= 0; back--) {
    const d = new Date(today.getTime() - back * 86400000);
    const count = Math.floor(r() * 2.2);
    for (let i = 0; i < count; i++) {
      const [merchant, service, min, max] = SHOPS[Math.floor(r() * SHOPS.length)];
      const h = 8 + Math.floor(r() * 14);
      const jst = new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
      out.push({
        service,
        merchant,
        amount: Math.round((min + r() * (max - min)) / 10) * 10,
        occurredAt: `${jst}T${String(h).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}:00+09:00`,
        direction: 'payment',
        status: 'confirmed',
        source: 'manual',
        externalId: `sample-${back}-${i}`,
        memo: 'サンプル',
      });
    }
  }
  return out;
}
