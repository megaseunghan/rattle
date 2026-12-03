/**
 * M05 하루 근무 시트(시안 WP-v1 B안, 확정 2026-12-03 · RQ-35).
 * - 직원이 보낸 날: 보낸 시간·메모 → '돌려보내기' / '맞아요, 확인'. '시간 직접 고치기'로 고치기 화면.
 * - 고치기: (새 날이면 날짜 휠) → 시·분 휠(1분 단위) → 메모 → '휴무였어요'(0분) / '저장하기'.
 * - 넣은 날이면 '바꾼 기록 보기'.
 * 저장·확인 동작과 검사는 DailyWorkPanel이 맡는다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import type { DailyWorkHistory, DailyWorkRecord } from '../../../../types';
import { WorkSheet } from '../WorkSheet';
import { NumericText } from '../../ui/NumericText';
import { UnderlineInput } from '../../join/UnderlineInput';
import { formatKoreanDate } from '../../pickers';
import { durationText } from '../../../work/payEstimate';
import { DayWheel, MinutesWheel } from './DailyWheels';

export type DailySheetView = 'review' | 'edit';
const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
export const minutesText = (minutes: number) => minutes === 0 ? '휴무' : durationText(minutes);
const STATUS_TEXT = { pending: '직원이 보냄', approved: '확인함', rejected: '돌려보냄' } as const;

interface Props {
  visible: boolean;
  row: DailyWorkRecord | null;
  /** 새 날을 넣을 때 고를 수 있는 날 */
  days: readonly string[];
  view: DailySheetView;
  date: string;
  minutes: number;
  note: string;
  reviewNote: string;
  isAdmin: boolean;
  busy: boolean;
  readOnly: boolean;
  message: string | null;
  history: DailyWorkHistory[] | null;
  /** 넣은 날을 고치지 않았으면 저장을 막는다(그대로 저장해도 판이 바뀌고 끝낸 정산이 다시 열림). */
  saveDisabled: boolean;
  dayOffDisabled: boolean;
  onDate: (iso: string) => void;
  onMinutes: (minutes: number) => void;
  onNote: (text: string) => void;
  onReviewNote: (text: string) => void;
  onView: (view: DailySheetView) => void;
  onSave: (dayOff: boolean) => void;
  onReview: (status: 'approved' | 'rejected') => void;
  onHistory: () => void;
  onClose: () => void;
}

function Buttons({ left, right }: { left: { label: string; onPress: () => void; disabled?: boolean }; right: { label: string; onPress: () => void; disabled?: boolean } }) {
  return <View style={s.buttons}>
    <Pressable accessibilityRole="button" accessibilityLabel={left.label} accessibilityState={{ disabled: !!left.disabled }} disabled={left.disabled}
      onPress={left.onPress} style={({ pressed }) => [s.button, s.secondary, pressed && s.pressed, left.disabled && s.disabled]}>
      <Text style={s.secondaryText}>{left.label}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={right.label} accessibilityState={{ disabled: !!right.disabled }} disabled={right.disabled}
      onPress={right.onPress} style={({ pressed }) => [s.button, s.primary, pressed && s.pressed, right.disabled && s.disabled]}>
      <Text style={s.primaryText}>{right.label}</Text>
    </Pressable>
  </View>;
}

