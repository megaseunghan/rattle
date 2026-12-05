/* design-system: DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 인건비(S05) · 의도 docs/intent/인건비-관리자-화면.md
 * 위 금액 하나(오늘까지 세전 + 월말 예상) → '정산 전 확인할 것' 한 줄 → '전체 | 직원 | 파트타이머' 목록 → 맨 아래 급여 마감·일용근로자.
 * 사람을 누르면 아래 시트 메뉴, 명세 작성은 새 화면. 관리자가 아니면 내 근무 탭으로 안내한다(사용자 결정 2026-12-02). */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import type { Employee, PayrollWorkSubmission } from '../../types';
import { useAuth } from '../../lib/contexts/AuthContext';
import { TabPagerContext } from '../../lib/contexts/TabPagerContext';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { usePayroll } from '../../lib/hooks/usePayroll';
import { useStoreWageHistory } from '../../lib/hooks/useStoreWageHistory';
import { useAttendanceWorkFailures } from '../../lib/hooks/useAttendanceWorkFailures';
import { usePayrollSubmissions } from '../../lib/hooks/usePayrollSubmissions';
import { useHomeWeekSchedule } from '../../lib/hooks/useHomeWeekSchedule';
import { useMonthRevenue } from '../../lib/hooks/useMonthRevenue';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { useRefreshOnReturn } from '../../lib/query/useRefreshOnReturn';
import { getErrorMessage } from '../../lib/utils/error';
import { animateListChange } from '../../lib/utils/layoutAnimation';
import { kstDate } from '../../lib/work/dates';
import { buildLaborRows, laborTotals, openSubmissionCount, payrollCheckItems, projectedMonthEnd, type CheckItem } from '../../lib/payroll/adminLabor';
import { AppIcon } from '../../lib/icons/AppIcon';
import { SectionShell } from '../../lib/components/section/SectionShell';
import { LoadingSpinner } from '../../lib/components/LoadingSpinner';
import { EmptyState } from '../../lib/components/ui';
import { WorkMinutesForm } from '../../lib/components/WorkMinutesForm';
import { PayrollSubmissionReview } from '../../lib/components/PayrollSubmissionReview';
import { AttendanceWorkIssuesNotice, attendanceWorkFailureReason } from '../../lib/components/AttendanceWorkIssuesNotice';
import { EmployeeInfoContainer } from '../../lib/components/employee/EmployeeInfoContainer';
import { LaborSummaryCard } from '../../lib/components/payroll/LaborSummaryCard';
import { PeopleListCard, type PeopleFilter } from '../../lib/components/payroll/PeopleListCard';
import { PersonSheet, type PersonAction } from '../../lib/components/payroll/PersonSheet';
import { CheckLine, CheckSheet } from '../../lib/components/payroll/CheckSheet';
import { PayrollSlipModal } from '../../lib/components/payroll/PayrollSlipModal';

const PAYROLL_SCREEN_DOMAINS = ['employees', 'payroll', 'wage-history', 'payroll-submissions', 'attendance-work-issues', 'schedule', 'financial'] as const;

