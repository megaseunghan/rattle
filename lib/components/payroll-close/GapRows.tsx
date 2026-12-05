/* design-system: S22 급여 마감 1단계 줄(시안 O1 · O1b · O2). 이름·칩 → 날짜 한 줄 → 두 버튼(누르면 바로 저장) 또는 답 칩 + '바꾸기'.
 * 퇴근 기록 없는 날은 [퇴근 시각 넣기], 쉰 날은 '일한 날이라면 기록 넣기'로 관리자 출퇴근 기록 시트를 연다. */
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import type { Employee } from '../../../types';
import type { OpenPunchGapRow, RestDayGapRow, StoreClosedGapRow } from '../../payroll/close';
import { formatMonthDayWeekday } from '../../utils/payday';
import { kstTime } from '../../work/dates';
import { answerLabel, dayLine, type AnsweredPerson, type ReapplyRow, storeClosedSummary } from './closeGapModel';
import { ActionText, Chip } from './parts';

export function employmentLabel(type: string): string {
  return type === 'part_time' ? '파트타이머' : '정규직';
}

/** 줄 아래 결과 문구(실패·새로고침 필요). */
export interface RowNotice { text: string; tone: 'error' | 'info'; action?: { label: string; onPress: () => void } }

export const OWNER_ANSWERS = '본인 쉰 날은 사장님이 확인해요';
export const OWNER_RECORDS = '본인 출퇴근 기록은 사장님이 넣어요';
export const OWNER_SLIP = '본인 명세는 사장님이 확인해요';
export const TYPE_CHANGED = '고용 형태가 바뀐 직원이에요. 인건비에서 이 달 명세를 확인해 주세요.';

function NameLine({ employee, chips = [] }: { employee: Employee; chips?: ReactNode[] }) {
  return (
    <View style={s.name}>
      <Text style={s.nameText} numberOfLines={1}>{employee.name}</Text>
      <Chip label={employmentLabel(employee.employment_type)} />
      {chips}
    </View>
  );
}

export function Notice({ notice }: { notice: RowNotice | null | undefined }) {
  if (!notice) return null;
  return (
    <View style={s.notice} accessibilityLiveRegion="polite">
      <Text style={[s.noticeText, notice.tone === 'error' && s.noticeError]}>{notice.text}</Text>
      {notice.action && <ActionText label={notice.action.label} small onPress={notice.action.onPress} />}
    </View>
  );
}

interface Pick2Props {
  labels: [string, string];
  prefix: string;
  busy: 0 | 1 | null;
  disabled: boolean;
  onPress: (index: 0 | 1) => void;
}

/** 나란한 두 버튼(시안 O1 '승인한 결근 | 무단결근', O1b '매장이 쉰 날 | 각자 고르기'). */
export function PickButtons({ labels, prefix, busy, disabled, onPress }: Pick2Props) {
  return (
    <View style={s.pick}>
      {labels.map((label, index) => (
        <Pressable key={label} accessibilityRole="button" accessibilityLabel={`${prefix} ${label}`}
          accessibilityState={{ disabled, busy: busy === index }} disabled={disabled} onPress={() => onPress(index as 0 | 1)}
          style={({ pressed }) => [s.pickBtn, pressed && s.pressed, disabled && busy !== index && s.dim]}>
          {busy === index ? <ActivityIndicator color={Colors.gray600} /> : <Text style={s.pickText}>{label}</Text>}
        </Pressable>
      ))}
    </View>
  );
}

interface OpenPunchRowProps { gap: OpenPunchGapRow; divider: boolean; canRecord: boolean; disabled: boolean; onRecord: () => void }

/** 퇴근 기록이 없는 날(시안 O1): 오른쪽 [퇴근 시각 넣기]. 점장 본인 줄은 버튼 없이 안내만. */
export function OpenPunchRow({ gap, divider, canRecord, disabled, onRecord }: OpenPunchRowProps) {
  return (
    <View style={[s.row, divider && s.border]}>
      <View style={s.answered}>
        <View style={s.left}>
          <NameLine employee={gap.employee} />
          <Text style={s.sub}>{formatMonthDayWeekday(gap.work_date)} {kstTime(gap.clock_in_at)} 출근 · 퇴근 기록 없음</Text>
          {!canRecord && <Text style={s.hint}>{OWNER_RECORDS}</Text>}
        </View>
        {canRecord && <ActionText label="퇴근 시각 넣기" disabled={disabled} onPress={onRecord}
          accessibilityLabel={`${gap.employee.name} ${formatMonthDayWeekday(gap.work_date)} 퇴근 시각 넣기`} />}
      </View>
    </View>
  );
}

