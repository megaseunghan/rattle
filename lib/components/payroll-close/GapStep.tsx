/* design-system: S22 급여 마감 v4 · 1단계 빠진 것 채우기 + 시안 O1(퇴근 기록 없는 날·쉰 날) · O1b(매장이 쉰 날) · O2(답한 줄).
 * 빠진 사람·날을 이름으로 보이고 그 자리에서 채운다. 쉰 날은 누르면 바로 저장하고, 답한 줄은 칩 + '바꾸기'.
 * 퇴근 없는 날·일한 쉰 날은 그 자리에서 출퇴근 기록 시트를 연다(onRecord). */
import { StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import type { Employee } from '../../../types';
import { closeGapKey, type GapRow, type RestDayGapRow, type StoreClosedGapRow } from '../../payroll/close';
import { ErrorMessage } from '../ErrorMessage';
import { Skeleton } from '../skeleton';
import { hhmm, reapplyKey, restItemKey, type AnsweredPerson, type GapSections, type ReapplyRow, type RestItem } from './closeGapModel';
import { AnsweredClosedRow, AnsweredRow, employmentLabel, NeedsReapplyRow, OpenPunchRow, RestGapRow, StoreClosedRow, TYPE_CHANGED, type RowNotice } from './GapRows';
import { ActionText, Chip, GrayNote, StepCard } from './parts';
import type { RecordTarget } from './RecordFill';

export { employmentLabel };

export type GapLoadState = 'loading' | 'error' | 'ready';

export interface GapStepProps {
  state: GapLoadState;
  sections: GapSections;
  /** 직원 목록에 없어 줄로 만들지 못한 사람 수(다시 불러와야 한다) */
  unknownCount: number;
  /** 남은 건수(내가 채울 수 있는 줄만) */
  remaining: number;
  /** 점장 본인 줄 수(남은 건수에서 빠지고 '사장님이 확인해요'로만 보인다) */
  ownerOnly: number;
  /** 남은 것이 없어도 펼쳐 보는 중(답한 줄 '바꾸기') */
  reviewing: boolean;
  hasAnswered: boolean;
  /** 5인 이상으로 설정한 매장(매장이 쉰 날 휴업수당 안내) */
  fiveOrMore: boolean;
  /** 저장 중인 줄과 누른 버튼('key:0') */
  busy: string | null;
  notices: Readonly<Record<string, RowNotice>>;
  /** 명세 계산 중인 직원 */
  slipBusyId: string | null;
  canChange: (employee: Employee) => boolean;
  onFill: (gap: GapRow) => void;
  onAnswer: (gap: RestDayGapRow, index: 0 | 1) => void;
  onStoreClosed: (gap: StoreClosedGapRow) => void;
  onSplit: (date: string) => void;
  onChangeAnswer: (answer: AnsweredPerson) => void;
  onRetry: () => void;
  onToggleReview: () => void;
  /** 퇴근 시각 넣기·기록 넣기(관리자 출퇴근 기록 시트) */
  onRecord: (target: RecordTarget) => void;
  /** 근무가 바뀐 명세: 급여에 다시 넣기·명세 다시 만들기 */
  onReapply: (row: ReapplyRow) => void;
}

const TITLE = '빠진 것 채우기';

function subOf({ state, remaining }: Pick<GapStepProps, 'state' | 'remaining'>): string {
  if (state === 'loading') return '빠진 것을 확인하고 있어요';
  if (state === 'error') return '빠진 것을 확인하지 못했어요';
  return remaining > 0 ? `${remaining}건을 채우면 다음으로 넘어가요` : '모두 채웠어요';
}

function closedSub(ownerOnly: number): string {
  return ownerOnly > 0 ? `모두 채웠어요 · 본인 것 ${ownerOnly}건은 사장님이 확인해요` : '모두 채웠어요';
}

export function GapStep(props: GapStepProps) {
  const { state, sections, remaining, reviewing, hasAnswered, ownerOnly } = props;
  if (state === 'ready' && remaining === 0 && !reviewing) {
    return <StepCard n={1} title={TITLE} sub={closedSub(ownerOnly)} look="closed"
      right={hasAnswered || ownerOnly > 0 ? { label: '다시 보기', onPress: props.onToggleReview } : undefined} />;
  }
  const right = state === 'ready' && remaining === 0 ? { label: '접기', onPress: props.onToggleReview } : undefined;
  return (
    <StepCard n={1} title={TITLE} sub={subOf(props)} look="open" right={right}>
      {sections.slips.map((gap, index) => <SlipRow key={closeGapKey(gap)} gap={gap as GapRow} divider={index > 0} {...props} />)}
      {props.unknownCount > 0 && (
        <GrayNote style={s.inset} text="확인하지 못한 직원 기록이 있어요" action="다시 불러오기" onAction={props.onRetry} />
      )}
      {sections.reapply.length > 0 && <Section title="근무가 바뀐 명세" />}
      {sections.reapply.map((row, index) => <ReapplyItem key={row.key} row={row} divider={index > 0} {...props} />)}
      {sections.openPunches.length > 0 && <Section title="퇴근 기록이 없는 날" />}
      {sections.openPunches.map((gap, index) => (gap.kind === 'open_punch' ? <OpenPunchRow key={closeGapKey(gap)} gap={gap} divider={index > 0}
        canRecord={props.canChange(gap.employee)} disabled={props.busy !== null}
        onRecord={() => props.onRecord({ employee: gap.employee, workDate: gap.work_date, mode: 'clock_out', clockInAt: gap.clock_in_at })} /> : null))}
      {sections.rest.length > 0 && <Section title="쉰 날 · 근무표에 있는데 출퇴근 기록이 없어요" />}
      {sections.rest.map((item, index) => <RestItemRow key={item.key} item={item} divider={index > 0} {...props} />)}
      <ClosedNote sections={sections} fiveOrMore={props.fiveOrMore} />
      {state === 'loading' && <View style={s.skeleton}><Skeleton width={110} height={18} /><Skeleton width={180} height={14} radius={6} /></View>}
      {state === 'error' && <ErrorMessage message="빠진 것을 불러오지 못했어요. 다시 시도해 주세요." onRetry={props.onRetry} />}
    </StepCard>
  );
}

function Section({ title }: { title: string }) {
  return <Text style={s.section} accessibilityRole="header">{title}</Text>;
}

function SlipRow({ gap, divider, slipBusyId, canChange, onFill }: { gap: GapRow; divider: boolean } & GapStepProps) {
  const slip = gap.kind === 'regular_slip';
  const allowed = canChange(gap.employee);
  const label = slip ? '명세 작성하기' : '근무시간 입력하기';
  return (
    <View style={[s.row, divider && s.rowBorder]}>
      <View style={s.left}>
        <View style={s.name}><Text style={s.nameText} numberOfLines={1}>{gap.employee.name}</Text><Chip label={employmentLabel(gap.employee.employment_type)} /></View>
        <Text style={s.sub}>{allowed ? (slip ? '명세 작성 전이에요' : '근무시간 입력 전이에요') : '본인 급여는 사장님이 작성해요'}</Text>
      </View>
      {allowed && <ActionText label={slipBusyId === gap.employee.id ? '작성하는 중' : label} accessibilityLabel={`${gap.employee.name} ${label}`}
        disabled={slipBusyId !== null} onPress={() => onFill(gap)} />}
    </View>
  );
}

function ReapplyItem({ row, divider, ...props }: { row: ReapplyRow; divider: boolean } & GapStepProps) {
  const key = reapplyKey(row.employee.id);
  const allowed = props.canChange(row.employee);
  // 파트타이머 명세인데 지금 파트타이머가 아니면(고용 형태 변경) 다시 넣기·근무시간 모두 소용없다. 안내만 두고 막는 건수에는 넣는다.
  const typeChanged = row.kind === 'daily' && row.employee.employment_type !== 'part_time';
  return <NeedsReapplyRow row={row} divider={divider} canFix={allowed && !typeChanged} busy={props.busy === `${key}:0`}
    disabled={props.busy !== null} notice={props.notices[key]} onFix={() => props.onReapply(row)} hint={allowed ? TYPE_CHANGED : undefined} />;
}

function RestItemRow({ item, divider, ...props }: { item: RestItem; divider: boolean } & GapStepProps) {
  const disabled = props.busy !== null;
  const key = restItemKey(item);
  const notice = props.notices[key];
  if (item.type === 'answered_closed') {
    return <AnsweredClosedRow date={item.date} answers={item.answers} divider={divider} disabled={disabled} notice={notice} onChange={() => props.onSplit(item.date)} />;
  }
  if (item.type === 'answered') {
    return <AnsweredRow answer={item.answer} divider={divider} canChange={props.canChange(item.answer.employee)} disabled={disabled}
      notice={notice} onChange={() => props.onChangeAnswer(item.answer)} />;
  }
  const { gap } = item;
  if (gap.kind === 'store_closed_day') {
    return <StoreClosedRow gap={gap} divider={divider} canAnswer={gap.employees.some(props.canChange)} busy={props.busy === `${key}:0`}
      disabled={disabled} notice={notice} onClosed={() => props.onStoreClosed(gap)} onSplit={() => props.onSplit(gap.work_date)} />;
  }
  if (gap.kind !== 'rest_day') return null;
  const busyIndex = props.busy === `${key}:0` ? 0 : props.busy === `${key}:1` ? 1 : null;
  return <RestGapRow gap={gap} divider={divider} canAnswer={props.canChange(gap.employee)} busy={busyIndex} disabled={disabled}
    notice={notice} onAnswer={index => props.onAnswer(gap, index)}
    onRecord={() => props.onRecord({ employee: gap.employee, workDate: gap.work_date, mode: 'day', scheduleStart: hhmm(gap.start_time), scheduleEnd: hhmm(gap.end_time) })} />;
}

function ClosedNote({ sections, fiveOrMore }: { sections: GapSections; fiveOrMore: boolean }) {
  const hasClosed = sections.rest.some(item => item.type === 'answered_closed' || (item.type === 'gap' && item.gap.kind === 'store_closed_day'));
  if (!hasClosed) return null;
  const text = `잘 모르겠으면 그대로 두세요. 월급에서 빼지 않아요.${fiveOrMore ? '\n휴업수당 대상일 수 있어요. 노무사와 확인해 주세요.' : ''}`;
  return <GrayNote style={s.note} text={text} />;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingVertical: 12, minHeight: 64 },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  left: { flex: 1, minWidth: 0 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  nameText: { fontSize: 16, fontWeight: '600', color: Colors.black, flexShrink: 1 },
  sub: { fontSize: 14, color: Colors.gray500, marginTop: 3 },
  section: { fontSize: 14, color: Colors.gray500, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 2, marginTop: 6,
    borderTopWidth: 1, borderTopColor: Colors.hairline, marginHorizontal: 0 },
  inset: { marginHorizontal: 20, marginVertical: 8 },
  note: { marginHorizontal: 20, marginTop: 4, marginBottom: 12 },
  skeleton: { gap: 6, paddingHorizontal: 20, paddingVertical: 14 },
});
