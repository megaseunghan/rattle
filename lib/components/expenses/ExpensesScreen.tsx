/* design-system: DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 비용 S06 v2 — 매입과 같은 틀(달력 먼저, 날짜를 눌러 하루 시트에서 추가).
 * 위 요약은 이미 나간 비용 + '· n원 더 나갈 예정', 달력의 점선 칸은 매달 나가는 고정비 예정일. 아래 '분류별' 카드 네 장.
 * 적기·고치기(고정비 포함)는 사장·점장·정규직, 손익을 공유받은 파트타이머는 보기만(권한 표 ③ 2026-12-03, 서버 can_write_store_sales). */
import { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../../../constants/colors';
import { CardStyle } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { useAuth } from '../../contexts/AuthContext';
import { useTabPager } from '../../contexts/TabPagerContext';
import { canGoNextMonth, formatMonthLabel, formatWon, kstDate, shiftMonth, type CalendarDay } from '../../calendar/monthGrid';
import type { ExpenseEntry } from '../../expenses/expenseMonth';
import { useExpenseLedger } from '../../hooks/useExpenseLedger';
import { useRecurringFixedExpenses } from '../../hooks/useRecurringFixedExpenses';
import { useStorePermissions } from '../../hooks/useStorePermissions';
import { idleRulesOf } from '../../expenses/expenseMonth';
import { useRefreshOnReturn } from '../../query/useRefreshOnReturn';
import { AmountCalendar } from '../ledger/AmountCalendar';
import { LedgerDaySheet } from '../ledger/LedgerDaySheet';
import { LedgerGroupedList } from '../ledger/LedgerGroupedList';
import { LedgerMonthBar } from '../ledger/LedgerMonthBar';
import { LedgerNote } from '../ledger/LedgerNote';
import { LedgerRow } from '../ledger/LedgerRow';
import { LedgerSummaryCard, type LedgerSummaryState } from '../ledger/LedgerSummaryCard';
import { InlineToast } from '../purchase/PurchaseUi';
import { ExpenseCategoryCards } from './ExpenseCategoryCards';
import { ExpenseEditorSheet, type ExpenseEditorHandle } from './ExpenseEditorSheet';

type LedgerTab = 'calendar' | 'list';
const TABS = [{ key: 'calendar', label: '달력' }, { key: 'list', label: '목록' }] as const;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const EXPENSE_SCREEN_DOMAINS = ['expenses'] as const;
const TOAST_MS = 1800;
/** 손익을 공유받은 파트타이머: 보기만(권한 표 ③ 2026-12-03). */
const READ_ONLY_NOTE = '비용은 사장·점장·직원이 적어요. 여기서는 보기만 해요.';

export function ExpensesScreen({ active = true }: { active?: boolean }) {
  const { store } = useAuth();
  const { canWriteLedger: canWrite, permissionsReady } = useStorePermissions();
  // 권한을 확인하는 동안에는 '보기만' 안내를 띄우지 않는다(쓸 수 있는 사람에게 잠깐 보였다 사라지지 않게).
  const showReadOnly = permissionsReady && !canWrite;
  const { selectedMonth, setSelectedMonth, viewState, setViewState } = useTabPager();
  const today = kstDate();
  const month = MONTH.test(selectedMonth) ? selectedMonth : today.slice(0, 7);
  const [tab, setTabLocal] = useState<LedgerTab>(viewState?.['expense.view'] === 'list' ? 'list' : 'calendar');
  const setTab = useCallback((next: LedgerTab) => { setTabLocal(next); setViewState?.('expense.view', next); }, [setViewState]);
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const editor = useRef<ExpenseEditorHandle>(null);
  // 하루 시트를 닫으며 다른 시트(비용 적기·고치기)를 열 때는 하루 시트가 완전히 내려간 뒤에 연다(iOS는 닫히는 중인 모달 위에 새 모달을 띄우지 못한다).
  const dayOpen = useRef(false);
  dayOpen.current = openDate !== null;
  const afterDayClose = useRef<(() => void) | null>(null);
  const closeDayThen = useCallback((next: () => void) => {
    if (!dayOpen.current) { next(); return; }
    afterDayClose.current = next;
    setOpenDate(null);
  }, []);
  const onDayDismiss = useCallback(() => {
    const next = afterDayClose.current;
    afterDayClose.current = null;
    next?.();
  }, []);

  useRefreshOnReturn({ active, storeId: store?.id, domains: EXPENSE_SCREEN_DOMAINS });
  const openEntry = useCallback((entry: ExpenseEntry) => closeDayThen(() => editor.current?.openEntry(entry)), [closeDayThen]);
  const ledger = useExpenseLedger({ month, today, active, canWrite, onOpenEntry: openEntry });
  const recurring = useRecurringFixedExpenses(month);
  const idleRules = useMemo(() => (canWrite ? idleRulesOf(recurring.data, ledger.expenses.expenses, month) : []), [canWrite, recurring.data, ledger.expenses.expenses, month]);
  const legacyCarried = useMemo(() => ledger.undated.filter(entry => entry.kind === 'carried' && entry.expense).map(entry => entry.expense!), [ledger.undated]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  function changeMonth(next: string) {
    if (next > today.slice(0, 7)) return;
    afterDayClose.current = null;
    setOpenDate(null);
    setSelectedMonth(next);
  }
  async function onRefresh() {
    setRefreshing(true);
    try { await Promise.all([ledger.refetchAll(), ...(canWrite ? [recurring.refetch()] : [])]); } finally { setRefreshing(false); }
  }
  const retry = useCallback(() => { void ledger.refetch(); }, [ledger.refetch]);
  const describe = useCallback((day: CalendarDay) => {
    const amount = ledger.calendar.amounts.get(day.date);
    const scheduled = ledger.calendar.scheduledDays.has(day.date);
    return `${Number(day.date.slice(5, 7))}월 ${day.day}일${day.isToday ? ' 오늘' : ''}${amount ? ` 비용 ${amount}${scheduled ? ' 예정' : ''}` : ' 기록 없음'}`;
  }, [ledger.calendar]);

  const summary = summaryState(ledger.summary, retry);
  const sheet = openDate ? ledger.dayRows(openDate) : { rows: [], total: 0, scheduledOnly: false };
  const showBody = ledger.summary.kind !== 'error';
  const firstAddDay = month === today.slice(0, 7) ? today : `${month}-01`;

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right']}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void onRefresh(); }} tintColor={Colors.primary} />}>
        <LedgerMonthBar monthLabel={formatMonthLabel(month, today)} canNext={canGoNextMonth(month, today)}
          onPrev={() => changeMonth(shiftMonth(month, -1))} onNext={() => changeMonth(shiftMonth(month, 1))} tabs={TABS} activeTab={tab} onTab={setTab} />
        <LedgerSummaryCard title={ledger.title} state={summary} bars={{ items: ledger.bars, onSelect: changeMonth }} />
        {showReadOnly && <LedgerNote text={READ_ONLY_NOTE} />}
        {showBody && (tab === 'calendar'
          ? <>
            <AmountCalendar month={month} today={today} amounts={ledger.calendar.amounts} dashed={ledger.calendar.scheduledDays}
              openFuture={ledger.calendar.scheduledDays} loading={ledger.loading}
              legend={ledger.calendar.scheduledDays.size > 0 ? '매달 나가는 고정비 예정' : undefined}
              describe={describe} onSelect={setOpenDate} testID="expense-calendar" />
            {ledger.empty && canWrite && <LedgerNote text="날짜를 눌러 비용을 추가해요" />}
          </>
          : ledger.groups.length === 0 && !ledger.loading
            ? <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{Number(month.slice(5, 7))}월에 적은 비용이 아직 없어요</Text>
              {canWrite && <Text style={styles.emptyBody}>달력에서 날짜를 눌러 추가해요.</Text>}
            </View>
            : <LedgerGroupedList key={month} groups={ledger.groups} today={today} loading={ledger.loading} />)}
        {showBody && tab === 'list' && ledger.undated.length > 0 && <View style={styles.undated}>
          <Text style={styles.undatedHead}>날짜 없이 이 달에 들어간 비용</Text>
          {ledger.undated.map((entry, index) => <LedgerRow key={entry.key} item={ledger.rowItem(entry, false)} divider={index > 0} />)}
        </View>}
        {showBody && <ExpenseCategoryCards groups={ledger.categoryGroups} loading={ledger.loading} month={month} canWrite={canWrite}
          rowItem={ledger.rowItem} idleRules={idleRules} onOpenRule={ruleId => editor.current?.openRule(ruleId)} onAdd={category => editor.current?.openAdd(firstAddDay, category)}
          onCopyCarried={legacyCarried.length > 0 ? () => editor.current?.openCopy() : undefined} />}
      </ScrollView>
      <LedgerDaySheet date={openDate} today={today} rows={sheet.rows} total={sheet.total} scheduledOnly={sheet.scheduledOnly} what="비용"
        blockedReason={!canWrite ? READ_ONLY_NOTE : ledger.loading ? '비용을 불러오는 중이에요.' : null}
        onAdd={date => closeDayThen(() => editor.current?.openAdd(date))}
        onClose={() => { afterDayClose.current = null; setOpenDate(null); }} onDismiss={onDayDismiss} />
      <ExpenseEditorSheet ref={editor} yearMonth={month} today={today} canWrite={canWrite} ledger={ledger.expenses} recurring={recurring} legacyCarried={legacyCarried}
        onChanged={ledger.refetchAll} onSaved={showToast} />
      <InlineToast message={toast ?? ''} bottom={24} />
    </SafeAreaView>
  );
}

function summaryState(summary: ReturnType<typeof useExpenseLedger>['summary'], retry: () => void): LedgerSummaryState {
  if (summary.kind === 'loading') return { kind: 'loading', rows: [] };
  if (summary.kind === 'error') return { kind: 'error', title: '비용을 불러오지 못했어요', body: '금액을 확인할 수 없어 합계를 비워 두었어요.', onRetry: retry };
  return { kind: 'ready', amount: summary.amount, comparison: summary.comparison, rows: [],
    suffix: summary.scheduled > 0 ? `${formatWon(summary.scheduled)} 더 나갈 예정` : undefined };
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  scroll: { paddingHorizontal: 16, paddingTop: 0, paddingBottom: 48, gap: 12 },
  empty: { ...CardStyle, paddingHorizontal: 20, paddingVertical: 20, gap: 4 },
  emptyTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray700 },
  emptyBody: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500 },
  undated: { ...CardStyle, paddingHorizontal: 20, paddingVertical: 12 },
  undatedHead: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500, minHeight: 28 },
});
