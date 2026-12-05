/**
 * M05 하루 근무 시트.
 * - 직원이 보낸 날(시안 WP-v1 B안): 보낸 시간·메모 → '돌려보내기' / '맞아요, 확인'.
 * - 그 밖의 날(확정 시안 O8): 근무표 → 출근·퇴근(근무표와 차이) → 휴게(휴게 기준이 적용된 날만) → 근무시간 → 급여 · 세전 예상
 *   → 안내 → [닫기][퇴근 시각 넣기 | 근무 기록 넣기]. 관리자가 분을 직접 고치는 길은 없다(찍힌 시간 그대로 계산).
 *   기록 넣기는 관리자 출퇴근 기록 시트(ManualAttendanceSheet)로 이어진다. 출근·퇴근이 다 있는 날은 버튼이 없다.
 * 저장·확인 동작과 검사는 DailyWorkPanel이 맡는다.
 */
import type { ReactNode } from 'react';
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
import { breakLineOf, type DayDetail } from './dayDetail';

const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
export const minutesText = (minutes: number) => minutes === 0 ? '휴무' : durationText(minutes);
const STATUS_TEXT = { pending: '직원이 보냄', approved: '확인함', rejected: '돌려보냄' } as const;
const EARLY_NOTE = '일찍 나와 일한 시간은 근무시간이에요. 찍힌 시간 그대로 계산해요.';
const shortDate = (iso: string) => formatKoreanDate(iso).replace(/^\d{4}년 /, '');

/** 출퇴근·근무표 줄 상태. loading·failed면 줄 대신 안내를 보인다. */
export interface DayDetailState {
  detail: DayDetail | null;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}

export interface DailyWorkSheetProps {
  visible: boolean;
  row: DailyWorkRecord | null;
  employeeName: string;
  isAdmin: boolean;
  busy: boolean;
  readOnly: boolean;
  message: string | null;
  history: DailyWorkHistory[] | null;
  reviewNote: string;
  attendance: DayDetailState;
  onReviewNote: (text: string) => void;
  onReview: (status: 'approved' | 'rejected') => void;
  /** true = 휴게 못 줬어요(빼지 않음), false = 휴게 다시 빼기 */
  onWaive: (waived: boolean) => void;
  /** 출퇴근 기록 넣기 버튼. 없으면 보이지 않는다(기록이 다 있는 날·조회 전·권한 없음). */
  fixAttendance?: { label: string; onPress: () => void };
  /** 시트가 완전히 닫힌 뒤 한 번(다음 시트를 이때 연다). */
  onDismiss?: () => void;
  onHistory: () => void;
  onClose: () => void;
}

interface ButtonSpec { label: string; onPress: () => void; disabled?: boolean; tone?: 'primary' | 'secondary' }

function SheetButton({ label, onPress, disabled, tone = 'secondary' }: ButtonSpec) {
  const primary = tone === 'primary';
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [s.button, primary ? s.primary : s.secondary, pressed && s.pressed, disabled && s.disabled]}>
    <Text style={primary ? s.primaryText : s.secondaryText}>{label}</Text>
  </Pressable>;
}

