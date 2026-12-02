/* design-system: DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 인건비(S05) — 인건비 화면 공통 조각(칩·이름 동그라미·메뉴 줄·회색 안내). */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import type { PayrollStatus } from '../../payroll/adminLabor';
import { PAYROLL_STATUS_LABEL } from '../../payroll/adminLabor';

type IconName = keyof typeof AppIcon.glyphMap;

export type ChipTone = 'gray' | 'blue' | 'green';

export function Chip({ label, tone = 'gray' }: { label: string; tone?: ChipTone }) {
  return <View style={[s.chip, tone === 'blue' && s.chipBlue, tone === 'green' && s.chipGreen]}>
    <Text style={[s.chipText, tone === 'blue' && s.chipTextBlue, tone === 'green' && s.chipTextGreen]}>{label}</Text>
  </View>;
}

const STATUS_TONE: Record<PayrollStatus, ChipTone> = { none: 'gray', review: 'blue', settled: 'green' };
export function StatusChip({ status }: { status: PayrollStatus }) {
  return <Chip label={PAYROLL_STATUS_LABEL[status]} tone={STATUS_TONE[status]} />;
}

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  return <View style={[s.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
    <Text style={[s.avatarText, size > 40 && { fontSize: 17 }]}>{name.slice(0, 1)}</Text>
  </View>;
}

export function MenuRow({ icon, title, detail, onPress, accessibilityLabel, last = false }: {
  icon: IconName; title: string; detail?: string; onPress: () => void; accessibilityLabel?: string; last?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? (detail ? `${title}, ${detail}` : title)} onPress={onPress}
    style={({ pressed }) => [s.menuRow, !last && s.menuRowBorder, pressed && s.pressed]}>
    <View style={s.menuIcon}><AppIcon name={icon} size={18} color={Colors.gray600} /></View>
    <View style={s.menuText}>
      <Text style={s.menuTitle}>{title}</Text>
      {!!detail && <Text style={s.menuDetail}>{detail}</Text>}
    </View>
    <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
  </Pressable>;
}

/** 회색 정보 안내(노란 경고 대신 쓴다). */
export function InfoNote({ children }: { children: ReactNode }) {
  return <View style={s.note}>
    <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} />
    <Text style={s.noteText}>{children}</Text>
  </View>;
}

export const payrollText = StyleSheet.create({
  num: { fontFamily: Fonts.geistSemiBold, fontVariant: ['tabular-nums'] },
  numBold: { fontFamily: Fonts.geistBold, fontVariant: ['tabular-nums'] },
});

const s = StyleSheet.create({
  chip: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: Colors.gray100, alignSelf: 'flex-start' },
  chipBlue: { backgroundColor: Colors.bg },
  chipGreen: { backgroundColor: Colors.positiveBg },
  chipText: { fontFamily: Fonts.wantedSemiBold, fontSize: 12, lineHeight: 17, color: Colors.gray600 },
  chipTextBlue: { color: Colors.action },
  chipTextGreen: { color: Colors.positive },
  avatar: { backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: Fonts.wantedBold, fontSize: 15, color: Colors.gray600 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 6 },
  menuRowBorder: { borderBottomWidth: 1, borderBottomColor: Colors.hairline },
  pressed: { opacity: 0.6 },
  menuIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  menuText: { flex: 1, minWidth: 0 },
  menuTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, lineHeight: 21, color: Colors.black },
  menuDetail: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 18, color: Colors.gray500 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: Colors.gray50, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12 },
  noteText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray600 },
});
