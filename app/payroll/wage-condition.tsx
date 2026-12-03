/* design-system: DESIGN.md · S23 급여 조건 바꾸기 (시안 WP-v1, 확정 2026-12-03 · docs/intent/근무-급여-세부-화면.md) */
import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../../constants/colors';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { getWageHistory, addWageChange, todayISO } from '../../lib/services/wageHistory';
import { getFinancialSummaries } from '../../lib/services/homeFinancialSummary';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { AppBar, Button } from '../../lib/components/ui';
import { AppIcon } from '../../lib/icons/AppIcon';
import { Fonts } from '../../constants/fonts';
import { Type } from '../../constants/designTokens';
import { formatKoreanDate } from '../../lib/components/pickers';
import { formatMoneyInput } from '../../lib/components/join/UnderlineInput';
import { wageChangeDate } from '../../lib/components/employee/wageChange';
import { AmountStep, DateStep, ReviewStep, StepHead, type WageDateChoice, type WageDateOption } from '../../lib/components/work/wage-condition/WageSteps';
import { isWageDate, wageAmount } from '../../lib/utils/wageCondition';
import { getErrorMessage } from '../../lib/utils/error';
import { initialWageDate } from '../../lib/utils/regularWages';
import { WageHistory } from '../../types';

export default function WageConditionScreen() {
  const params = useLocalSearchParams<{ storeId: string; employeeId: string; targetMonth: string; returnScope?: string }>();
  const { store, canManageStore, user } = useAuth();
  const { employees, loading, error: employeeError, refetch } = useEmployees();
  const employee = employees.find(row => row.id === params.employeeId);
  const allowed = typeof params.employeeId === 'string' && !!params.employeeId && canManageStore && store?.id === params.storeId && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.targetMonth ?? '');
  const [history, setHistory] = useState<WageHistory[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [choice, setChoice] = useState<WageDateChoice>('today');
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const [nonTax, setNonTax] = useState('');
  const [memo, setMemo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [editingReview, setEditingReview] = useState(false);
  const reviewing = step === 3;
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [outcomeUnknown, setOutcomeUnknown] = useState(false);
  const [refreshResult, setRefreshResult] = useState('');
  const scrollRef = useRef<ScrollView>(null);
  const fieldPositions = useRef<Record<string, number>>({});
  const focusedField = useRef<string | null>(null);
  const keyboardVisible = useRef(false);
  const focusFrame = useRef<number | null>(null);
  useEffect(() => () => { if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current); }, []);
  const revealFocusedField = useCallback(() => {
    if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => {
      focusFrame.current = null;
      const field = focusedField.current;
      if (!field || !keyboardVisible.current) return;
      const y = fieldPositions.current[field];
      if (y != null) scrollRef.current?.scrollTo({ y: Math.max(0, y - 16), animated: true });
    });
  }, []);
  function focusField(field: string) {
    focusedField.current = field;
    revealFocusedField();
  }
  function recordField(field: string, y: number) {
    fieldPositions.current[field] = y;
    if (focusedField.current === field) revealFocusedField();
  }
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => { keyboardVisible.current = true; revealFocusedField(); });
    const hidden = Keyboard.addListener('keyboardDidHide', () => { keyboardVisible.current = false; });
    return () => { shown.remove(); hidden.remove(); };
  }, [revealFocusedField]);
  useEffect(() => {
    focusedField.current = null;
    // 2단계는 금액 칸이 스스로 키보드를 연다(autoFocus). 그때는 닫지 않는다.
    if (step !== 2) Keyboard.dismiss();
    const frame = requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: 0, animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [step]);
  const saveLock = useRef(false);
  const initialDraft = useRef({ date: '', amount: '', nonTax: '', memo: '' });
  const dirty = date !== initialDraft.current.date || amount !== initialDraft.current.amount || nonTax !== initialDraft.current.nonTax || memo !== initialDraft.current.memo;
  const bypass = useConfirmLeave(!saved && dirty, { message: '입력한 급여 조건은 아직 저장되지 않았어요.', discardLabel: '내용 버리고 나가기', blockLeave: saving });
  const scope = `${user?.id}:${store?.id}:${params.employeeId}:${canManageStore}`;
  const scopeRef = useRef(scope); scopeRef.current = scope;
  useEffect(() => () => { scopeRef.current = ''; }, []);
  const historyRequest = useRef(0);
  const historyScope = useRef('');
  const loadHistory = useCallback(async () => {
    const request = ++historyRequest.current;
    setLoadError(false); setHistory(null);
    try { const rows = await getWageHistory(params.employeeId); if (scopeRef.current === scope && request === historyRequest.current) { historyScope.current = scope; setHistory(rows); } }
    catch { if (scopeRef.current === scope && request === historyRequest.current) setLoadError(true); }
  }, [params.employeeId, scope]);
  useEffect(() => { if (allowed) void loadHistory(); }, [allowed, loadHistory]);
  const initialized = useRef('');
  useEffect(() => {
    if (!employee || !history || historyScope.current !== scope || initialized.current === scope) return;
    initialized.current = scope;
    const defaults = { date: history.length ? wageChangeDate('today', todayISO(), store?.payroll_close_day, employee.joined_at) : initialWageDate(employee), amount: formatMoneyInput(String(employee.employment_type === 'part_time' ? employee.hourly_wage ?? '' : employee.base_salary)), nonTax: Number(employee.non_taxable) ? formatMoneyInput(String(employee.non_taxable)) : '', memo: '' };
    initialDraft.current = defaults;
    setChoice(history.length ? 'today' : 'join');
    setDate(defaults.date); setAmount(defaults.amount); setNonTax(defaults.nonTax); setMemo(defaults.memo);
  }, [employee, history, scope]);
  const partTime = employee?.employment_type === 'part_time';
  const label = partTime ? '시급' : '기본급';
  /** 비과세는 비워 두면 0원이다(시안 WP-v1 '없으면 비워 두세요'). */
  const nonTaxValue = () => wageAmount(nonTax.trim() || '0');
  const today = todayISO();
  const dateOptions: WageDateOption[] = !employee || !history ? [] : [
    ...(history.length ? [
      { key: 'today' as const, title: '오늘부터', date: wageChangeDate('today', today, store?.payroll_close_day, employee.joined_at) },
      { key: 'next' as const, title: '다음 급여 기간부터', date: wageChangeDate('next', today, store?.payroll_close_day, employee.joined_at) },
    ] : [{ key: 'join' as const, title: '입사일부터', date: initialWageDate(employee) }]),
    { key: 'pick' as const, title: '날짜 고르기', date },
  ];
  function chooseDate(option: WageDateOption) {
    setError(null); setChoice(option.key);
    if (option.key !== 'pick') setDate(option.date);
  }
  function validateDate() {
    if (!isWageDate(date)) return '적용일을 다시 골라 주세요.';
    if (employee?.joined_at && date < employee.joined_at) return `입사일(${formatKoreanDate(employee.joined_at)}) 전으로는 바꿀 수 없어요.`;
    if (history?.some(row => row.effective_date === date)) return '이 날짜에 바꾼 기록이 이미 있어요. 다른 날짜를 골라 주세요.';
    return null;
  }
  function validateAmount() {
    if (wageAmount(amount) === null || wageAmount(amount)! <= 0) return `새 ${label}을 1원 이상으로 적어 주세요.`;
    if (nonTaxValue() === null) return '비과세 금액을 숫자로 적어 주세요.';
    if (!partTime && nonTaxValue()! > wageAmount(amount)!) return '비과세는 기본급보다 클 수 없어요.';
    return null;
  }
  async function refreshSaved() {
    setRefreshResult('선택월 손익을 다시 확인하고 있어요.');
    try {
      const [rows, refreshedHistory] = await Promise.all([getFinancialSummaries([params.storeId], [params.targetMonth], true), getWageHistory(params.employeeId), refetch(true)]);
      if (scopeRef.current !== scope) return;
      setHistory(refreshedHistory);
      setRefreshResult(rows[0].laborCost === null ? '조건은 저장됐지만 선택월에 확인할 직원이나 기간이 남아 있어요. 인건비에서 계속 확인해 주세요.' : '선택월 손익을 다시 불러왔어요.');
    } catch { if (scopeRef.current === scope) setRefreshResult('급여 조건은 저장됐어요. 손익을 다시 불러와 주세요.'); }
  }
  async function save() {
    if (!allowed || !employee || saveLock.current || saved) return;
    const message = validateDate() || validateAmount(); if (message) { setError(message); setStep(validateDate() ? 1 : 2); return; }
    saveLock.current = true; setSaving(true); setError(null);
    let writeStarted = false;
    try {
      const latest = await getWageHistory(employee.id);
      if (scopeRef.current !== scope) return;
      if (latest.some(row => row.effective_date === date)) { setError('그사이 이 날짜에 바꾼 기록이 생겼어요. 기록을 확인하고 다른 날짜를 골라 주세요.'); setHistory(latest); setStep(1); return; }
      writeStarted = true;
      await addWageChange({ storeId: params.storeId, employeeId: employee.id, effectiveDate: date,
        baseSalary: partTime ? 0 : wageAmount(amount)!, hourlyWage: partTime ? wageAmount(amount)! : null,
        nonTaxable: nonTaxValue()!, memo: memo.trim() || null });
      if (scopeRef.current !== scope) return;
      setSaved(true); Keyboard.dismiss(); await refreshSaved();
    } catch (e) { if (scopeRef.current === scope) { setOutcomeUnknown(writeStarted); setError(getErrorMessage(e, writeStarted ? '저장됐는지 확인하지 못했어요. 두 번 저장되지 않게, 바꾼 기록에 들어갔는지 먼저 확인해 주세요.' : '바꾼 기록을 불러오지 못했어요. 다시 시도해 주세요.')); } }
    finally { saveLock.current = false; setSaving(false); }
  }
  async function checkOutcome() {
    setSaving(true);
    try {
      const latest = await getWageHistory(params.employeeId);
      if (scopeRef.current !== scope) return;
      setHistory(latest);
      const matching = latest.some(row => row.effective_date === date && Number(row.base_salary) === (partTime ? 0 : wageAmount(amount)) && row.hourly_wage === (partTime ? wageAmount(amount) : null) && Number(row.non_taxable) === nonTaxValue() && (row.memo ?? '') === memo.trim());
      if (matching) { setSaved(true); setOutcomeUnknown(false); setError(null); await refreshSaved(); }
      else { setError('바꾼 기록에서 아직 찾지 못했어요. 잠시 뒤 다시 확인하거나 인건비 화면에서 확인해 주세요.'); }
    } catch { setError('바꾼 기록을 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.'); }
    finally { setSaving(false); }
  }
  function goBack() { if (saving) return; if (editingReview) { setError(null); setEditingReview(false); setStep(3); return; } if (!saved && !outcomeUnknown && step > 1) { setError(null); setStep(step === 3 ? 2 : 1); return; } if (saved) { bypass(); router.dismissTo({ pathname: '/(tabs)', params: { targetTab: params.returnScope === 'all' ? 'home' : 'payroll', homeScope: params.returnScope === 'all' ? 'all' : 'store', month: params.targetMonth } }); return; } router.back(); }
  function next() { Keyboard.dismiss(); const message = step === 1 ? validateDate() : validateAmount(); setError(message); if (!message) { setStep(editingReview ? 3 : step === 1 ? 2 : 3); setEditingReview(false); } }
  function editReview(target: 1 | 2) { setError(null); setEditingReview(true); setStep(target); }
  const current = employee ? (partTime ? employee.hourly_wage : Number(employee.base_salary)) : null;
  const monthLabel = `${Number((params.targetMonth ?? '').slice(5, 7))}월 급여 확인 중`;
  const footerLabel = outcomeUnknown ? '바꾼 기록 확인하기' : reviewing ? '저장하기' : editingReview ? '확인으로 돌아가기' : '다음';
  return <SafeAreaView style={styles.page}>
    <AppBar title="급여 조건 바꾸기" onBack={goBack} />
    {!allowed ? <ErrorMessage message="매장과 관리자 권한을 확인한 뒤 다시 열어 주세요." /> : loading ? <SkeletonGroup label="직원 정보 불러오는 중" style={styles.content}>
      <Skeleton width="20%" height={14} /><Skeleton width="70%" height={26} />
      <WageFieldSkeleton />
    </SkeletonGroup> : employeeError || !employee ? <ErrorMessage message="직원 정보를 불러오지 못했어요." onRetry={() => refetch(true)} /> :
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scrollRef} onLayout={revealFocusedField} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
          {saved ? <View style={styles.done}>
            <AppIcon name="checkmark-circle" size={56} color={Colors.positive} />
            <Text style={styles.doneTitle}>급여 조건을 바꿨어요</Text>
            <Text style={styles.doneText}>{formatKoreanDate(date)}부터 {label} {wageAmount(amount)?.toLocaleString('ko-KR')}원이에요.</Text>
            {!!refreshResult && <Text style={styles.doneText}>{refreshResult}</Text>}
          </View> : loadError ? <ErrorMessage message="바꾼 기록을 불러오지 못했어요." onRetry={loadHistory} /> : history === null ? <SkeletonGroup label="바꾼 기록 불러오는 중"><WageFieldSkeleton /></SkeletonGroup> : <>
            {step === 1 && <>
              <StepHead step={1} title={`${employee.name}님 ${label}을\n언제부터 바꿀까요?`}
                caption={`지금 ${label} ${current == null ? '확인 필요' : `${current.toLocaleString('ko-KR')}원`} · ${monthLabel}`} />
              <DateStep options={dateOptions} choice={choice} date={date} pickFallback={`${params.targetMonth}-01`} maxYear={Number(today.slice(0, 4)) + 1}
                error={error} history={history} partTime={partTime} onChoose={chooseDate} onPick={value => { setError(null); setDate(value); }} />
            </>}
            {step === 2 && <View onLayout={event => recordField('amount', event.nativeEvent.layout.y)}>
              <StepHead step={2} title={`${formatKoreanDate(date).replace(/^\d{4}년 /, '')}부터\n${label}을 얼마로 할까요?`} />
              <AmountStep label={label} amount={amount} nonTax={nonTax} memo={memo} current={current} error={error}
                onAmount={setAmount} onNonTax={setNonTax} onMemo={setMemo} onFocusField={focusField} />
            </View>}
            {step === 3 && <>
              <StepHead step={3} title="이대로 바꿀까요?" />
              <ReviewStep who={`${employee.name} · ${partTime ? '파트타이머' : '정규직'}`} date={date} label={label} current={current}
                amount={wageAmount(amount) ?? 0} nonTax={nonTaxValue() ?? 0} memo={memo.trim()} error={error} locked={saving || outcomeUnknown}
                onEditDate={() => editReview(1)} onEditAmount={() => editReview(2)} />
            </>}
          </>}
        </ScrollView>
        {saved ? <View style={styles.footer}>
          <Button label="손익 다시 확인" variant="secondary" onPress={() => void refreshSaved()} />
          <Button label="원래 화면으로" onPress={goBack} />
        </View> : history !== null && !loadError && <View style={styles.footer}>
          <Button label={footerLabel} loading={saving} onPress={outcomeUnknown ? () => void checkOutcome() : reviewing ? () => void save() : next} />
        </View>}
      </KeyboardAvoidingView>}
  </SafeAreaView>;
}
/** 입력칸(이름표 + 칸) 하나 높이의 자리 표시. SkeletonGroup 안에서 쓴다. */
function WageFieldSkeleton() {
  return <View style={styles.skeletonField}><Skeleton width="30%" height={12} radius={6} /><Skeleton height={48} radius={12} /></View>;
}
const styles = StyleSheet.create({
  skeletonField: { gap: 8 },
  footer: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, gap: 8, backgroundColor: Colors.homeCanvas },
  page: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 32 },
  done: { alignItems: 'center', paddingTop: 96, gap: 8 },
  doneTitle: { fontFamily: Fonts.wantedBold, fontSize: Type.xl, color: Colors.black, marginTop: 8 },
  doneText: { fontFamily: Fonts.wantedRegular, fontSize: Type.md, lineHeight: 22, color: Colors.gray600, textAlign: 'center' },
});