/** '일한 날이라면 기록 넣기'(시안 O1의 밑줄 글자). 누르는 곳은 44pt. */
function RecordLink({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} hitSlop={4}
      style={({ pressed }) => [s.recordLink, pressed && s.pressed, disabled && s.dim]}>
      <Text style={s.recordText}>일한 날이라면 <Text style={s.recordStrong}>기록 넣기</Text></Text>
    </Pressable>
  );
}

interface RestGapRowProps {
  gap: RestDayGapRow;
  divider: boolean;
  canAnswer: boolean;
  busy: 0 | 1 | null;
  disabled: boolean;
  notice?: RowNotice | null;
  onAnswer: (index: 0 | 1) => void;
  onRecord: () => void;
}

export function RestGapRow({ gap, divider, canAnswer, busy, disabled, notice, onAnswer, onRecord }: RestGapRowProps) {
  return (
    <View style={[s.row, divider && s.border]}>
      <NameLine employee={gap.employee} />
      <Text style={s.sub}>{dayLine(gap.work_date, gap.start_time, gap.end_time)}</Text>
      {canAnswer ? <>
        <PickButtons labels={['승인한 결근', '무단결근']} prefix={`${gap.employee.name} ${formatMonthDayWeekday(gap.work_date)}`}
          busy={busy} disabled={disabled} onPress={onAnswer} />
        <RecordLink label={`${gap.employee.name} ${formatMonthDayWeekday(gap.work_date)} 기록 넣기`} disabled={disabled} onPress={onRecord} />
      </> : <Text style={s.hint}>{OWNER_ANSWERS}</Text>}
      <Notice notice={notice} />
    </View>
  );
}

const REAPPLY_COPY: Record<ReapplyRow['kind'], { sub: string; action: string }> = {
  daily: { sub: '근무가 바뀌었어요', action: '급여에 다시 넣기' },
  regular: { sub: '쉰 날이나 마지막 근무일이 바뀌었어요', action: '명세 다시 만들기' },
};

interface NeedsReapplyRowProps {
  row: ReapplyRow; divider: boolean; canFix: boolean; busy: boolean; disabled: boolean; notice?: RowNotice | null; onFix: () => void;
  /** 버튼 대신 보일 안내(점장 본인 줄·고용 형태가 바뀐 직원) */
  hint?: string;
}

/** 명세를 넣은 뒤 근무·쉰 날 답·마지막 근무일이 바뀐 사람. 파트타이머는 급여에 다시 넣기, 정규직은 명세 다시 만들기. */
export function NeedsReapplyRow({ row, divider, canFix, busy, disabled, notice, onFix, hint = OWNER_SLIP }: NeedsReapplyRowProps) {
  const copy = REAPPLY_COPY[row.kind];
  return (
    <View style={[s.row, divider && s.border]}>
      <View style={s.answered}>
        <View style={s.left}>
          <NameLine employee={row.employee} />
          <Text style={s.sub}>{copy.sub}</Text>
          {!canFix && <Text style={s.hint}>{hint}</Text>}
        </View>
        {canFix && <ActionText label={busy ? '넣는 중' : copy.action} disabled={disabled} onPress={onFix}
          accessibilityLabel={`${row.employee.name} ${copy.action}`} />}
      </View>
      <Notice notice={notice} />
    </View>
  );
}

interface StoreClosedRowProps {
  gap: StoreClosedGapRow;
  divider: boolean;
  canAnswer: boolean;
  busy: boolean;
  disabled: boolean;
  notice?: RowNotice | null;
  onClosed: () => void;
  onSplit: () => void;
}

