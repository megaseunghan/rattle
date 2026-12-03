/* design-system: DESIGN.md — 매장 설정 묶음 v2(2026-12-03 확정): 흰 카드 + 색 아이콘 32 줄 + 회색 값, 회색 안내 줄. */
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { TILE_TONES } from '../home/tasks/taskTiles';

type IconName = ComponentProps<typeof AppIcon>['name'];
export type SettingTone = 'blue' | 'green' | 'orange' | 'gray';

const TONES: Record<SettingTone, { background: string; color: string }> = {
  ...TILE_TONES,
  gray: { background: Colors.gray100, color: Colors.gray600 },
};

/** 흰 카드. caption은 카드 안 맨 위 회색 제목('사장님만 정해요'). */
export function SettingsCard({ caption, children }: { caption?: string; children: ReactNode }) {
  return <View style={s.card}>
    {caption ? <Text style={s.caption} accessibilityRole="header">{caption}</Text> : null}
    {children}
  </View>;
}

export interface SettingRowProps {
  label: string;
  icon: IconName;
  tone?: SettingTone;
  /** 이름 아래 작은 회색 한 줄. */
  detail?: string | null;
  /** 오른쪽 회색 값. null이면 unset 문구를 연한 회색으로. */
  value: string | null;
  unset?: string;
  /** 보기만(점장 등): 누를 수 없고 › 없음. */
  readOnly?: boolean;
  disabled?: boolean;
  first?: boolean;
  onPress?: () => void;
  testID?: string;
}

/** 한 줄 + ›. 누르면 아래 시트나 다른 화면. 값은 굵게·검게 하지 않는다(RQ-39 피드백). */
export function SettingRow({ label, icon, tone = 'blue', detail, value, unset = '아직 안 정했어요', readOnly, disabled, first, onPress, testID }: SettingRowProps) {
  const palette = TONES[tone];
  const shown = value ?? unset;
  const off = readOnly || disabled;
  return <Pressable testID={testID} disabled={off} onPress={onPress} accessibilityRole={readOnly ? 'text' : 'button'}
    accessibilityLabel={`${label}${detail ? `, ${detail}` : ''}, ${shown}`} accessibilityState={readOnly ? undefined : { disabled: !!disabled }}
    style={({ pressed }) => [s.row, !first && s.rowBorder, disabled && s.rowDisabled, pressed && s.pressed]}>
    <View style={[s.icon, { backgroundColor: palette.background }]}><AppIcon name={icon} size={18} color={palette.color} accessible={false} /></View>
    <View style={detail ? s.labelWide : s.labelTight}>
      <Text style={s.label}>{label}</Text>
      {detail ? <Text style={s.detail}>{detail}</Text> : null}
    </View>
    <Text style={[s.value, detail ? s.valueNarrow : s.valueWide, value == null && s.unset]} numberOfLines={2}>{shown}</Text>
    {readOnly ? null : <AppIcon name="chevron-forward" size={16} color={Colors.gray400} accessible={false} />}
  </Pressable>;
}

/** 카드 맨 아래 회색 안내(i 아이콘 + 글). */
export function CardTip({ children }: { children: string }) {
  return <View style={s.tip}>
    <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} accessible={false} />
    <Text style={s.tipText}>{children}</Text>
  </View>;
}

/** 화면 맨 위 회색 안내 + 오른쪽 파란 글자 행동(노란색 쓰지 않음). */
export function InfoNote({ message, actionLabel, onAction, actionDisabled }: { message: string; actionLabel?: string; onAction?: () => void; actionDisabled?: boolean }) {
  return <View style={s.note} accessibilityRole="summary" accessibilityLiveRegion="polite">
    <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} accessible={false} />
    <Text style={s.noteText}>{message}</Text>
    {actionLabel && onAction ? <TextAction label={actionLabel} onPress={onAction} disabled={actionDisabled} /> : null}
  </View>;
}

export function TextAction({ label, onPress, disabled, tone = 'action' }: { label: string; onPress: () => void; disabled?: boolean; tone?: 'action' | 'gray' | 'faint' }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} hitSlop={4}
    style={({ pressed }) => [s.textAction, pressed && s.textActionPressed, disabled && s.rowDisabled]}>
    <Text style={[s.textActionLabel, tone === 'gray' && s.textGray, tone === 'faint' && s.textFaint]}>{label}</Text>
  </Pressable>;
}

const s = StyleSheet.create({
  card: { backgroundColor: Colors.white, borderRadius: 20, overflow: 'hidden' },
  caption: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.gray500, paddingTop: 16, paddingHorizontal: 20, paddingBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10, paddingLeft: 16, paddingRight: 14 },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  rowDisabled: { opacity: 0.45 },
  pressed: { backgroundColor: Colors.gray50 },
  icon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  labelTight: { flexShrink: 0 },
  labelWide: { flex: 1, minWidth: 0 },
  label: { fontFamily: Fonts.wantedMedium, fontSize: 15, lineHeight: 21, color: Colors.black },
  detail: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 18, color: Colors.gray500, marginTop: 2 },
  value: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 20, color: Colors.gray500, textAlign: 'right' },
  valueWide: { flex: 1, minWidth: 0 },
  valueNarrow: { maxWidth: '46%' },
  unset: { color: Colors.gray400 },
  tip: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingTop: 12, paddingBottom: 16, paddingHorizontal: 20, borderTopWidth: 1, borderTopColor: Colors.hairline },
  tipText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, borderRadius: 14, backgroundColor: Colors.gray100, paddingVertical: 4, paddingLeft: 12, paddingRight: 4 },
  noteText: { flex: 1, minWidth: 0, paddingVertical: 8, fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 20, color: Colors.gray600 },
  textAction: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 10 },
  textActionPressed: { backgroundColor: Colors.tinted },
  textActionLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.action },
  textGray: { fontFamily: Fonts.wantedMedium, color: Colors.gray500 },
  textFaint: { fontFamily: Fonts.wantedRegular, color: Colors.gray400 },
});
