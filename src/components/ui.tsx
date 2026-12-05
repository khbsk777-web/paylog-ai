import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { categoryById } from '@/lib/core/categories';
import type { Service, Transaction } from '@/lib/core/types';
import { SERVICE_STYLE, useTheme, yen } from '@/lib/theme';

export function Screen({ children, scroll = true }: { children: React.ReactNode; scroll?: boolean }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const pad = { paddingTop: insets.top + 12, paddingBottom: 32, paddingHorizontal: 20 };
  return scroll ? (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={pad} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1, backgroundColor: t.bg }, pad]}>{children}</View>
  );
}

export function T({ children, size = 15, weight = '400', color, style, numberOfLines, onPress, selectable }: {
  children: React.ReactNode;
  size?: number;
  weight?: TextStyle['fontWeight'];
  color?: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  onPress?(): void;
  selectable?: boolean;
}) {
  const t = useTheme();
  return (
    <Text numberOfLines={numberOfLines} onPress={onPress} selectable={selectable} suppressHighlighting style={[{ fontSize: size, fontWeight: weight, color: color ?? t.text, letterSpacing: 0.2 }, style]}>
      {children}
    </Text>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View style={[{ backgroundColor: t.card, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: t.line, padding: 18, marginBottom: 14 }, style]}>
      {children}
    </View>
  );
}

export function Button({ title, onPress, kind = 'primary', disabled }: { title: string; onPress(): void; kind?: 'primary' | 'ghost' | 'danger'; disabled?: boolean }) {
  const t = useTheme();
  const bg = kind === 'primary' ? t.accent : 'transparent';
  const fg = kind === 'primary' ? t.onAccent : kind === 'danger' ? t.bad : t.text;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: bg,
        borderWidth: kind === 'primary' ? 0 : 1,
        borderColor: kind === 'danger' ? t.bad : t.line,
        borderRadius: 14,
        paddingVertical: 15,
        alignItems: 'center',
        opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
        marginTop: 10,
      })}
    >
      <T weight="600" color={fg}>{title}</T>
    </Pressable>
  );
}

export function ServiceBadge({ service, size = 30 }: { service: Service; size?: number }) {
  const s = SERVICE_STYLE[service];
  return (
    <View
      accessibilityLabel={s.label}
      style={{ width: size, height: size, borderRadius: s.shape === 'circle' ? size / 2 : size * 0.28, backgroundColor: s.color, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.48 }}>{s.short}</Text>
    </View>
  );
}

export function TxRow({ tx, onPress }: { tx: Transaction; onPress?(): void }) {
  const t = useTheme();
  const cat = categoryById(tx.categoryId);
  const d = new Date(tx.occurredAt);
  const time = d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const cancelled = tx.status === 'cancelled';
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, opacity: pressed ? 0.6 : 1 })}>
      <ServiceBadge service={tx.service} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <T weight="500" numberOfLines={1} style={cancelled ? { textDecorationLine: 'line-through' } : undefined}>
          {tx.merchant}
        </T>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: cat.color, marginRight: 5 }} />
          <T size={12} color={t.sub}>
            {cat.name}・{time}
            {tx.needsReview ? '・要確認' : ''}
            {tx.status === 'pending' ? '・仮登録' : ''}
          </T>
        </View>
      </View>
      <T weight="600" color={tx.direction === 'refund' ? t.good : t.text}>
        {tx.direction === 'refund' ? '+' : ''}
        {yen(tx.amount)}
      </T>
    </Pressable>
  );
}

export function Divider() {
  const t = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.line }} />;
}

/** ドーナツグラフ（カテゴリ別の内訳） */
export function Donut({ parts, size = 160, thickness = 20 }: { parts: { value: number; color: string }[]; size?: number; thickness?: number }) {
  const t = useTheme();
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const sum = parts.reduce((s, p) => s + Math.max(p.value, 0), 0);
  let offset = 0;
  return (
    <Svg width={size} height={size}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={t.line} strokeWidth={thickness} fill="none" />
      {sum > 0 &&
        parts.map((p, i) => {
          const len = (Math.max(p.value, 0) / sum) * c;
          const el = (
            <Circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={r}
              stroke={p.color}
              strokeWidth={thickness}
              fill="none"
              strokeDasharray={`${Math.max(len - 2, 0)} ${c}`}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          );
          offset += len;
          return el;
        })}
    </Svg>
  );
}

/** 棒グラフ（月別の支出） */
export function Bars({ values, labels, highlight, height = 140 }: { values: number[]; labels: string[]; highlight?: number; height?: number }) {
  const t = useTheme();
  const max = Math.max(...values, 1);
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', height }}>
        {values.map((v, i) => (
          <View key={i} style={{ flex: 1, alignItems: 'center' }}>
            <View
              style={{
                width: '58%',
                height: Math.max((v / max) * height, v > 0 ? 3 : 1),
                borderRadius: 4,
                backgroundColor: i === highlight ? t.accent : t.line,
              }}
            />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', marginTop: 6 }}>
        {labels.map((l, i) => (
          <T key={i} size={10} color={i === highlight ? t.text : t.faint} style={{ flex: 1, textAlign: 'center' }}>
            {l}
          </T>
        ))}
      </View>
    </View>
  );
}

type IconName = 'home' | 'list' | 'plus' | 'chart' | 'gear';
export function Icon({ name, color, size = 24 }: { name: IconName; color: string; size?: number }) {
  const p = { stroke: color, strokeWidth: 1.8, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'home' && <Path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" {...p} />}
      {name === 'list' && <Path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" {...p} />}
      {name === 'plus' && (
        <>
          <Rect x="3" y="3" width="18" height="18" rx="6" {...p} />
          <Path d="M12 8v8M8 12h8" {...p} />
        </>
      )}
      {name === 'chart' && <Path d="M4 20V10M10 20V4M16 20v-7M22 20H2" {...p} />}
      {name === 'gear' && (
        <>
          <Circle cx="12" cy="12" r="3" {...p} />
          <Path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" {...p} />
        </>
      )}
    </Svg>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return (
    <T size={12} weight="600" color={t.sub} style={{ marginBottom: 8, marginTop: 6, letterSpacing: 1 }}>
      {children}
    </T>
  );
}