export function StoreClosedRow({ gap, divider, canAnswer, busy, disabled, notice, onClosed, onSplit }: StoreClosedRowProps) {
  const date = formatMonthDayWeekday(gap.work_date);
  const n = gap.employees.length;
  return (
    <View style={[s.row, divider && s.border]}>
      <View style={s.name}><Text style={s.nameText}>{date}</Text><Chip label={`매장 전체 ${n}명`} /></View>
      <Text style={s.sub}>근무표에 있던 {n}명 모두 기록이 없어요</Text>
      {canAnswer
        ? <PickButtons labels={['매장이 쉰 날', '각자 고르기']} prefix={date} busy={busy ? 0 : null} disabled={disabled}
          onPress={index => (index === 0 ? onClosed() : onSplit())} />
        : <Text style={s.hint}>사장님이 확인해요</Text>}
      <Notice notice={notice} />
    </View>
  );
}

interface AnsweredRowProps {
  answer: AnsweredPerson;
  divider: boolean;
  canChange: boolean;
  disabled: boolean;
  notice?: RowNotice | null;
  onChange: () => void;
}

export function AnsweredRow({ answer, divider, canChange, disabled, notice, onChange }: AnsweredRowProps) {
  const date = formatMonthDayWeekday(answer.work_date);
  const deducted = answer.deduct_pay ? (answer.deduct_amount != null ? ` · 하루치 ${answer.deduct_amount.toLocaleString('ko-KR')}원 뺌` : ' · 하루치 뺌') : '';
  return (
    <View style={[s.row, divider && s.border]}>
      <View style={s.answered}>
        <View style={s.left}>
          <NameLine employee={answer.employee} chips={[<Chip key="a" label={answerLabel(answer)} tone="edit" />]} />
          <Text style={s.sub}>{dayLine(answer.work_date, answer.start_time, answer.end_time)}{deducted}</Text>
          {!canChange && <Text style={s.hint}>{OWNER_ANSWERS}</Text>}
        </View>
        {canChange && <ActionText label="바꾸기" gray disabled={disabled} onPress={onChange} accessibilityLabel={`${answer.employee.name} ${date} 답 바꾸기`} />}
      </View>
      <Notice notice={notice} />
    </View>
  );
}

export function AnsweredClosedRow({ date, answers, divider, disabled, notice, onChange }: {
  date: string; answers: readonly AnsweredPerson[]; divider: boolean; disabled: boolean; notice?: RowNotice | null; onChange: () => void;
}) {
  const label = formatMonthDayWeekday(date);
  return (
    <View style={[s.row, divider && s.border]}>
      <View style={s.answered}>
        <View style={s.left}>
          <View style={s.name}><Text style={s.nameText}>{label}</Text><Chip label="매장이 쉰 날" tone="edit" /></View>
          <Text style={s.sub}>{storeClosedSummary(answers.map(a => a.employee))}</Text>
        </View>
        <ActionText label="바꾸기" gray disabled={disabled} onPress={onChange} accessibilityLabel={`${label} 매장이 쉰 날 바꾸기`} />
      </View>
      <Notice notice={notice} />
    </View>
  );
}

const s = StyleSheet.create({
  row: { paddingHorizontal: 20, paddingVertical: 12, minHeight: 64 },
  border: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  answered: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  left: { flex: 1, minWidth: 0 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  nameText: { fontSize: 16, fontWeight: '600', color: Colors.black, flexShrink: 1 },
  sub: { fontSize: 14, lineHeight: 20, color: Colors.gray500, marginTop: 3 },
  hint: { fontSize: 14, lineHeight: 20, color: Colors.gray500, marginTop: 8 },
  pick: { flexDirection: 'row', gap: 8, marginTop: 12 },
  pickBtn: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  pickText: { fontSize: 15, fontWeight: '600', color: Colors.gray700, textAlign: 'center' },
  pressed: { opacity: 0.7 },
  dim: { opacity: 0.5 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  noticeText: { flex: 1, fontSize: 14, lineHeight: 20, color: Colors.gray600 },
  noticeError: { color: Colors.negative },
  recordLink: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', marginTop: 4 },
  recordText: { fontSize: 14, lineHeight: 20, color: Colors.gray500 },
  recordStrong: { fontWeight: '600', color: Colors.gray700, textDecorationLine: 'underline' },
});