export function DailyWorkSheet(props: Props) {
  const { row, view, isAdmin, busy, readOnly } = props;
  const locked = busy || readOnly;
  const title = row ? formatKoreanDate(row.work_date) : '다른 날 넣기';
  const reviewing = !!row && isAdmin && row.status === 'pending' && view === 'review';
  const footer = <View style={s.footer}>
    {!!props.message && <Text accessibilityRole="alert" style={s.message}>{props.message}</Text>}
    {reviewing
      ? <Buttons left={{ label: '돌려보내기', onPress: () => props.onReview('rejected'), disabled: locked || !props.reviewNote.trim() }}
        right={{ label: '맞아요, 확인', onPress: () => props.onReview('approved'), disabled: locked }} />
      : <Buttons left={{ label: '휴무였어요', onPress: () => props.onSave(true), disabled: locked || (!row && !props.days.length) || props.dayOffDisabled }}
        right={{ label: isAdmin ? '저장하기' : '보내기', onPress: () => props.onSave(false), disabled: locked || (!row && !props.days.length) || props.saveDisabled }} />}
  </View>;
  return <WorkSheet visible={props.visible} title={title} onClose={props.onClose} footer={footer}>
    {row && <Text style={s.sub}>{STATUS_TEXT[row.status]} · 그날 시급 <NumericText style={s.subNum}>{won(Number(row.applied_hourly_wage))}</NumericText></Text>}
    {reviewing && row ? <View style={s.block}>
      <View style={s.submitted}>
        <Text style={s.submittedLabel}>직원이 적은 시간</Text>
        <NumericText style={s.submittedValue}>{minutesText(Number(row.worked_minutes))}</NumericText>
        <Text style={s.submittedNote}>{row.note}</Text>
      </View>
      <Text style={s.fieldLabel}>돌려보낼 때는 이유를 적어 주세요</Text>
      <UnderlineInput label="확인 메모" value={props.reviewNote} onChangeText={props.onReviewNote} maxLength={1000}
        placeholder="예: 퇴근 시간 다시 확인해 주세요" editable={!locked} />
      <Text style={s.hint}>맞으면 메모 없이 '맞아요, 확인'을 눌러요</Text>
      <Pressable accessibilityRole="button" onPress={() => props.onView('edit')} disabled={locked} style={s.quiet}>
        <Text style={s.quietText}>시간 직접 고치기</Text>
      </Pressable>
    </View> : <View style={s.block}>
      {!row && (props.days.length
        ? <><Text style={s.fieldLabel}>근무한 날</Text><DayWheel days={props.days} value={props.date} onChange={props.onDate} disabled={locked} /></>
        : <Text style={s.empty}>이 달에는 더 넣을 날이 없어요</Text>)}
      {(row || props.days.length > 0) && <>
        <Text style={[s.fieldLabel, !row && s.gap]}>쉬는 시간을 뺀 근무 시간</Text>
        <MinutesWheel value={props.minutes} onChange={props.onMinutes} disabled={locked} />
        <Text style={s.caption} accessibilityLiveRegion="polite">{minutesText(props.minutes)}</Text>
        <Text style={[s.fieldLabel, s.gap]}>메모</Text>
        <UnderlineInput label="일별 근무 입력 근거" value={props.note} onChangeText={props.onNote} maxLength={1000}
          placeholder={row ? '예: 퇴근 기록 보고 고침' : '예: 휴게 1시간 빼고 넣음'} editable={!locked} />
      </>}
    </View>}
    {row && <Pressable accessibilityRole="button" onPress={props.onHistory} disabled={busy} style={s.quiet}>
      <Text style={s.quietText}>바꾼 기록 보기</Text>
    </Pressable>}
    {props.history && <View style={s.history} testID="daily-work-history">
      {props.history.length ? props.history.map(item => <Text key={item.id} style={s.historyText}>
        {formatKoreanDate(item.changed_at.slice(0, 10), { weekday: false }).replace(/^\d{4}년 /, '')} · {minutesText(Number(item.new_record.worked_minutes))} · 세전 {won(Number(item.new_record.gross))} · {STATUS_TEXT[item.new_record.status]}
      </Text>) : <Text style={s.historyText}>바꾼 기록이 없어요</Text>}
    </View>}
  </WorkSheet>;
}

const s = StyleSheet.create({
  sub: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, marginBottom: 12 },
  subNum: { fontFamily: Fonts.geistMedium, color: Colors.gray600 },
  block: { paddingBottom: 4 },
  submitted: { backgroundColor: Colors.chipBg, borderRadius: Radius.xl, padding: 16, gap: 4, marginBottom: 20 },
  submittedLabel: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.gray500 },
  submittedValue: { fontFamily: Fonts.geistSemiBold, fontSize: Type.xl, color: Colors.black },
  submittedNote: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray700 },
  fieldLabel: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray600, marginBottom: 8 },
  gap: { marginTop: 20 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, marginTop: 8 },
  caption: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.action, textAlign: 'center', marginTop: 10 },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, textAlign: 'center', paddingVertical: 24 },
  quiet: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  quietText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray500 },
  history: { backgroundColor: Colors.chipBg, borderRadius: Radius.xl, padding: 14, gap: 6, marginBottom: 8 },
  historyText: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 19, color: Colors.gray700 },
  footer: { paddingTop: 12, gap: 8 },
  message: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, lineHeight: 19, color: Colors.danger, textAlign: 'center' },
  buttons: { flexDirection: 'row', gap: 8 },
  button: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: Colors.gray100 },
  secondaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray700 },
  primary: { backgroundColor: Colors.action },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.4 },
});
