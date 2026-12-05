/* design-system: DESIGN.md 인건비(S05) — 한 사람의 월 급여 명세(공제 직접 입력·저장). 예전 직원 카드 펼침 내용을 옮겼다.
 * 저장된 실수령액과 편집 중 예상액을 따로 보이고, 서버 값이 바뀌었거나 공제가 세전보다 크면 저장을 막는다. */
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import type { Employee, Payroll } from '../../../types';
import { usePayrollDeductionDraft } from '../../hooks/usePayrollDeductionDraft';
import { deductionMode, monthWeeklyRest } from '../../payroll';
import { payrollStatus } from '../../payroll/adminLabor';
import type { PayrollDeductions } from '../../services/payroll';
import { hasPayslipExtras, payslipBaseAmount, payslipExtras } from '../../payroll/payslipExtras';
import { durationText } from '../../work/payEstimate';
import { Chip, InfoNote, StatusChip, payrollText } from './payrollUi';

export interface PayrollSlipProps {
  employee: Employee;
  yearMonth: string;
  payroll: Payroll | undefined;
  /** 정규직: 급여 계산 / 자동 계산값 다시 불러오기 */
  canCalculate: boolean;
  isCalculating: boolean;
  onCalculate: () => void;
  /** 파트타이머: 근무시간 입력으로 명세 만들기 */
  onWorkMinutes?: () => void;
  canEditDeductions: boolean;
  isSavingDeductions: boolean;
  onSaveDeductions: (deductions: PayrollDeductions) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
  /** 점장 본인 줄처럼 권한 때문에 못 바꾸는지(불러오는 중·실패와 구분해 안내한다) */
  isOwnRow?: boolean;
}

const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
function moneyInput(value: number): string { return value > 0 ? value.toLocaleString('ko-KR') : ''; }
function parseMoneyInput(value: string): number { return Number(value.replace(/[^0-9]/g, '')) || 0; }

function DeductionInput({ label, value, editable, onChange }: { label: string; value: number; editable: boolean; onChange: (value: number) => void }) {
  return <View style={s.row}>
    <Text style={s.key}>{label}</Text>
    <View style={[s.inputWrap, !editable && s.inputDisabled]}>
      <Text style={s.minus}>−</Text>
      <TextInput accessibilityLabel={`${label} 공제액, 원`} value={moneyInput(value)} editable={editable} keyboardType="number-pad" selectTextOnFocus
        onChangeText={text => onChange(parseMoneyInput(text))} placeholder="0" placeholderTextColor={Colors.gray300} style={[s.input, payrollText.num]} />
      <Text style={s.unit}>원</Text>
    </View>
  </View>;
}

function weeklyRestOf(employee: Employee, payroll: Payroll | undefined, yearMonth: string) {
  // 사장님이 확인해 더한 주휴(0원 포함)가 있으면 예상 금액을 따로 보이지 않는다.
  if (payroll?.weekly_rest_pay != null) return null;
  if (employee.employment_type !== 'part_time' || employee.weekly_rest_included !== false || !payroll?.daily_work_snapshot?.length) return null;
  return monthWeeklyRest(payroll.daily_work_snapshot.map(d => ({ date: d.work_date, minutes: Number(d.worked_minutes), hourlyWage: Number(d.applied_hourly_wage) })), yearMonth);
}

function AmountRow({ label, text, strong }: { label: string; text: string; strong?: boolean }) {
  return <View style={s.row}>
    <Text style={[s.key, strong && s.strongKey]}>{label}</Text>
    <Text style={[s.value, strong ? payrollText.numBold : payrollText.num]}>{text}</Text>
  </View>;
}

