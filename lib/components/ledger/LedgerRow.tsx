/**
 * 매입·비용 한 줄(S06 v2): 왼쪽 동그란 아이콘(색은 아이콘에만) + 이름·작은 설명 + 오른쪽 금액.
 * 예정 금액(아직 나가지 않은 고정비)은 회색 '29,900원 예정'. 누를 수 없는 줄은 오른쪽 화살표가 없다.
 */
import { memo, type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';

export type LedgerTone = 'green' | 'blue' | 'orange' | 'gray';
type IconName = ComponentProps<typeof AppIcon>['name'];

const TONES: Record<LedgerTone, { color: string; bg: string }> = {
  green: { color: Colors.sentiment.positive, bg: Colors.sentiment.positiveBg },
  blue: { color: Colors.action, bg: Colors.bg },
  orange: { color: Colors.sentiment.neutral, bg: Colors.sentiment.neutralBg },
  gray: { color: Colors.gray600, bg: Colors.gray100 },
};

export function LedgerIcon({ name, tone, size = 36 }: { name: string; tone: LedgerTone; size?: number }) {
  const palette = TONES[tone];
  return <View style={[s.icon, { width: size, height: size, borderRadius: size / 2, backgroundColor: palette.bg }]} importantForAccessibility="no-hide-descendants">
    <AppIcon name={name as IconName} size={Math.round(size * 0.5)} color={palette.color} />
  </View>;
}

export interface LedgerRowItem {
  key: string;
  title: string;
  sub?: string;
  amount: string;
  /** 아직 나가지 않은 예정 금액(회색) */
  scheduled?: boolean;
  icon?: { name: string; tone: LedgerTone };
  accessibilityLabel: string;
  /** 없으면 누를 수 없는 줄 */
  onPress?: () => void;
}

export const LedgerRow = memo(function LedgerRow({ item, divider = false }: { item: LedgerRowItem; divider?: boolean }) {
  const body = <>
    {item.icon && <LedgerIcon name={item.icon.name} tone={item.icon.tone} />}
    <View style={s.left}>
      <Text style={s.title} numberOfLines={2}>{item.title}</Text>
      {item.sub ? <NumericText style={s.sub} numberOfLines={1}>{item.sub}</NumericText> : null}
    </View>
    <NumericText style={[s.amount, item.scheduled && s.scheduled]} numberOfLines={1}>{item.amount}</NumericText>
    {item.onPress && <AppIcon name="chevron-forward" size={16} color={Colors.gray400} />}
  </>;
  if (!item.onPress) {
    return <View style={[s.row, divider && s.divider]} accessible accessibilityLabel={item.accessibilityLabel}>{body}</View>;
  }
  return <Pressable onPress={item.onPress} accessibilityRole="button" accessibilityLabel={item.accessibilityLabel}
    style={({ pressed }) => [s.row, divider && s.divider, pressed && s.pressed]}>{body}</Pressable>;
});

const s = StyleSheet.create({
  icon: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 10 },
  divider: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  pressed: { opacity: 0.6 },
  left: { flex: 1, minWidth: 0 },
  title: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, lineHeight: 21, color: Colors.black },
  sub: { fontSize: 13, lineHeight: 19, color: Colors.gray500, marginTop: 1 },
  amount: { fontSize: 15, fontWeight: '600', color: Colors.black, maxWidth: '45%' },
  scheduled: { color: Colors.gray500, fontWeight: '500' },
});