export function DailyWorkSheet(props: DailyWorkSheetProps) {
  const { row, isAdmin, busy, readOnly } = props;
  const locked = busy || readOnly;
  const reviewing = !!row && isAdmin && row.status === 'pending';
  const footer = <View style={s.footer}>
    {!!props.message && <Text accessibilityRole="alert" style={s.message}>{props.message}</Text>}
    <View style={s.buttons}>
      {reviewing ? <>
        <SheetButton label="돌려보내기" onPress={() => props.onReview('rejected')} disabled={locked || !props.reviewNote.trim()} />
        <SheetButton label="맞아요, 확인" tone="primary" onPress={() => props.onReview('approved')} disabled={locked} />
      </> : <>
        <SheetButton label="닫기" onPress={props.onClose} disabled={busy} />
        {props.fixAttendance && <SheetButton label={props.fixAttendance.label} onPress={props.fixAttendance.onPress} disabled={locked} />}
      </>}
    </View>
  </View>;
  return <WorkSheet visible={props.visible} title={row ? `${props.employeeName} 님 ${shortDate(row.work_date)}` : ''} onClose={props.onClose} onDismiss={props.onDismiss} footer={footer}>
    {row && (reviewing ? <ReviewBody {...props} row={row} locked={locked} /> : <DetailBody {...props} row={row} locked={locked} />)}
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

function ReviewBody({ row, reviewNote, onReviewNote, locked }: DailyWorkSheetProps & { row: DailyWorkRecord; locked: boolean }) {
  return <View style={s.block}>
    <Text style={s.sub}>{STATUS_TEXT[row.status]} · 그날 시급 <NumericText style={s.subNum}>{won(Number(row.applied_hourly_wage))}</NumericText></Text>
    <View style={s.submitted}>
      <Text style={s.submittedLabel}>직원이 적은 시간</Text>
      <NumericText style={s.submittedValue}>{minutesText(Number(row.worked_minutes))}</NumericText>
      <Text style={s.submittedNote}>{row.note}</Text>
    </View>
    <Text style={s.fieldLabel}>돌려보낼 때는 이유를 적어 주세요</Text>
    <UnderlineInput label="확인 메모" value={reviewNote} onChangeText={onReviewNote} maxLength={1000}
      placeholder="예: 퇴근 시간 다시 확인해 주세요" editable={!locked} />
    <Text style={s.hint}>맞으면 메모 없이 '맞아요, 확인'을 눌러요</Text>
  </View>;
}

function Line({ label, value, caption, numeric, children }: { label: string; value: string; caption?: string | null; numeric?: boolean; children?: ReactNode }) {
  return <View style={s.line} accessible={!children} accessibilityLabel={`${label} ${value}${caption ? `, ${caption}` : ''}`}>
    <Text style={s.lineLabel}>{label}</Text>
    <View style={s.lineRight}>
      {numeric ? <NumericText style={s.lineValue}>{value}</NumericText> : <Text style={s.lineValue}>{value}</Text>}
      {!!caption && <Text style={s.lineCaption}>{caption}</Text>}
      {children}
    </View>
  </View>;
}

function AttendanceLines({ attendance }: { attendance: DayDetailState }) {
  if (attendance.loading) return <Line label="출퇴근" value="불러오는 중" />;
  if (attendance.failed) return <View style={s.line}>
    <Text style={s.lineLabel}>출퇴근 기록을 불러오지 못했어요</Text>
    <Pressable accessibilityRole="button" onPress={attendance.onRetry} style={s.link}><Text style={s.linkText}>다시 불러오기</Text></Pressable>
  </View>;
  const detail = attendance.detail;
  if (!detail) return null;
  return <>
    {detail.planned && <Line label="근무표" value={detail.planned} numeric />}
    {detail.clockIn && <Line label="출근" value={detail.clockIn.time} caption={detail.clockIn.diff} numeric />}
    {detail.clockOut && <Line label="퇴근" value={detail.clockOut.time} caption={detail.clockOut.diff} numeric />}
  </>;
}

function DetailBody({ row, attendance, onWaive, locked }: DailyWorkSheetProps & { row: DailyWorkRecord; locked: boolean }) {
  const pause = breakLineOf(row);
  return <View style={s.block}>
    <AttendanceLines attendance={attendance} />
    {pause && <Line label="휴게" value={pause.kind === 'deducted' ? `${durationText(pause.minutes)}을 빼고 계산했어요` : pause.kind === 'waived' ? '휴게 못 줬어요' : '빼지 않았어요'}>
      {pause.kind !== 'none' && <Pressable accessibilityRole="button" disabled={locked} onPress={() => onWaive(pause.kind === 'deducted')}
        style={({ pressed }) => [s.link, pressed && s.pressed, locked && s.disabled]}>
        <Text style={s.linkText}>{pause.kind === 'deducted' ? '휴게 못 줬어요' : '휴게 다시 빼기'}</Text>
      </Pressable>}
    </Line>}
    <Line label="근무시간" value={minutesText(Number(row.worked_minutes))} numeric />
    <Line label="급여 · 세전 예상" value={won(Number(row.gross))} numeric />
    <Text style={s.note}>{EARLY_NOTE}</Text>
  </View>;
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
  hint: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, marginTop: 8 },
  line: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, minHeight: 48, paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.hairline },
  lineLabel: { flexShrink: 1, fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray600 },
  lineRight: { alignItems: 'flex-end', gap: 2, flexShrink: 1 },
  lineValue: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black, textAlign: 'right' },
  lineCaption: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'right' },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.action },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray500, marginTop: 14 },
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
