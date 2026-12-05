/* design-system: S22 급여 마감 v4 · 2단계 명세 살펴보기. 사람 줄을 누르면 그 자리에서 펼친다. 맨 아래 일용근로자 묶음 줄. */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { deductionMode } from '../../payroll/incomeType';
import { deductionsOf, totalDeductions, type CloseRow } from '../../payroll/close';
import { won } from '../daily-labor/format';
import { employmentLabel } from './GapStep';
import { Chip, Divider, InfoLine, StepButton, StepCard, type StepLook } from './parts';
import { workLabel } from './PayslipDetail';

export const ESTIMATE_NOTE = '앱이 계산한 예상 금액이에요. 지급 전에 꼭 다시 확인해 주세요.';

interface ReviewStepProps {
  rows: CloseRow[];
  look: StepLook;
  seen: ReadonlySet<string>;
  expandedId: string | null;
  onToggle: (payrollId: string) => void;
  renderDetail: (row: CloseRow) => ReactNode;
  daily: { people: number; days: number; gross: number } | null;
  dailyFailed: boolean;
  onOpenDaily: () => void;
  onNext: () => void;
  onAgain?: () => void;
  /** 명세 목록 위(주휴수당 '모두 더하기' 안내) */
  banner?: ReactNode;
  /** 사람 줄 둘째 줄에 붙일 말('주휴수당 확인 전', '무단결근 1일 · 83,871원 뺌') */
  noteOf?: (row: CloseRow) => string | null;
}

function subOf({ employee, payroll }: CloseRow, seen: boolean, open: boolean, note: string | null): string {
  if (seen && !open) return '살펴봤어요';
  if (deductionMode(employee) === 'needs_hours' && totalDeductions(deductionsOf(payroll)) === 0) {
    return '공제 확인 필요 · 주 근무시간 없음';
  }
  if (note) return employee.employment_type === 'part_time' ? `${workLabel(payroll.worked_minutes, null)} · ${note}` : note;
  if (employee.employment_type === 'part_time' || payroll.applied_hourly_wage != null) return workLabel(payroll.worked_minutes, payroll.applied_hourly_wage);
  return `세전 ${won(Number(payroll.gross))}`;
}

export function ReviewStep(props: ReviewStepProps) {
  const { rows, look, seen } = props;
  const seenCount = rows.filter(r => seen.has(r.payroll.id)).length;
  if (look !== 'open') {
    return <StepCard n={2} title="명세 살펴보기" sub={look === 'locked' ? '빠진 것을 채우면 열려요' : `${rows.length}명 명세`} look={look}
      right={props.onAgain ? { label: '다시 보기', onPress: props.onAgain } : undefined} />;
  }
  return (
    <StepCard n={2} title="명세 살펴보기" sub={`${rows.length}명 중 ${seenCount}명 살펴봄`} look="open">
      <Divider />
      <InfoLine text={ESTIMATE_NOTE} />
      {props.banner}
      {rows.map(row => {
        const open = props.expandedId === row.payroll.id;
        const isSeen = seen.has(row.payroll.id);
        const { employee, payroll } = row;
        return (
          <View key={payroll.id}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${employee.name} 명세 ${open ? '접기' : '펼치기'}`} accessibilityHint={`예상 실수령 ${won(Number(payroll.net_pay))}${payroll.is_settled ? ', 정산 완료' : ''}${isSeen ? ', 살펴봤어요' : ''}`}
              onPress={() => props.onToggle(payroll.id)} style={({ pressed }) => [s.row, isSeen && s.rowSeen, pressed && s.pressed]}>
              <View style={s.left}>
                <View style={s.name}>
                  <Text style={s.nameText} numberOfLines={1}>{employee.name}</Text>
                  <Chip label={employmentLabel(employee.employment_type)} />
                  {employee.is_probation && <Chip label="수습" />}
                  {deductionMode(employee) === 'freelancer' && <Chip label="3.3%" />}
                  {payroll.is_settled && <Chip label="정산 완료" tone="ok" />}
                </View>
                <Text style={s.sub} numberOfLines={1}>{subOf(row, isSeen, open, props.noteOf?.(row) ?? null)}</Text>
              </View>
              <NumericText style={s.net}>{won(Number(payroll.net_pay))}</NumericText>
              <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={Colors.gray400} />
            </Pressable>
            {open && props.renderDetail(row)}
          </View>
        );
      })}
      {(props.daily || props.dailyFailed) && (
        <Pressable accessibilityRole="button" onPress={props.onOpenDaily} style={({ pressed }) => [s.row, pressed && s.pressed]}
          accessibilityLabel={props.daily ? `일용근로자 ${props.daily.people}명, 근무 ${props.daily.days}일, 급여대장 열기` : '일용근로자 급여대장 열기'}>
          <View style={s.left}>
            <Text style={s.nameText}>{props.daily ? `일용근로자 ${props.daily.people}명` : '일용근로자'}</Text>
            <Text style={s.sub}>{props.daily ? `근무 ${props.daily.days}일 · 급여대장 열기` : '기록을 불러오지 못했어요 · 급여대장 열기'}</Text>
          </View>
          {props.daily && <NumericText style={s.net}>{won(props.daily.gross)}</NumericText>}
          <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
        </Pressable>
      )}
      <StepButton label="다음" onPress={props.onNext} />
    </StepCard>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingVertical: 12, minHeight: 64, borderTopWidth: 1, borderTopColor: Colors.hairline },
  rowSeen: { backgroundColor: Colors.bg },
  pressed: { opacity: 0.7 },
  left: { flex: 1, minWidth: 0 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  nameText: { fontSize: 16, fontWeight: '600', color: Colors.black, flexShrink: 1 },
  sub: { fontSize: 14, color: Colors.gray500, marginTop: 3 },
  net: { fontSize: 16, fontWeight: '600', color: Colors.black },
});