function shiftMonth(yearMonth: string, offset: number): string {
  const [year, month] = yearMonth.split('-').map(Number);
  const next = new Date(year, month - 1 + offset, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
}

/** 시트를 닫은 뒤에 열 것(iOS는 모달이 내려간 뒤에야 다음 모달을 띄울 수 있다). */
type Pending = { kind: 'slip' | 'work' | 'info'; employeeId: string; submission?: PayrollWorkSubmission } | { kind: 'wage'; employeeId: string };

function StaffNotice() {
  const pager = useContext(TabPagerContext);
  return <View style={styles.staff}>
    <EmptyState icon="person-outline" illustration="staff" title="내 급여는 내 근무 탭에서 볼 수 있어요"
      description="이번 달 급여와 명세, 올해 받은 급여를 내 근무 탭에서 확인해요." ctaLabel="내 근무로 가기"
      onCtaPress={() => pager?.goToTab('work')} />
  </View>;
}

export function PayrollScreen({ active = true }: { active?: boolean }) {
  const { canManageStore, permissionsReady } = useAuth();
  if (!permissionsReady) return <LoadingSpinner fullScreen={false} />;
  return canManageStore ? <AdminPayroll active={active} /> : <StaffNotice />;
}

function AdminPayroll({ active }: { active: boolean }) {
  const pager = useContext(TabPagerContext);
  const today = kstDate();
  const currentMonth = today.slice(0, 7);
  const [localMonth, setLocalMonth] = useState(currentMonth);
  const yearMonth = pager?.selectedMonth ?? localMonth;
  const setYearMonth = pager?.setSelectedMonth ?? setLocalMonth;
  const month = Number(yearMonth.slice(5, 7));
  const isCurrentMonth = yearMonth === currentMonth;
  const { store, access, permissionRevision, user } = useAuth();

  const { employees: allEmployees, loading: empLoading, error: employeeError, refetch: refetchEmp, update, deactivate } = useEmployees(true, active);
  const employees = useMemo(() => allEmployees.filter(employee => employee.is_active !== false), [allEmployees]);
  const { payrolls, loading: payLoading, calculating, savingDeductions, refetch: refetchPay, calculate, recalculate, saveWork, error: payrollError, saveDeductions, remove: removePayroll } = usePayroll(yearMonth, active);
  const { map: histMap, loading: histLoading, error: histError, refetch: refetchHist } = useStoreWageHistory(store?.id, `${user?.id}:${permissionRevision}`, active);
  const workFailures = useAttendanceWorkFailures(yearMonth, active);
  const submissions = usePayrollSubmissions(yearMonth, undefined, active);
  const [refreshKey, setRefreshKey] = useState(0);
  const crew = useHomeWeekSchedule(active && isCurrentMonth, refreshKey);
  const revenue = useMonthRevenue(yearMonth, active);
  useRefreshOnReturn({ active, storeId: store?.id, domains: PAYROLL_SCREEN_DOMAINS });
  useConfirmLeave(savingDeductions !== null, { blockLeave: savingDeductions !== null });

  const workScope = `${user?.id}:${store?.id}:${yearMonth}:${permissionRevision}`;
  const workScopeRef = useRef(workScope);
  workScopeRef.current = workScope;
  const canChange = useCallback((employee: Employee) => access.is_owner || (employee.user_id !== user?.id && employee.id !== access.employee_id), [access.is_owner, access.employee_id, user?.id]);

  const [filter, setFilter] = useState<PeopleFilter>('all');
  const [personId, setPersonId] = useState<string | null>(null);
  const [personVisible, setPersonVisible] = useState(false);
  const [checkVisible, setCheckVisible] = useState(false);
  const [slipId, setSlipId] = useState<string | null>(null);
  const [work, setWork] = useState<{ employeeId: string; submission?: PayrollWorkSubmission } | null>(null);
  const [infoId, setInfoId] = useState<string | null>(null);
  const pending = useRef<Pending | null>(null);
  const checkVisibleRef = useRef(checkVisible);
  checkVisibleRef.current = checkVisible;
  function openPerson(id: string) { pending.current = null; setPersonId(id); setPersonVisible(true); }
  function openCheck() { pending.current = null; setCheckVisible(true); }
  useEffect(() => {
    setPersonVisible(false); setCheckVisible(false); setSlipId(null); setWork(null); setInfoId(null); pending.current = null;
  }, [workScope]);

  const monthPayrolls = useMemo(() => payrolls.filter(p => p.year_month === yearMonth && p.store_id === store?.id), [payrolls, yearMonth, store?.id]);
  const now = new Date();
  const laborInput = { employees, allEmployees, monthPayrolls, yearMonth, now, history: histLoading || histError ? null : histMap };
  const rows = buildLaborRows(laborInput);
  const totals = laborTotals(laborInput);
  const projected = projectedMonthEnd({ ...laborInput, crew: crew.data ?? null, today });
  const listLoading = empLoading || payLoading;
  // 급여 조건 이력 실패는 목록을 막지 않는다 — 정규직 금액만 '확인 필요'로 두고 요약 카드에서 다시 불러온다.
  const dataError = employeeError ?? payrollError ?? null;
  // 점장 화면은 사장님이 처리할 점장 본인 일(본인 명세·본인 정정)을 세지 않는다(권한 표 2026-12-03, 질문함 #22). 사장 화면은 매장 전체.
  const isOwnEmployeeId = (id: string) => {
    const employee = allEmployees.find(e => e.id === id);
    return employee ? !canChange(employee) : !access.is_owner && id === access.employee_id;
  };
  const checkItems = listLoading || dataError ? [] : payrollCheckItems(employees, monthPayrolls).filter(item => canChange(item.employee));
  const openSubmissions = submissions.loading || submissions.error ? 0
    : openSubmissionCount(submissions.rows.filter(row => !isOwnEmployeeId(row.employee_id)), monthPayrolls);
  const visibleFailures = workFailures.rows.filter(row => !isOwnEmployeeId(row.employee_id));
  const failureCount = workFailures.loading || workFailures.error ? 0 : visibleFailures.length;
  const checkCount = checkItems.length + openSubmissions + failureCount;
  const checkIncomplete = !!submissions.error || !!workFailures.error;
  const findEmployee = (id: string | null) => (id ? allEmployees.find(employee => employee.id === id) ?? null : null);
  const personRow = personId ? rows.find(row => row.employee.id === personId) ?? null : null;
  const slipEmployee = findEmployee(slipId);
  const workEmployee = findEmployee(work?.employeeId ?? null);
  const infoEmployee = findEmployee(infoId);

  const [refreshing, setRefreshing] = useState(false);
  async function onRefresh() {
    setRefreshing(true);
    setRefreshKey(value => value + 1);
    try { await Promise.all([refetchEmp(true), refetchPay(), refetchHist(), workFailures.refetch(), submissions.refetch(), revenue.allowed ? revenue.refetch() : null]); }
    finally { setRefreshing(false); }
  }
  function retryAll() { void Promise.all([refetchEmp(true), refetchPay(), refetchHist()]); }

  function changeMonth(offset: number) {
    const next = shiftMonth(yearMonth, offset);
    if (next > currentMonth) return;
    setYearMonth(next);
  }

  function runPending() {
    const next = pending.current;
    pending.current = null;
    if (!next || workScopeRef.current !== workScope) return;
    if (next.kind === 'wage') {
      router.push({ pathname: '/payroll/wage-condition', params: { storeId: store!.id, employeeId: next.employeeId, targetMonth: yearMonth, returnScope: pager?.returnScope ?? 'store' } });
      return;
    }
    if (next.kind === 'slip') setSlipId(next.employeeId);
    else if (next.kind === 'work') setWork({ employeeId: next.employeeId, submission: next.submission });
    else setInfoId(next.employeeId);
  }
  function closeThen(next: Pending, close: () => void) { pending.current = next; close(); }

  function onPersonAction(action: PersonAction) {
    if (!personId) return;
    const kind = action === 'wage' ? 'wage' : action;
    closeThen({ kind, employeeId: personId } as Pending, () => setPersonVisible(false));
  }
  function onCheckItem(item: CheckItem) {
    const kind = item.kind === 'joinedAt' ? 'info' : item.kind === 'missingRegular' ? 'slip' : 'work';
    if (!canChange(item.employee)) return;
    closeThen({ kind, employeeId: item.employee.id }, () => setCheckVisible(false));
  }

  function confirmDelete() {
    const employee = personRow?.employee;
    const payroll = personRow?.payroll;
    if (!employee || !payroll || !canChange(employee)) return;
    Alert.alert(`${employee.name}의 ${month}월 급여를 지울까요?`, '명세와 공제 기록이 지워져요. 출퇴근 기록은 남아요.', [
      { text: '취소', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: () => {
        animateListChange();
        removePayroll(payroll.id).catch(e => Alert.alert('지우지 못했어요', getErrorMessage(e, '다시 시도해 주세요.')));
      } },
    ]);
  }

  function calculateFor(employee: Employee) {
    if (!canChange(employee)) { Alert.alert('사장님 확인이 필요해요', '본인 급여는 사장님이 작성해요.'); return; }
    // 명세가 있으면 새로 만들지 않고 그 명세를 다시 계산한다(새로 넣기는 중복으로 실패). 정산된 명세는 풀린다고 먼저 묻는다.
    const payroll = monthPayrolls.find(p => p.employee_id === employee.id);
    const run = () => { (payroll ? recalculate(employee, payroll) : calculate(employee)).catch(e => Alert.alert('계산하지 못했어요', getErrorMessage(e, '다시 시도해 주세요.'))); };
    if (!payroll?.is_settled) { run(); return; }
    Alert.alert('다시 계산할까요?', '다시 계산하면 정산 완료가 풀려요. 급여 마감에서 다시 정산해 주세요.', [{ text: '닫기', style: 'cancel' }, { text: '다시 계산하기', onPress: run }]);
  }
  function saveFor(employeeId: string) {
    return (deductions: Parameters<typeof saveDeductions>[1]) => {
      const payroll = monthPayrolls.find(p => p.employee_id === employeeId);
      if (!payroll) return Promise.resolve();
      const scope = workScope;
      return saveDeductions(payroll, deductions)
        .then(() => { if (workScopeRef.current === scope) Alert.alert('공제를 저장했어요', '검토한 뒤 급여 마감에서 정산을 확정해 주세요.'); })
        .catch(e => { if (workScopeRef.current === scope) Alert.alert('저장하지 못했어요', getErrorMessage(e, '다시 시도해 주세요.')); throw e; });
    };
  }

  const workForm = workEmployee && store ? <WorkMinutesForm key={`${store.id}:${workEmployee.id}:${yearMonth}`} storeId={store.id} employee={workEmployee} yearMonth={yearMonth}
    payroll={monthPayrolls.find(p => p.employee_id === workEmployee.id)} submission={work?.submission} onDailyApplied={refetchPay}
    onClose={() => setWork(null)} onSave={(input, previous) => saveWork(workEmployee, input, previous)} /> : null;
  const settled = monthPayrolls.filter(p => p.is_settled).length;
  const monthLastDay = `${yearMonth}-${String(new Date(Number(yearMonth.slice(0, 4)), month, 0).getDate()).padStart(2, '0')}`;
  // 그 달 말일 뒤에 입사한 사람은 그 달 '작성 전'으로 세지 않는다.
  const partPending = rows.filter(row => row.isPart && !row.payroll && (!row.employee.joined_at || row.employee.joined_at <= monthLastDay)).length;
  const [histRetrying, setHistRetrying] = useState(false);
  function retryHistory() { setHistRetrying(true); void Promise.resolve(refetchHist()).finally(() => setHistRetrying(false)); }
  // 일용근로자·급여 마감 입구는 직원이 없어도 늘 둔다(일용근로자만 쓰는 매장, 퇴사자 명세만 남은 달).
  const showLinks = !listLoading;

  return <View style={styles.container}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}>
      <View style={styles.monthLine}>
        <Pressable onPress={() => changeMonth(-1)} style={styles.monthBtn} accessibilityRole="button" accessibilityLabel="이전 달">
          <AppIcon name="chevron-back" size={20} color={Colors.gray600} />
        </Pressable>
        <Text style={styles.monthText} accessibilityRole="header">{yearMonth.slice(0, 4) === currentMonth.slice(0, 4) ? `${month}월` : `${yearMonth.slice(0, 4)}년 ${month}월`}</Text>
        <Pressable onPress={() => changeMonth(1)} disabled={isCurrentMonth} style={styles.monthBtn} accessibilityRole="button" accessibilityLabel="다음 달" accessibilityState={{ disabled: isCurrentMonth }}>
          <AppIcon name="chevron-forward" size={20} color={isCurrentMonth ? Colors.gray300 : Colors.gray600} />
        </Pressable>
      </View>

      {!listLoading && !dataError && employees.length === 0 ? <View style={styles.emptyCard}>
        <EmptyState icon="people-outline" illustration="staff" title="아직 직원이 없어요"
          description="직원이 참여코드로 합류 신청하면 승인한 뒤 여기에서 급여를 관리해요." ctaLabel="참여코드 공유하기"
          onCtaPress={() => router.push('/settings/members')} />
      </View> : <>
        <LaborSummaryCard month={month} isCurrentMonth={isCurrentMonth} loading={listLoading || histLoading} error={!!dataError} onRetry={retryAll}
          totals={totals} projected={projected} revenue={revenue}
          partPending={partPending} historyError={!!histError} historyRetrying={histRetrying} onRetryHistory={retryHistory} />
        {!listLoading && !dataError && <CheckLine count={checkCount} incomplete={checkIncomplete} onPress={openCheck} />}
        <PeopleListCard rows={rows} filter={filter} onFilter={setFilter} yearMonth={yearMonth} isCurrentMonth={isCurrentMonth}
          loading={listLoading || histLoading} error={dataError} onRetry={retryAll} onOpen={row => openPerson(row.employee.id)} />
      </>}

      {showLinks && <View style={styles.links}>
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/payroll/settlement', params: { yearMonth } })} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
          <View style={styles.linkIcon}><AppIcon name="document-text-outline" size={18} color={Colors.gray600} /></View>
          <View style={styles.linkText}><Text style={styles.linkTitle}>{month}월 급여 마감</Text>
            <Text style={styles.linkSub}>{dataError || employees.length === 0 ? '정산 현황은 들어가서 확인해요' : `정산 완료 ${settled}/${employees.length}명`}</Text></View>
          <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/payroll/daily-laborers', params: { yearMonth } })} style={({ pressed }) => [styles.link, styles.linkBorder, pressed && styles.pressed]}>
          <View style={styles.linkIcon}><AppIcon name="calendar-outline" size={18} color={Colors.gray600} /></View>
          <View style={styles.linkText}><Text style={styles.linkTitle}>일용근로자 급여대장</Text><Text style={styles.linkSub}>하루씩 일한 사람</Text></View>
          <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
        </Pressable>
      </View>}
    </ScrollView>

    <PersonSheet row={personRow} visible={personVisible && !!personRow} yearMonth={yearMonth} isCurrentMonth={isCurrentMonth}
      canChange={personRow ? canChange(personRow.employee) : false}
      history={{ rows: personId ? histMap[personId] ?? [] : [], loading: histLoading, error: !!histError }}
      onAction={onPersonAction} onDelete={confirmDelete} onClose={() => setPersonVisible(false)} onDismiss={runPending} />

    <CheckSheet visible={checkVisible} items={checkItems} canChange={canChange} onItem={onCheckItem} onClose={() => setCheckVisible(false)} onDismiss={runPending}
      empty={checkCount === 0 && !checkIncomplete && !submissions.loading && !workFailures.loading}>
      <PayrollSubmissionReview key={`${store?.id}:${yearMonth}`} yearMonth={yearMonth} active={active && checkVisible}
        employees={employees} payrolls={monthPayrolls} onApply={async (employee, submission) => {
          if (!canChange(employee)) return;
          const scope = workScopeRef.current;
          await refetchPay();
          if (workScopeRef.current !== scope) return;
          // 기다리는 동안 시트를 직접 닫았으면 아무것도 열지 않는다(내려가는 시트 위 모달·다른 일로 넘어간 뒤 엉뚱한 창 방지).
          if (checkVisibleRef.current) closeThen({ kind: 'work', employeeId: employee.id, submission }, () => setCheckVisible(false));
        }} />
      <AttendanceWorkIssuesNotice rows={visibleFailures.map(row => ({
        id: `${row.employee_id}:${row.work_date}`, employeeId: row.employee_id, employeeName: row.employee_name,
        workDate: row.work_date, reason: attendanceWorkFailureReason(row.error_code),
        retryPunchId: row.retry_punch_id, retryUnknown: !!row.retry_punch_id && workFailures.isRetryUnknown(row.retry_punch_id),
      }))} loading={workFailures.loading} error={workFailures.error} onReload={() => { void workFailures.refetch(); }}
        hasMore={workFailures.hasMore} onMore={() => { void workFailures.loadMore(); }}
        limitReached={workFailures.limitReached} retryingId={workFailures.retryingId} retryMessage={workFailures.retryMessage}
        onRetry={id => { void workFailures.retry(id); }}
        onEmployee={id => closeThen({ kind: 'info', employeeId: id }, () => setCheckVisible(false))} />
    </CheckSheet>

    {slipEmployee && <PayrollSlipModal key={`${workScope}:${slipEmployee.id}`} visible onClose={() => { setSlipId(null); setWork(null); }}
      employee={slipEmployee} yearMonth={yearMonth} payroll={monthPayrolls.find(p => p.employee_id === slipEmployee.id)}
      canCalculate={canChange(slipEmployee) && !payLoading && !payrollError} isCalculating={calculating === slipEmployee.id}
      onCalculate={() => calculateFor(slipEmployee)}
      onWorkMinutes={canChange(slipEmployee) && !payLoading && !payrollError ? () => setWork({ employeeId: slipEmployee.id }) : undefined}
      canEditDeductions={canChange(slipEmployee) && !payLoading && !payrollError} isOwnRow={!canChange(slipEmployee)} isSavingDeductions={savingDeductions !== null} onSaveDeductions={saveFor(slipEmployee.id)}
      overlay={workForm} />}
    {!slipEmployee && workForm}

    {infoEmployee && <EmployeeInfoContainer key={infoEmployee.id} employee={infoEmployee} store={store}
      canDeactivate={canChange(infoEmployee)} contactOnly={!canChange(infoEmployee)} update={update} deactivate={deactivate}
      refresh={() => Promise.all([refetchEmp(true), refetchHist()])} onClose={() => setInfoId(null)} />}
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  scroll: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 112, gap: 12 },
  staff: { flex: 1, padding: 20, justifyContent: 'center' },
  monthLine: { flexDirection: 'row', alignItems: 'center', marginHorizontal: -8 },
  monthBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthText: { minWidth: 44, textAlign: 'center', fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  emptyCard: { backgroundColor: Colors.white, borderRadius: 20, padding: 20 },
  links: { backgroundColor: Colors.white, borderRadius: 20, paddingVertical: 6 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 8, paddingHorizontal: 20 },
  linkBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  pressed: { backgroundColor: Colors.gray50 },
  linkIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  linkText: { flex: 1, minWidth: 0 },
  linkTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  linkSub: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
});

/** 더보기 바로가기 화면(상단 바 '매장 › 인건비'). */
export default function PayrollScreenRoute() {
  return <SectionShell title="인건비"><PayrollScreen /></SectionShell>;
}
