/* design-system: DESIGN.md 「회색 바탕·글래스 없음」 · S22 급여 마감 v4(11-30 확정 + 12-02 보완) · 의도 docs/intent/급여-마감-화면.md
 * 맨 위 기간·합계 한 줄 → ① 빠진 것 채우기 ② 명세 살펴보기(펼쳐서 공제 고치기·살펴봤어요) ③ 내보내고 정산 완료하기. 지금 단계만 펼친다.
 * 결원·주휴(docs/intent/결원-대타-주휴-인건비.md): ① 퇴근 기록 없는 날·쉰 날·매장이 쉰 날 ② 주휴수당 더하기 ③ 5인 이상·상시 근로자 안내, 정산 막기.
 * 사장·점장만. 서버도 payroll 읽기(본인 것만)·쓰기(사장·점장)를 막는다. 점장 본인 줄(쉰 날·주휴)은 사장만 답한다. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useAuth } from '../../lib/contexts/AuthContext';
import { usePreviewWriteGuard } from '../../lib/hooks/usePreviewWriteGuard';
import { usePayrollCloseData } from '../../lib/hooks/usePayrollCloseData';
import { usePayrollCloseNotices } from '../../lib/hooks/usePayrollClose';
import { useStoreFill } from '../../lib/components/store-fill/useStoreFill';
import { settleBlockCode, settleBlockMessage } from '../../lib/services/payrollClose';
import { useExpectedDeductions } from '../../lib/hooks/useExpectedDeductions';
import { PayrollRevisionConflictError, SettledRefreshError, settlePayrolls } from '../../lib/services/payroll';
import { sharePayrollCsv } from '../../lib/services/payrollExport';
import { revealAccountNumber } from '../../lib/services/accountNumbers';
import { canRevealAccount } from '../../lib/utils/accountReveal';
import { getErrorMessage } from '../../lib/utils/error';
import { formatMonthDayWeekday, kstToday } from '../../lib/utils/payday';
import { deductionsOf, DEDUCTION_LABELS, failedToSettle, monthNumber, namesOf, needsHours, periodLabel, stepProgress, totalDeductions, uncalculatedRows,
  type CloseRow, type DeductionKey, type GapRow } from '../../lib/payroll/close';
import { useCloseFlows } from '../../lib/components/payroll-close/useCloseFlows';
import { weeklyRestNote } from '../../lib/components/payroll-close/useWeeklyRestFlow';
import { closeStepOf, deductedNote, settleBlockOf, weeklyRestSettleNote, type SettleBlock } from '../../lib/components/payroll-close/closeGapModel';
import { RecordFillSheet } from '../../lib/components/payroll-close/RecordFill';
import { RestDaySheet } from '../../lib/components/payroll-close/RestDaySheet';
import { WeeklyRestBanner, WeeklyRestLines, WeeklyRestSheet } from '../../lib/components/payroll-close/WeeklyRest';
import { CloseNoticeGroup } from '../../lib/components/payroll-close/CloseNotices';
import type { Employee } from '../../types';
import { AppBar } from '../../lib/components/ui';
import { NumericText } from '../../lib/components/ui/NumericText';
import { WorkMinutesForm } from '../../lib/components/WorkMinutesForm';
import { EmployeeInfoContainer } from '../../lib/components/employee/EmployeeInfoContainer';
import { GapStep } from '../../lib/components/payroll-close/GapStep';
import { ReviewStep } from '../../lib/components/payroll-close/ReviewStep';
import { PayslipDetail } from '../../lib/components/payroll-close/PayslipDetail';
import { CsvRow, DoneCard, SettleStep } from '../../lib/components/payroll-close/SettleStep';
import { ConfirmSettleSheet, DeductionSheet, type DeductionEditTarget } from '../../lib/components/payroll-close/CloseSheets';
import { CloseEmpty, CloseFailed, CloseLoading, CloseNoPermission } from '../../lib/components/payroll-close/CloseStates';
import { GrayNote, ProgressBar } from '../../lib/components/payroll-close/parts';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export default function PayrollCloseScreen() {
  const { yearMonth: param } = useLocalSearchParams<{ yearMonth?: string }>();
  const yearMonth = param && MONTH_PATTERN.test(param) ? param : kstToday().slice(0, 7);
  const month = monthNumber(yearMonth);
  const { store, user, access, storeRole } = useAuth();
  const { canWrite } = usePreviewWriteGuard();
  const data = usePayrollCloseData(yearMonth);
  const { rows, gaps, pay, emp } = data;
  const isOwner = !!access?.is_owner;
  const scope = `${store?.id ?? ''}:${yearMonth}`;
  const expected = useExpectedDeductions(scope);

  const [chosen, setChosen] = useState<2 | 3 | null>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // 시트를 연 때의 명세(revision 포함)를 함께 둔다. 열린 사이 다른 곳에서 바뀌면 서버 대조가 막는다.
  const [edit, setEdit] = useState<(DeductionEditTarget & { key: DeductionKey; row: CloseRow }) | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [settling, setSettling] = useState(false);
  const [requested, setRequested] = useState<string[] | null>(null);
  const [exporting, setExporting] = useState(false);
  const [workEmployee, setWorkEmployee] = useState<Employee | null>(null);
  const [infoEmployee, setInfoEmployee] = useState<Employee | null>(null);
  const [revealing, setRevealing] = useState<string | null>(null);
  const [calcId, setCalcId] = useState<string | null>(null);
  const [settleBlock, setSettleBlock] = useState<SettleBlock | null>(null);
  const lock = useRef(false);

  // 매장·월이 바뀌면 화면 안에서만 기억하던 것(살펴봤어요·펼침·단계)을 버린다.
  useEffect(() => { setChosen(null); setSeen(new Set()); setExpandedId(null); setEdit(null); setConfirming(false); setRequested(null); setSettleBlock(null); }, [scope]);

  const canChange = useCallback((employee: Employee) => isOwner || (employee.user_id !== user?.id && employee.id !== access?.employee_id),
    [isOwner, user?.id, access?.employee_id]);
  const { gap: gapFlow, rest: restFlow, record } = useCloseFlows({ yearMonth, scope, active: data.isAdmin, rows, slipGaps: gaps, employees: emp.employees,
    payrolls: pay.payrolls, canChange, guardWrite: () => guardWrite(), refetchPayrolls: pay.refetch,
    recalcRegular: employee => (pay.payrolls.some(p => p.employee_id === employee.id && p.year_month === yearMonth) ? pay.calculate(employee) : null) });
  const { notices } = usePayrollCloseNotices(yearMonth, data.isAdmin);
  const fiveOrMore = useStoreFill(store?.id ?? null, data.isAdmin).query.data?.headcount_class === 'five_or_more';

  const { step, gapUnchecked } = closeStepOf(gapFlow.blocking, gapFlow.state, rows, chosen);
  const failed = requested ? failedToSettle(requested, rows) : [];
  const expectedOf = useCallback((row: CloseRow) => {
    const state = expected.stateOf(row.employee, row.payroll);
    return state?.status === 'ready' ? state.deductions : null;
  }, [expected]);
  // 점장 본인 명세는 사장이 정산한다(사용자 결정 2026-12-02). 일괄 정산·공제 경고는 내가 바꿀 수 있는 명세만 본다.
  const pending = useMemo(() => rows.filter(r => !r.payroll.is_settled), [rows]);
  const todo = useMemo(() => pending.filter(r => canChange(r.employee)), [pending, canChange]);
  const ownerOnly = useMemo(() => pending.filter(r => !canChange(r.employee)), [pending, canChange]);
  const noDeduction = useMemo(() => uncalculatedRows(todo, expectedOf), [todo, expectedOf]);

  const expandedRow = rows.find(r => r.payroll.id === expandedId) ?? null;
  const requestExpected = expected.request;
  useEffect(() => { if (expandedRow) requestExpected(expandedRow.employee, expandedRow.payroll); }, [expandedRow, requestExpected]);
  // 공제가 0원인 정산 전 명세는 지금 계산하면 공제가 있는지 미리 본다(주 근무시간을 정한 뒤 다시 계산하지 않은 경우를 정산 전에 알린다).
  useEffect(() => {
    for (const row of todo) {
      if (Number(row.payroll.gross) > 0 && !needsHours(row.employee) && totalDeductions(deductionsOf(row.payroll)) === 0) requestExpected(row.employee, row.payroll);
    }
  }, [todo, requestExpected]);

  function guardWrite(): boolean {
    if (canWrite()) return true;
    Alert.alert('미리보기 중이에요', '역할 미리보기를 끄고 다시 해 주세요.');
    return false;
  }

  /** 명세가 빠진 사람만(퇴근 없는 날·쉰 날·매장이 쉰 날은 GapStep이 따로 처리한다). */
  function fill(gap: GapRow) {
    if (gap.kind !== 'regular_slip' && gap.kind !== 'part_minutes') return;
    if (!canChange(gap.employee)) return;
    if (gap.kind === 'part_minutes') { setWorkEmployee(gap.employee); return; }
    Alert.alert(`${gap.employee.name} 님 ${month}월 급여를 계산할까요?`, '계산한 뒤 2단계에서 공제를 확인하고 고칠 수 있어요.', [
      { text: '닫기', style: 'cancel' },
      { text: '계산하기', onPress: () => {
        if (!guardWrite()) return;
        setCalcId(gap.employee.id);
        pay.calculate(gap.employee).catch(e => Alert.alert('계산하지 못했어요', getErrorMessage(e, '다시 시도해 주세요.'))).finally(() => setCalcId(null));
      } },
    ]);
  }

  function openEdit(row: CloseRow, key: DeductionKey) {
    const saved = deductionsOf(row.payroll);
    const state = expected.stateOf(row.employee, row.payroll);
    setEdit({ key, row, payrollId: row.payroll.id, name: row.employee.name, label: DEDUCTION_LABELS[key], saved: saved[key],
      expected: null,
      max: Math.max(0, Number(row.payroll.gross) - (totalDeductions(saved) - saved[key])), settled: row.payroll.is_settled });
  }

  async function saveDeductions(row: CloseRow, next: ReturnType<typeof deductionsOf>) {
    if (lock.current || !guardWrite()) return false;
    lock.current = true;
    try { await pay.saveDeductions(row.payroll, next); setRequested(null); return true; }
    catch (e) {
      if (e instanceof PayrollRevisionConflictError) {
        // 다른 곳에서 바뀐 명세는 다시 불러와야 고칠 수 있다(같은 revision으로 반복 실패하지 않게).
        setEdit(null);
        try { await pay.refetch(); } catch { /* 목록 실패는 화면 오류로 보인다 */ }
        Alert.alert('다른 곳에서 명세가 바뀌었어요', '바뀐 내용을 불러왔어요. 확인하고 다시 고쳐 주세요.');
      } else Alert.alert('저장하지 못했어요', getErrorMessage(e, '다시 시도해 주세요.'));
      return false;
    }
    finally { lock.current = false; }
  }

  async function saveEdit(value: number) {
    if (!edit) return;
    const { row } = edit;
    const saved = deductionsOf(row.payroll);
    if (saved[edit.key] === value) { setEdit(null); return; }
    if (await saveDeductions(row, { ...saved, [edit.key]: value })) setEdit(null);
  }

  function resetAll(row: CloseRow) {
    const state = expected.stateOf(row.employee, row.payroll);
    if (state?.status !== 'ready') return;
    const run = () => { void saveDeductions(row, state.deductions); };
    Alert.alert('고친 공제를 모두 예상값으로 되돌릴까요?', row.payroll.is_settled ? `되돌리면 ${row.employee.name} 님은 정산 완료가 풀려요.` : undefined, [
      { text: '닫기', style: 'cancel' }, { text: '되돌리기', onPress: run },
    ]);
  }

  function recalcAll(targets: CloseRow[]) {
    const ready = targets.flatMap(row => { const next = expectedOf(row); return next && canChange(row.employee) ? [{ row, next }] : []; });
    if (!ready.length) return;
    Alert.alert(`${namesOf(ready.map(r => r.row))} 공제를 다시 계산해 저장할까요?`, '지금 직원 정보로 계산한 예상 공제를 저장해요.', [
      { text: '닫기', style: 'cancel' },
      { text: '저장하기', onPress: () => { void (async () => { for (const { row, next } of ready) { if (!(await saveDeductions(row, next))) return; } })(); } },
    ]);
  }

  async function settle() {
    setConfirming(false);
    if (lock.current || gapFlow.busy !== null || restFlow.busy !== null || !guardWrite()) return;
    const ids = todo.map(r => r.payroll.id);
    lock.current = true;
    setSettling(true);
    setRequested(null);
    setSettleBlock(null);
    try { await settlePayrolls(ids); }
    catch (e) {
      // 서버가 막으면(퇴근 없는 날·답 안 한 쉰 날·근무가 바뀐 명세·주휴 다시 확인) 아무도 바뀌지 않았다. 이유를 보이고 그 단계 자료를 다시 받는다.
      const block = settleBlockOf(e, settleBlockCode(e), settleBlockMessage(e));
      if (block) { setSettleBlock(block); if (block.step === 1) void gapFlow.refetch(); else restFlow.retry(); return; }
      const message = getErrorMessage(e, '다시 시도해 주세요.');
      // 정산은 모두 저장됐고 화면 갱신만 실패한 경우는 실패한 사람이 없다.
      if (e instanceof SettledRefreshError) Alert.alert('정산은 마쳤어요', '화면을 새로 불러오지 못했어요. 잠시 뒤 다시 열어 확인해 주세요.');
      else { setRequested(ids); Alert.alert('정산 완료로 바꾸지 못한 사람이 있어요', message); }
    }
    finally {
      try { await pay.refetch(); } catch { /* 목록 실패는 화면 오류로 보인다 */ }
      lock.current = false;
      setSettling(false);
    }
  }

  /** 정산 거절 안내의 돌아가기: 1단계는 빠진 것을 펼치고, 2단계는 주휴·명세를 새로 받아 연다. */
  const backFrom = (b: SettleBlock) => { setSettleBlock(null); if (b.step === 1) { gapFlow.setReviewing(true); void gapFlow.refetch(); } else { setChosen(2); restFlow.retry(); void pay.refetch(); } };
  async function exportCsv() {
    if (!store || exporting) return;
    setExporting(true);
    try { await sharePayrollCsv(store.id, store.name, yearMonth); }
    catch (e) { Alert.alert('내려받지 못했어요', getErrorMessage(e, '다시 시도해 주세요.')); }
    finally { setExporting(false); }
  }

  async function revealAccount(employee: Employee) {
    if (revealing) return;
    setRevealing(employee.id);
    try {
      const number = await revealAccountNumber('employee', employee.id);
      Alert.alert(`${employee.name} 님 계좌`, number ? `${employee.bank_name ?? ''} ${number}`.trim() : '저장된 계좌번호를 확인하지 못했어요. 직원 정보에서 다시 입력해 주세요.');
    } catch (e) { Alert.alert('계좌를 불러오지 못했어요', getErrorMessage(e, '다시 시도해 주세요.')); }
    finally { setRevealing(null); }
  }

  const setHoursFor = (employee: Employee) => (canChange(employee) ? () => setInfoEmployee(employee) : undefined);
  const hoursRow = noDeduction.find(r => r.reason === 'hours' && canChange(r.employee));
  const recalcRows = noDeduction.filter(r => r.reason === 'recalc' && canChange(r.employee));
  const unknownRows = noDeduction.filter(r => r.reason === 'unknown');
  const noteAction = hoursRow ? { label: '정하기', onPress: () => setInfoEmployee(hoursRow.employee) }
    : recalcRows.length ? { label: '다시 계산', onPress: () => recalcAll(recalcRows) }
    : unknownRows.length ? { label: '다시 계산', onPress: () => unknownRows.forEach(r => requestExpected(r.employee, r.payroll)) } : undefined;
  const editState = edit ? expected.stateOf(edit.row.employee, edit.row.payroll) : undefined;
  const editTarget = edit ? { ...edit, expected: editState?.status === 'ready' ? editState.deductions[edit.key] : null, expectedLoading: editState?.status === 'loading' } : null;
  const settledOn = useMemo(() => {
    const latest = rows.map(r => r.payroll.settled_at).filter((v): v is string => !!v).sort().at(-1);
    return latest ? formatMonthDayWeekday(kstToday(new Date(latest))).replace(/\(.\)$/, '') : null;
  }, [rows]);

  function weeklyRestFor(row: CloseRow) {
    const entry = restFlow.entries.get(row.employee.id);
    if (!entry || (entry.view.total <= 0 && entry.view.needsCheckCount === 0 && !(entry.view.confirmedAmount ?? 0))) return undefined;
    return <WeeklyRestLines view={entry.view} yearMonth={yearMonth} canEdit={canChange(row.employee)} canAdd={!!entry.row}
      busy={restFlow.busy === row.payroll.id} notice={restFlow.notices[row.payroll.id]} onAdd={() => restFlow.addOne(entry)} onEdit={() => restFlow.openEdit(entry)} />;
  }

  const title = `${month}월 급여 마감`;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));
  if (!data.isAdmin) return <Shell title="급여 마감" onBack={back}><CloseNoPermission /></Shell>;

  const header = (
    <>
      <Text style={s.period}>{periodLabel(yearMonth)} · {data.payday ? `지급일 ${formatMonthDayWeekday(data.payday)}` : data.closeDaySet === undefined ? '지급일 확인 중' : '지급일 아직 안 정했어요'}</Text>
      {data.closeDaySet === false && <GrayNote text="급여 마감일을 말일로 정하면 그날 홈에 알림이 와요" action={isOwner ? '정하기' : undefined} onAction={() => router.push('/store-fill' as never)} />}
    </>
  );
  if (data.loading) return <Shell title={title} onBack={back}>{header}<CloseLoading ownerTitle={isOwner} /></Shell>;
  if (data.error) return <Shell title={title} onBack={back}>{header}<CloseFailed onRetry={() => void data.retry()} /></Shell>;
  if (rows.length === 0 && gapFlow.state === 'ready' && gapFlow.remaining === 0) return <Shell title={title} onBack={back}>{header}<CloseEmpty month={month} onWrite={() => router.push('/payroll' as never)} /></Shell>;

  const lockedSub = step === 1 ? '1단계를 마치면 정산할 수 있어요' : isOwner ? 'CSV를 내려받고 정산을 마쳐요' : '명세를 살펴보고 정산을 마쳐요';
  return (
    <Shell title={title} onBack={back}>
      {header}
      {step !== 'done' && (
        <Text style={s.sum}>
          예상 실수령 <NumericText style={s.amt}>{data.total.toLocaleString('ko-KR')}</NumericText>원 · 작성한 {rows.length}명 기준{gapFlow.remaining ? ` · ${gapFlow.remaining}건 남음` : ''}
        </Text>
      )}
      <ProgressBar value={stepProgress(step, rows.filter(r => seen.has(r.payroll.id)).length, rows.length)} />
      {step === 'done' && <DoneCard month={month} total={data.total} count={rows.length} settledOn={settledOn} />}
      {gapUnchecked ? <GrayNote text="빠진 것을 확인하지 못했어요" action="다시 불러오기" onAction={() => { void gapFlow.refetch(); }} />
      : <GapStep state={gapFlow.state} sections={gapFlow.sections} unknownCount={gapFlow.unknownCount} remaining={gapFlow.remaining} ownerOnly={gapFlow.ownerOnly}
        reviewing={gapFlow.reviewing} hasAnswered={gapFlow.hasAnswered} fiveOrMore={fiveOrMore} busy={gapFlow.busy} notices={gapFlow.notices}
        slipBusyId={calcId} canChange={canChange} onFill={fill} onAnswer={gapFlow.answerGap} onStoreClosed={gapFlow.answerStoreClosed}
        onSplit={gapFlow.split} onChangeAnswer={gapFlow.openChange} onRetry={() => { void gapFlow.refetch(); void emp.refetch(true); }}
        onToggleReview={gapFlow.toggleReview} onRecord={record.open} onReapply={gapFlow.fixReapply} />}
      <ReviewStep rows={rows} look={step === 2 ? 'open' : step === 1 ? 'locked' : 'closed'} seen={seen} expandedId={expandedId}
        onToggle={id => setExpandedId(prev => (prev === id ? null : id))} daily={data.daily} dailyFailed={data.dailyFailed}
        onOpenDaily={() => router.push({ pathname: '/payroll/daily-laborers', params: { yearMonth } })}
        onNext={() => { setChosen(3); setExpandedId(null); }} onAgain={step === 3 ? () => setChosen(2) : undefined}
        banner={<WeeklyRestBanner {...restFlow.banner} busy={restFlow.busy === 'all'} result={restFlow.result} failed={restFlow.failed}
          onAddAll={restFlow.addAll} onRetry={restFlow.retry} />}
        noteOf={row => weeklyRestNote(restFlow.entries.get(row.employee.id)?.view)
          ?? deductedNote(gapFlow.answered.filter(a => a.employee.id === row.employee.id))}
        renderDetail={row => <PayslipDetail row={row} seen={seen.has(row.payroll.id)} expected={expected.stateOf(row.employee, row.payroll)}
          canEdit={canChange(row.employee)} revealing={revealing === row.employee.id}
          onEditDeduction={key => openEdit(row, key)} onResetAll={() => resetAll(row)} onRetryExpected={() => expected.request(row.employee, row.payroll)}
          weeklyRest={weeklyRestFor(row)}
          onSetHours={setHoursFor(row.employee)} onRevealAccount={canRevealAccount(storeRole, row.employee.user_id, user?.id) ? () => void revealAccount(row.employee) : undefined}
          onToggleSeen={() => {
            const wasSeen = seen.has(row.payroll.id);
            setSeen(prev => { const next = new Set(prev); if (wasSeen) next.delete(row.payroll.id); else next.add(row.payroll.id); return next; });
            if (!wasSeen) setExpandedId(null);
          }} />} />
      <SettleStep look={step === 3 ? 'open' : step === 'done' ? 'closed' : 'locked'} month={month} isOwner={isOwner} rows={rows} total={data.total}
        todo={todo} ownerOnly={ownerOnly} requestedCount={requested?.length ?? 0} noDeduction={noDeduction} failed={failed} lockedSub={step === 'done' ? `${settledOn ?? ''}에 마쳤어요` : lockedSub}
        settling={settling} exporting={exporting} noteAction={noteAction}
        onExport={() => void exportCsv()} onSettle={() => setConfirming(true)}
        notices={<CloseNoticeGroup notices={notices} isOwner={isOwner} onOpenSettings={isOwner ? () => router.push('/store-fill' as never) : undefined} />}
        weeklyRestNote={weeklyRestSettleNote(restFlow.failed, restFlow.notAdded)}
        block={settleBlock ? { ...settleBlock, onBack: () => backFrom(settleBlock) } : null} />
      {step === 'done' && isOwner && <CsvRow busy={exporting} onPress={() => void exportCsv()} month={month} />}

      <RestDaySheet {...gapFlow.sheet} /><RecordFillSheet {...record.sheet} />
      <WeeklyRestSheet {...restFlow.sheet} />
      <DeductionSheet target={editTarget} saving={pay.savingDeductions !== null} onClose={() => setEdit(null)} onSave={value => void saveEdit(value)} />
      <ConfirmSettleSheet visible={confirming} count={todo.length} noDeductionNames={noDeduction.length ? namesOf(noDeduction) : null}
        onClose={() => setConfirming(false)} onConfirm={() => void settle()} />
      {workEmployee && store && <WorkMinutesForm key={`${store.id}:${workEmployee.id}:${yearMonth}`} storeId={store.id} employee={workEmployee} yearMonth={yearMonth}
        payroll={pay.payrolls.find(p => p.employee_id === workEmployee.id && p.year_month === yearMonth)} onDailyApplied={pay.refetch}
        onClose={() => setWorkEmployee(null)} onSave={(input, previous) => pay.saveWork(workEmployee, input, previous)} />}
      {infoEmployee && <EmployeeInfoContainer key={infoEmployee.id} employee={infoEmployee} store={store} canDeactivate={false}
        update={emp.update} deactivate={emp.deactivate} refresh={() => emp.refetch(true)} onClose={() => setInfoEmployee(null)} />}
    </Shell>
  );
}

function Shell({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <SafeAreaView style={s.container} edges={['top', 'left', 'right']}>
      <AppBar title={title} onBack={onBack} />
      <ScrollView contentContainerStyle={s.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">{children}</ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  body: { paddingHorizontal: 16, paddingBottom: 48, gap: 12 },
  period: { fontSize: 14, color: Colors.gray500, paddingHorizontal: 4 },
  sum: { fontSize: 15, lineHeight: 24, color: Colors.gray600, paddingHorizontal: 4 },
  amt: { fontSize: 20, fontWeight: '600', color: Colors.black },
});
