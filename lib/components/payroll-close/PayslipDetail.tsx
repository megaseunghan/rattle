/* design-system: S22 급여 마감 v4 · 2단계 펼친 명세. 공제 금액을 누르면 시트에서 고친다(고친 줄 '고침'). 맨 아래 '살펴봤어요로 표시하기'.
 * 시안 O3: 유급 결근·주휴수당 줄은 금액이 있을 때만 보인다(주휴 줄·주별 내역은 weeklyRest로 받는다). */
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { deductionMode } from '../../payroll/incomeType';
import { DEDUCTION_LABELS, deductionsOf, editedKeys, visibleDeductionKeys, type CloseRow, type DeductionKey } from '../../payroll/close';
import type { ExpectedState } from '../../hooks/useExpectedDeductions';
import { maskedAccount } from '../../services/accountNumbers';
import { won } from '../daily-labor/format';
import { ActionText, Chip, GrayNote } from './parts';

export function workLabel(minutes: number | null | undefined, wage: number | null | undefined): string {
  const m = Number(minutes ?? 0);
  const time = `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`;
  return wage == null ? time : `${time} · 시급 ${won(Number(wage))}`;
}

interface PayslipDetailProps {
  row: CloseRow;
  seen: boolean;
  expected: ExpectedState | undefined;
  /** 사장이거나 본인 명세가 아닌 점장. false면 공제를 읽기만 한다. */
  canEdit: boolean;
  revealing: boolean;
  onEditDeduction: (key: DeductionKey) => void;
  onResetAll: () => void;
  onRetryExpected: () => void;
  onSetHours?: () => void;
  /** 없으면 '계좌 보기'를 보이지 않는다(사장·본인만, 질문함 #49). */
  onRevealAccount?: () => void;
  onToggleSeen: () => void;
  /** 주휴수당 줄(시안 O3). 보여 줄 것이 없으면 생략 */
  weeklyRest?: ReactNode;
}

