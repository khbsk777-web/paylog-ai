import { useColorScheme } from 'react-native';
import type { Service } from './core/types';

const light = {
  bg: '#FFFFFF',
  surface: '#F7F7F5',
  card: '#FFFFFF',
  text: '#16181D',
  sub: '#6B7280',
  faint: '#9CA3AF',
  line: '#ECECEA',
  accent: '#1F2A44', // 深いネイビー（高級感のための差し色）
  gold: '#B08D57',
  good: '#2F855A',
  bad: '#C53030',
  onAccent: '#FFFFFF',
};

const dark: typeof light = {
  bg: '#0E0F12',
  surface: '#16181D',
  card: '#1B1E24',
  text: '#F3F4F6',
  sub: '#A1A1AA',
  faint: '#71717A',
  line: '#2A2D34',
  accent: '#D9C7A3',
  gold: '#D9C7A3',
  good: '#68D391',
  bad: '#FC8181',
  onAccent: '#0E0F12',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}

/**
 * PayPay・楽天ペイの見分け方
 * どちらも赤系なので「色＋形＋文字」で区別する（公式ロゴは使わない）
 *  - PayPay：明るい赤・丸いバッジ「P」
 *  - 楽天ペイ：ワインレッド・角丸の四角バッジ「R」
 */
export const SERVICE_STYLE: Record<Service, { label: string; short: string; color: string; shape: 'circle' | 'square' }> = {
  paypay: { label: 'PayPay', short: 'P', color: '#E8323C', shape: 'circle' },
  rakuten: { label: '楽天ペイ', short: 'R', color: '#8C1D40', shape: 'square' },
};

export const yen = (n: number) => `${n < 0 ? '−' : ''}¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;
