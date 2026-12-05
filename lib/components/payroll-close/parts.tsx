/* design-system: DESIGN.md 「회색 바탕·글래스 없음」 · S22 급여 마감 v4 공용 조각(단계 카드, 회색 안내, 진행 막대, 행동 글자) */
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';

export type StepLook = 'open' | 'closed' | 'locked';

interface StepCardProps {
  n: number;
  title: string;
  sub: string;
  look: StepLook;
  /** 제목 줄 오른쪽 회색 글자 버튼(다시 보기 등) */
  right?: { label: string; onPress: () => void };
  children?: ReactNode;
}

/** 단계 카드. 지금 단계만 펼치고, 지난 단계는 접고, 아직 못 가는 단계는 점선으로 잠근다. */
export function StepCard({ n, title, sub, look, right, children }: StepCardProps) {
  return (
    <View style={[s.step, look === 'locked' && s.locked, look === 'closed' && s.closed]} accessibilityLabel={look === 'locked' ? `${n}단계 ${title}, ${sub}` : undefined}>
      <View style={s.head}>
        <View style={[s.num, look === 'closed' && s.numClosed, look === 'locked' && s.numLocked]}>
          <NumericText style={[s.numText, look === 'closed' && s.numTextClosed, look === 'locked' && s.numTextLocked]}>{n}</NumericText>
        </View>
        <View style={s.headText}>
          <Text style={[s.title, look === 'locked' && s.titleLocked]} accessibilityRole="header">{title}</Text>
          <Text style={s.sub}>{sub}</Text>
        </View>
        {right && (
          <Pressable accessibilityRole="button" onPress={right.onPress} hitSlop={4} style={({ pressed }) => [s.again, pressed && s.pressed]}>
            <Text style={s.againText}>{right.label}</Text>
          </Pressable>
        )}
      </View>
      {look === 'open' && children}
    </View>
  );
}

/** 카드 안 구분선 */
export function Divider({ inset = true }: { inset?: boolean }) {
  return <View style={[s.divider, inset && s.dividerInset]} />;
}

/** 아이콘 + 회색 글 한 줄(배경 없음). '예상 금액' 안내 등. */
export function InfoLine({ text, strong }: { text: string; strong?: boolean }) {
  return (
    <View style={s.info}>
      <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} />
      <Text style={[s.infoText, strong && s.infoStrong]}>{text}</Text>
    </View>
  );
}

/** 회색 바탕 안내 + 오른쪽 행동 글자(노란 경고 대신). */
export function GrayNote({ text, action, onAction, style }: { text: string; action?: string; onAction?: () => void; style?: object }) {
  return (
    <View style={[s.note, style]}>
      <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} />
      <Text style={s.noteText}>{text}</Text>
      {action && onAction && <ActionText label={action} onPress={onAction} small />}
    </View>
  );
}

export interface NoteItem { key: string; text: string; sub?: string }

/** 회색 바탕 안내 묶음: 굵은 제목 + 본문 + 점 목록 + 오른쪽 행동 글자(주휴 '모두 더하기', 5인 이상·상시 근로자 안내). */
export function NoteBox({ title, body, items = [], action, style }: {
  title?: string; body?: string; items?: readonly NoteItem[]; action?: { label: string; onPress: () => void; busy?: boolean }; style?: object;
}) {
  return (
    <View style={[s.note, s.noteBox, style]} accessibilityLiveRegion="polite">
      <View style={s.noteIcon}><AppIcon name="information-circle-outline" size={18} color={Colors.gray500} /></View>
      <View style={s.noteMain}>
        {!!title && <Text style={s.noteTitle}>{title}</Text>}
        {!!body && <Text style={s.noteBody}>{body}</Text>}
        {items.map(item => (
          <View key={item.key} style={s.li}>
            <Text style={s.liDot}>•</Text>
            <View style={s.noteMain}>
              <Text style={s.liText}>{item.text}</Text>
              {!!item.sub && <Text style={s.liSub}>{item.sub}</Text>}
            </View>
          </View>
        ))}
      </View>
      {action && (action.busy ? <ActivityIndicator style={s.noteBusy} color={Colors.gray500} />
        : <ActionText label={action.label} onPress={action.onPress} small />)}
    </View>
  );
}

/** 파란 행동 글자(44pt 누르는 영역). gray면 회색. */
export function ActionText({ label, onPress, small, gray, disabled, accessibilityLabel }: {
  label: string; onPress: () => void; small?: boolean; gray?: boolean; disabled?: boolean; accessibilityLabel?: string;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }} disabled={disabled}
      onPress={onPress} hitSlop={4} style={({ pressed }) => [s.act, pressed && s.pressed, disabled && s.disabled]}>
      <Text style={[s.actText, small && s.actSmall, gray && s.actGray]}>{label}</Text>
    </Pressable>
  );
}