export function PayslipDetail(props: PayslipDetailProps) {
  const { row: { employee, payroll }, seen, expected, canEdit } = props;
  const isPart = employee.employment_type === 'part_time' || payroll.applied_hourly_wage != null;
  const mode = deductionMode(employee);
  const saved = deductionsOf(payroll);
  const expectedValues = expected?.status === 'ready' ? expected.deductions : null;
  const keys = visibleDeductionKeys(mode, saved, expectedValues);
  const edited = new Set(editedKeys(saved, expectedValues));
  const unknown = mode === 'needs_hours' && keys.length === 0;
  const account = maskedAccount(employee.account_last4);
  const paidAbsence = Number(payroll.paid_absence_pay ?? 0);
  const weeklyRestPay = Number(payroll.weekly_rest_pay ?? 0);
  const workGross = Number(payroll.gross) - paidAbsence - weeklyRestPay;

  return (
    <View style={[s.body, seen && s.bodySeen]}>
      {isPart
        ? <>
          <Line label={`근무 ${workLabel(payroll.worked_minutes, payroll.applied_hourly_wage)}`} value={won(workGross)} />
          {paidAbsence > 0 && <Line label="유급 결근" value={won(paidAbsence)} />}
          {props.weeklyRest ?? (weeklyRestPay > 0 && <Line label="주휴수당" value={won(weeklyRestPay)} />)}
          {paidAbsence + weeklyRestPay > 0 && <Line label="세전" value={won(Number(payroll.gross))} />}
        </>
        : <>
          {employee.is_probation && <Line label="기본급" value={won(Number(employee.base_salary))} />}
          <Line label={employee.is_probation ? '세전 (수습)' : '세전'} value={won(Number(payroll.gross))} />
        </>}
      <Text style={s.lab}>예상 공제</Text>
      {unknown ? (
        <View style={s.line}><Text style={s.unknownKey}>주 근무시간이 없어 공제를 계산하지 않았어요</Text><Text style={s.unknownValue}>확인 필요</Text></View>
      ) : (
        <>
          {canEdit && <Text style={s.hint}>금액을 누르면 실제 공제액으로 고칠 수 있어요</Text>}
          {keys.map(key => (
            <Pressable key={key} disabled={!canEdit} onPress={() => props.onEditDeduction(key)} accessibilityRole={canEdit ? 'button' : 'text'}
              accessibilityLabel={`${DEDUCTION_LABELS[key]} ${won(saved[key])}${edited.has(key) ? ', 고침' : ''}${canEdit ? ', 고치기' : ''}`}
              style={({ pressed }) => [s.ded, pressed && s.dedPressed]}>
              <Text style={s.dedKey}>{DEDUCTION_LABELS[key]}</Text>
              {edited.has(key) && <Chip label="고침" tone="edit" />}
              <NumericText style={[s.dedValue, edited.has(key) && s.dedValueEdited]}>{won(saved[key])}</NumericText>
              {canEdit && <AppIcon name="pencil-outline" size={16} color={Colors.gray400} />}
            </Pressable>
          ))}
          {expected?.status === 'failed' && <View style={s.retry}><Text style={s.retryText}>예상값을 불러오지 못했어요</Text><ActionText label="다시 계산" small onPress={props.onRetryExpected} /></View>}
          {canEdit && edited.size > 0 && (
            <Pressable accessibilityRole="button" onPress={props.onResetAll} style={({ pressed }) => [s.resetAll, pressed && s.dedPressed]}>
              <Text style={s.resetAllText}>고친 공제를 모두 예상값으로 되돌리기</Text>
            </Pressable>
          )}
        </>
      )}
      <View style={[s.line, s.result]}><Text style={s.resultKey}>예상 실수령</Text><NumericText style={s.resultValue}>{won(Number(payroll.net_pay))}</NumericText></View>
      {account && (
        <View style={s.acct}>
          <Text style={s.acctText}>{employee.bank_name ?? '계좌'} {account}</Text>
          {props.onRevealAccount && <ActionText label={props.revealing ? '불러오는 중' : '계좌 보기'} small disabled={props.revealing} onPress={props.onRevealAccount}
            accessibilityLabel={`${employee.name} 님 계좌번호 보기`} />}
        </View>
      )}
      {unknown && <GrayNote text="주 근무시간을 정하면 공제를 계산해요" action={props.onSetHours ? '정하기' : undefined} onAction={props.onSetHours} style={s.whiteNote} />}
      <Pressable accessibilityRole="button" accessibilityLabel={seen ? `${employee.name} 살펴봤어요 표시 취소하기` : `${employee.name} 살펴봤어요로 표시하기`}
        onPress={props.onToggleSeen} style={({ pressed }) => [s.mark, !seen && s.markTodo, pressed && s.dedPressed]}>
        <Text style={[s.markText, seen && s.markDone]}>{seen ? '살펴봤어요 · 취소하기' : '살펴봤어요로 표시하기'}</Text>
      </Pressable>
    </View>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return <View style={s.line}><Text style={s.key}>{label}</Text><NumericText style={s.value}>{value}</NumericText></View>;
}

const s = StyleSheet.create({
  body: { backgroundColor: Colors.white, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 14 },
  bodySeen: { backgroundColor: Colors.bg },
  line: { flexDirection: 'row', alignItems: 'center', minHeight: 36, gap: 8 },
  key: { flex: 1, fontSize: 15, color: Colors.gray600 },
  value: { fontSize: 15, fontWeight: '600', color: Colors.black },
  lab: { fontSize: 13, color: Colors.gray500, marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.hairline },
  hint: { fontSize: 13, color: Colors.gray500, marginVertical: 2 },
  ded: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, borderRadius: 8, marginHorizontal: -6, paddingHorizontal: 6 },
  dedPressed: { opacity: 0.6 },
  dedKey: { flex: 1, fontSize: 14, color: Colors.gray500, paddingLeft: 2 },
  dedValue: { fontSize: 14, fontWeight: '500', color: Colors.gray700 },
  dedValueEdited: { fontWeight: '600', color: Colors.black },
  unknownKey: { flex: 1, fontSize: 14, color: Colors.gray500 },
  unknownValue: { fontSize: 14, fontWeight: '500', color: Colors.gray500 },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  retryText: { flex: 1, fontSize: 13, color: Colors.gray500 },
  resetAll: { minHeight: 44, justifyContent: 'center' },
  resetAllText: { fontSize: 14, color: Colors.gray600 },
  result: { borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 6, paddingTop: 4 },
  resultKey: { flex: 1, fontSize: 15, fontWeight: '600', color: Colors.black },
  resultValue: { fontSize: 15, fontWeight: '600', color: Colors.black },
  acct: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  acctText: { flex: 1, fontSize: 14, color: Colors.gray600 },
  whiteNote: { backgroundColor: Colors.white, marginTop: 4 },
  mark: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.white, marginTop: 8 },
  markTodo: { backgroundColor: Colors.bg },
  markText: { fontSize: 15, fontWeight: '600', color: Colors.action },
  markDone: { color: Colors.gray500, fontWeight: '500' },
});
