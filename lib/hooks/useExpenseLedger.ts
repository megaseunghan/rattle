/**
 * 비용 달력 화면(S06 v2)이 그릴 값. 이번 달·지난달·지지난달의 비용과 고정비 발생분을 받아(각 5분 재사용)
 * 요약·세 달 막대·달력·목록·분류별 카드를 만든다. 고정비 발생분을 못 받으면 합계를 확정하지 않는다(0원·부분 합계로 보이지 않게).
 */
import { useCallback, useMemo } from 'react';
import { formatCompactWon, formatWon, shiftMonth } from '../calendar/monthGrid';
import { buildMonthBars, compareSpend, comparisonDay, summaryTitle, type MonthBar } from '../ledger/spendMonth';
import {
  buildExpenseEntries, expenseCalendar, expenseGroups, expenseIconOf, expenseSubline, scheduledTotal, spentUpToDay,
  type ExpenseEntry, type ExpenseGroup,
} from '../expenses/expenseMonth';
import type { MonthComparison } from '../sales/salesMonth';
import type { LedgerRowItem } from '../components/ledger/LedgerRow';
import type { LedgerDayGroup } from '../components/ledger/LedgerGroupedList';
import { useExpenses } from './useExpenses';
import { useFixedExpenseSchedule } from './useFixedExpenseSchedule';

export type ExpenseSummary =
  | { kind: 'loading' }
  | { kind: 'error'; stale: boolean }
  | { kind: 'ready'; amount: number; scheduled: number; comparison: MonthComparison | null };

function useMonthEntries(month: string, today: string, active: boolean) {
  const expenses = useExpenses(month, active);
  const schedule = useFixedExpenseSchedule(month, active);
  const ready = !expenses.loading && !expenses.error && !!schedule.data && !schedule.error;
  const entries = useMemo(() => (ready && schedule.data
    ? buildExpenseEntries({ month, today, expenses: expenses.expenses, carried: expenses.carriedFixedExpenses, schedule: schedule.data })
    : null), [ready, month, today, expenses.expenses, expenses.carriedFixedExpenses, schedule.data]);
  const refetch = useCallback(async () => { await Promise.all([expenses.refetch(), schedule.refetch()]); }, [expenses.refetch, schedule.refetch]);
  return {
    entries, refetch, expenses,
    loading: expenses.loading || schedule.loading,
    error: expenses.error ?? schedule.error,
  };
}

export interface ExpenseLedgerInput {
  month: string;
  today: string;
  active: boolean;
  isAdmin: boolean;
  /** 줄을 누름(고칠 수 있는 줄만 넘어온다) */
  onOpenEntry: (entry: ExpenseEntry) => void;
}

export function useExpenseLedger({ month, today, active, isAdmin, onOpenEntry }: ExpenseLedgerInput) {
  const current = useMonthEntries(month, today, active);
  const previous = useMonthEntries(shiftMonth(month, -1), today, active);
  const older = useMonthEntries(shiftMonth(month, -2), today, active);
  const day = comparisonDay(month, today);
  const entries = current.entries;

  const rowItem = useCallback((entry: ExpenseEntry, grouped: boolean): LedgerRowItem => {
    const editable = entry.kind !== 'recurring' ? (entry.category !== '고정비' || isAdmin) : isAdmin;
    const sub = expenseSubline(entry, grouped);
    const amount = entry.scheduled ? `${formatWon(entry.amount)} 예정` : formatWon(entry.amount);
    return { key: entry.key, title: entry.name, sub, amount, scheduled: entry.scheduled, icon: grouped ? undefined : expenseIconOf(entry.category),
      accessibilityLabel: `${entry.name}, ${sub}, ${amount}${editable ? ', 고치기' : ''}`, onPress: editable ? () => onOpenEntry(entry) : undefined };
  }, [isAdmin, onOpenEntry]);

  const summary: ExpenseSummary = useMemo(() => {
    if (current.error) return { kind: 'error', stale: !!entries };
    if (!entries) return { kind: 'loading' };
    const amount = spentUpToDay(entries, null);
    const prev = previous.entries ? spentUpToDay(previous.entries, day) : null;
    return { kind: 'ready', amount, scheduled: scheduledTotal(entries), comparison: compareSpend(amount, prev, month, today, '비용') };
  }, [current.error, entries, previous.entries, day, month, today]);

  const bars: MonthBar[] = useMemo(() => buildMonthBars(month, [
    older.entries ? spentUpToDay(older.entries, day) : null,
    previous.entries ? spentUpToDay(previous.entries, day) : null,
    entries ? spentUpToDay(entries, null) : null,
  ]), [month, older.entries, previous.entries, entries, day]);

  const calendar = useMemo(() => {
    const { totals, scheduledDays } = expenseCalendar(entries ?? []);
    return { amounts: new Map([...totals].map(([date, total]) => [date, formatCompactWon(total)])), scheduledDays };
  }, [entries]);

  const groups: LedgerDayGroup[] = useMemo(() => {
    const byDate = new Map<string, ExpenseEntry[]>();
    for (const entry of entries ?? []) {
      if (!entry.date || entry.scheduled) continue;
      byDate.set(entry.date, [...(byDate.get(entry.date) ?? []), entry]);
    }
    return [...byDate.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([date, rows]) => ({
      date, total: rows.reduce((sum, row) => sum + row.amount, 0), rows: rows.map(row => rowItem(row, false)),
    }));
  }, [entries, rowItem]);

  /** 날짜를 모르는 비용(예전 월 단위 기록·이월 고정비)은 달력·날짜 목록에 없으므로 따로 보인다. */
  const undated = useMemo(() => (entries ?? []).filter(entry => !entry.date), [entries]);

  const dayRows = useCallback((date: string) => {
    const rows = (entries ?? []).filter(entry => entry.date === date);
    return { rows: rows.map(row => rowItem(row, false)), total: rows.reduce((sum, row) => sum + row.amount, 0),
      scheduledOnly: rows.length > 0 && rows.every(row => row.scheduled) };
  }, [entries, rowItem]);

  const categoryGroups: ExpenseGroup[] | null = useMemo(() => (entries ? expenseGroups(entries, previous.entries, day, month, today) : null),
    [entries, previous.entries, day, month, today]);

  const refetchAll = useCallback(async () => { await Promise.all([current.refetch(), previous.refetch(), older.refetch()]); },
    [current.refetch, previous.refetch, older.refetch]);

  return {
    title: summaryTitle(month, today, '비용'), summary, bars, calendar, groups, undated, dayRows, categoryGroups, rowItem,
    loading: !entries && !current.error, error: current.error, empty: !!entries && entries.length === 0,
    expenses: current.expenses, refetch: current.refetch, refetchAll,
  };
}