export function PayrollSlip(props: PayrollSlipProps) {
  const { employee, yearMonth, payroll, canCalculate, isCalculating, onCalculate, onWorkMinutes, canEditDeductions, isSavingDeductions, onSaveDeductions, onDirtyChange, isOwnRow = false } = props;
  const month = Number(yearMonth.slice(5, 7));
  const isPart = employee.employment_type === 'part_time' || payroll?.applied_hourly_wage != null || payroll?.daily_work_snapshot != null;
  const mode = deductionMode(employee);
  const draft = usePayrollDeductionDraft(payroll);
  const saveLock = useRef(false);
  useEffect(() => { onDirtyChange?.(draft.dirty); }, [draft.dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const weeklyRest = weeklyRestOf(employee, payroll, yearMonth);
  const values = draft.values;
  const total = Object.values(values).reduce((sum, value) => sum + value, 0);
  const invalid = payroll ? total > Number(payroll.gross) || Object.values(values).some(value => !Number.isSafeInteger(value) || value < 0) : false;
  const editable = canEditDeductions && !isSavingDeductions;
  const saveDisabled = isSavingDeductions || invalid || !draft.dirty || draft.changedOnServer;

  async function save() {
    if (saveLock.current || saveDisabled) return;
    saveLock.current = true;
    try { await onSaveDeductions(values); draft.reset(); }
    catch { /* 실패는 부른 쪽이 알리고, 다시 저장할 수 있게 입력값을 그대로 둔다. */ }
    finally { saveLock.current = false; }
  }
  function recalc() {
    if (draft.dirty) { Alert.alert('공제를 적는 중이에요', '저장하거나 저장된 값으로 되돌린 뒤 다시 계산해 주세요.'); return; }
    onCalculate();
  }

  const head = <View style={s.head}>
    <Text style={s.title}>{month}월 급여 명세</Text>
    <StatusChip status={payrollStatus(payroll)} />
  </View>;
  const badges = [mode === 'freelancer' ? '3.3%' : null, mode === 'needs_hours' ? '주 근무시간 입력 필요' : null,
    payroll?.work_source === 'legacy_attendance' ? '이전 내역 · 공제 확인' : null].filter((label): label is string => !!label);

  if (!payroll) return <View>
    {head}
    {draft.dirty ? <View style={s.gap}>
      <InfoNote>적던 공제를 보관하고 있어요. 명세를 다시 불러온 뒤 확인해 주세요.</InfoNote>
      <Pressable accessibilityRole="button" onPress={draft.reset} style={s.soft}><Text style={s.softText}>적던 공제 버리기</Text></Pressable>
    </View> : <View style={s.gap}>
      <InfoNote>{isPart ? '아직 이번 달 근무시간으로 급여를 만들지 않았어요. 근무시간을 확인하면 급여를 만들어요.' : `아직 ${month}월 급여를 계산하지 않았어요. 계산하면 공제를 확인하고 고칠 수 있어요.`}</InfoNote>
      {canCalculate && (isPart ? onWorkMinutes : true) && <Pressable accessibilityRole="button" disabled={isCalculating}
        onPress={isPart ? onWorkMinutes : onCalculate} style={[s.primary, isCalculating && s.disabled]}>
        {isCalculating ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={s.primaryText}>{isPart ? '근무시간 확인하고 만들기' : '급여 계산하기'}</Text>}
      </Pressable>}
      {!canCalculate && <Text style={s.note}>{isOwnRow ? '본인 급여는 사장님이 작성해요.' : '급여를 불러온 뒤 계산할 수 있어요. 잠시 뒤 다시 열어 주세요.'}</Text>}
    </View>}
  </View>;

  const extras = payslipExtras(payroll);
  const extrasShown = hasPayslipExtras(extras);
  const freelancerOnly = Number(payroll.withholding_tax) > 0 || (mode === 'freelancer' && Number(payroll.national_pension) + Number(payroll.income_tax) === 0);
  const showInsurance = mode === 'insured' || Number(payroll.national_pension) + Number(payroll.health_insurance) + Number(payroll.long_term_care) + Number(payroll.employment_insurance) > 0;
  const field = (key: keyof PayrollDeductions, label: string) =>
    <DeductionInput key={key} label={label} value={values[key]} editable={editable} onChange={value => draft.update(key, value)} />;
  return <View>
    {head}
    {badges.length > 0 && <View style={s.badges}>{badges.map(label => <Chip key={label} label={label} />)}</View>}
    <View style={s.row}>
      <Text style={s.key}>{isPart ? `근무 ${payroll.worked_minutes != null ? durationText(Number(payroll.worked_minutes)) : '시간 미입력'}` : '월 급여'}</Text>
      <Text style={[s.value, payrollText.num]}>{won(extrasShown ? payslipBaseAmount(Number(payroll.gross), extras) : Number(payroll.gross))}</Text>
    </View>
    {extrasShown && <>
      {extras.weeklyRest != null && <AmountRow label="주휴수당" text={`+${won(extras.weeklyRest)}`} />}
      {extras.paidAbsence != null && <AmountRow label="유급 결근" text={`+${won(extras.paidAbsence)}`} />}
      {extras.absenceDeduction != null && <AmountRow label="결근 공제" text={`−${won(extras.absenceDeduction)}`} />}
      <AmountRow label="세전 합계" text={won(Number(payroll.gross))} strong />
    </>}
    {weeklyRest != null && <View style={s.row}>
      <Text style={s.key}>예상 주휴수당 · 따로 지급</Text>
      <Text style={[s.value, payrollText.num]}>{won(weeklyRest.amount)}</Text>
    </View>}
    {weeklyRest != null && weeklyRest.partialWeeks > 0 && <Text style={s.note}>달을 넘는 주 {weeklyRest.partialWeeks}개는 앞뒤 달 근무와 합쳐서 따로 확인해 주세요.</Text>}
    {freelancerOnly ? field('withholding_tax', '3.3% 원천징수') : <>
      {showInsurance && <>{field('national_pension', '국민연금')}{field('health_insurance', '건강보험')}{field('long_term_care', '장기요양')}{field('employment_insurance', '고용보험')}</>}
      {field('income_tax', '소득세')}{field('local_income_tax', '지방소득세')}
    </>}
    {invalid && <Text style={s.error}>공제 합계가 세전 급여보다 커요.</Text>}
    <View style={s.total}>
      <Text style={s.totalKey}>{draft.dirty ? '예상 실수령액 · 저장 전' : payroll.is_settled ? '정산한 예상 실수령액' : '예상 실수령액'}</Text>
      <Text style={[s.totalValue, payrollText.numBold]}>{draft.dirty ? (invalid ? '확인 필요' : won(Number(payroll.gross) - total)) : won(Number(payroll.net_pay))}</Text>
    </View>
    {draft.dirty && <Text style={s.note}>저장된 실수령액 <Text style={payrollText.num}>{won(Number(payroll.net_pay))}</Text></Text>}
    {draft.dirty && <Text style={s.note}>{draft.changedOnServer
      ? '저장된 급여가 바뀌었어요. 적던 값은 보관했어요. 저장된 값으로 되돌린 뒤 다시 확인해 주세요.'
      : payroll.is_settled ? '공제를 저장하면 정산 완료가 풀려요. 다시 확인해 주세요.' : '아직 저장하지 않았어요.'}</Text>}
    {!canEditDeductions && isOwnRow && <Text style={s.note}>본인 급여와 공제는 사장님이 확인하고 바꿔요.</Text>}
    {canEditDeductions && <View style={s.buttons}>
      {draft.dirty
        ? <Pressable accessibilityRole="button" onPress={draft.reset} disabled={isSavingDeductions} style={s.soft}><Text style={s.softText}>저장된 값으로</Text></Pressable>
        : canCalculate && (isPart
          ? onWorkMinutes && <Pressable accessibilityRole="button" onPress={onWorkMinutes} disabled={isSavingDeductions} style={s.soft}><Text style={s.softText}>근무시간 고치기</Text></Pressable>
          : <Pressable accessibilityRole="button" onPress={recalc} disabled={isCalculating || isSavingDeductions} style={s.soft}>
            {isCalculating ? <ActivityIndicator size="small" color={Colors.gray500} /> : <Text style={s.softText}>자동 계산값 다시</Text>}
          </Pressable>)}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: saveDisabled }} onPress={() => { void save(); }} disabled={saveDisabled}
        style={[s.primary, s.flex, saveDisabled && s.disabled]}>
        {isSavingDeductions ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={[s.primaryText, saveDisabled && s.disabledText]}>공제 저장</Text>}
      </Pressable>
    </View>}
  </View>;
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 },
  title: { fontFamily: Fonts.wantedBold, fontSize: 17, color: Colors.black },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 },
  gap: { gap: 12, marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 48 },
  key: { flexShrink: 1, fontFamily: Fonts.wantedRegular, fontSize: 15, color: Colors.gray600 },
  strongKey: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  value: { fontSize: 15, color: Colors.black },
  inputWrap: { flexDirection: 'row', alignItems: 'center', width: 150, height: 44, borderRadius: 12, backgroundColor: Colors.gray50, paddingHorizontal: 12, gap: 4 },
  inputDisabled: { opacity: 0.6 },
  minus: { fontSize: 15, color: Colors.gray500 },
  input: { flex: 1, textAlign: 'right', fontSize: 15, color: Colors.black, padding: 0 },
  unit: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500 },
  error: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.negative, marginTop: 4 },
  total: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: Colors.gray200, marginTop: 6, paddingTop: 12 },
  totalKey: { flexShrink: 1, fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  totalValue: { fontSize: 22, color: Colors.black },
  note: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500, marginTop: 8 },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 16 },
  flex: { flex: 1 },
  soft: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  softText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray700 },
  primary: { minHeight: 48, borderRadius: 12, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.white },
  disabled: { backgroundColor: Colors.gray100 },
  disabledText: { color: Colors.gray400 },
});