export function ProgressBar({ value }: { value: number }) {
  const width = `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` as const;
  return <View style={s.prog} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><View style={[s.progFill, { width }]} /></View>;
}

export function Chip({ label, tone = 'gray' }: { label: string; tone?: 'gray' | 'ok' | 'edit' }) {
  return <View style={[s.chip, tone === 'ok' && s.chipOk, tone === 'edit' && s.chipEdit]}>
    <Text style={[s.chipText, tone === 'ok' && s.chipTextOk, tone === 'edit' && s.chipTextEdit]}>{label}</Text>
  </View>;
}

/** 단계 안 큰 버튼. primary면 파란 바탕. */
export function StepButton({ label, onPress, primary = true, busy, disabled }: { label: string; onPress: () => void; primary?: boolean; busy?: boolean; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }}
      disabled={disabled || busy} onPress={onPress} style={({ pressed }) => [s.btn, primary && s.btnPrimary, pressed && s.pressed, (disabled || busy) && s.disabled]}>
      {busy ? <ActivityIndicator color={primary ? Colors.white : Colors.gray600} /> : <Text style={[s.btnText, primary && s.btnTextPrimary]}>{label}</Text>}
    </Pressable>
  );
}

const s = StyleSheet.create({
  step: { backgroundColor: Colors.white, borderRadius: 20, paddingTop: 18, paddingBottom: 8 },
  closed: { paddingBottom: 18 },
  locked: { backgroundColor: 'transparent', borderWidth: 1.5, borderStyle: 'dashed', borderColor: Colors.gray200, paddingBottom: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, minHeight: 48 },
  num: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.action },
  numClosed: { backgroundColor: Colors.bg },
  numLocked: { backgroundColor: Colors.gray100 },
  numText: { fontSize: 14, fontWeight: '600', color: Colors.white },
  numTextClosed: { color: Colors.action },
  numTextLocked: { color: Colors.gray500 },
  headText: { flex: 1, minWidth: 0 },
  title: { fontSize: 17, fontWeight: '700', color: Colors.black },
  titleLocked: { color: Colors.gray400, fontWeight: '600' },
  sub: { fontSize: 14, color: Colors.gray500, marginTop: 2 },
  again: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  againText: { fontSize: 15, color: Colors.gray500 },
  divider: { height: 1, backgroundColor: Colors.hairline, marginTop: 10 },
  dividerInset: { marginHorizontal: 20 },
  info: { flexDirection: 'row', gap: 8, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4 },
  infoText: { flex: 1, fontSize: 14, lineHeight: 21, color: Colors.gray500 },
  infoStrong: { color: Colors.gray600 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.gray100, borderRadius: 14, paddingLeft: 12, paddingRight: 6, paddingVertical: 4, minHeight: 48 },
  noteText: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, color: Colors.gray600, paddingVertical: 6 },
  noteBox: { alignItems: 'flex-start', paddingVertical: 12, paddingRight: 10 },
  noteIcon: { paddingTop: 1 },
  noteMain: { flex: 1, minWidth: 0 },
  noteTitle: { fontSize: 14, lineHeight: 21, fontWeight: '600', color: Colors.gray700 },
  noteBody: { fontSize: 14, lineHeight: 21, color: Colors.gray600 },
  noteBusy: { minHeight: 44, paddingHorizontal: 8 },
  li: { flexDirection: 'row', gap: 6, marginTop: 8 },
  liDot: { fontSize: 14, lineHeight: 21, color: Colors.gray400 },
  liText: { fontSize: 14, lineHeight: 21, color: Colors.gray600 },
  liSub: { fontSize: 13, lineHeight: 19, color: Colors.gray500 },
  act: { minHeight: 44, justifyContent: 'center', paddingLeft: 8, paddingRight: 4 },
  actText: { fontSize: 15, fontWeight: '600', color: Colors.action },
  actSmall: { fontSize: 14 },
  actGray: { color: Colors.gray500, fontWeight: '500' },
  prog: { height: 4, borderRadius: 2, backgroundColor: Colors.gray200, marginHorizontal: 4, overflow: 'hidden' },
  progFill: { height: '100%', backgroundColor: Colors.action, borderRadius: 2 },
  chip: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, backgroundColor: Colors.gray100 },
  chipOk: { backgroundColor: Colors.sentiment.positiveBg },
  chipEdit: { backgroundColor: Colors.bg },
  chipText: { fontSize: 12, fontWeight: '600', color: Colors.gray600 },
  chipTextOk: { color: Colors.positive },
  chipTextEdit: { color: Colors.action },
  btn: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.gray100, marginHorizontal: 20, marginTop: 12, marginBottom: 10 },
  btnPrimary: { backgroundColor: Colors.action },
  btnText: { fontSize: 16, fontWeight: '600', color: Colors.gray700 },
  btnTextPrimary: { color: Colors.white },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
});
