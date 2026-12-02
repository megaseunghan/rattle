/**
 * 매입 달력 화면(S06 v2)이 그릴 값. 이번 달·지난달·지지난달 매입을 받아(각 5분 재사용) 요약·세 달 막대·달력·목록·카테고리 줄을 만든다.
 * 카테고리·거래처 거르기는 달력·목록에만 걸고, 위 요약·세 달 막대·카테고리별 카드는 늘 전체 기준이다(시안 v2).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Purchase } from '../../types';
import { formatCompactWon, formatWon, shiftMonth } from '../calendar/monthGrid';
import { buildMonthBars, compareSpend, comparisonDay, dailyTotals, summaryTitle, type MonthBar } from '../ledger/spendMonth';
import {
  categoryAmountsOf, categoryRows, filterPurchases, hasPurchaseFilter, purchaseIconOf,
  purchasesUpToDay, purchaseSubline, purchaseTotalUpToDay, suppliersOf, type CategoryRow, type PurchaseFilter,
} from '../purchases/purchaseMonth';
import type { MonthComparison } from '../sales/salesMonth';
import type { LedgerRowItem } from '../components/ledger/LedgerRow';
import type { LedgerDayGroup } from '../components/ledger/LedgerGroupedList';
import { usePurchases } from './usePurchases';

type PurchaseQuery = ReturnType<typeof usePurchases>;

export type PurchaseSummary =
  | { kind: 'loading' }
  | { kind: 'error'; stale: boolean }
  | { kind: 'ready'; amount: number; comparison: MonthComparison | null };

export interface PurchaseLedgerInput {
  month: string;
  today: string;
  active: boolean;
  categories: readonly string[];
  categoriesLoading: boolean;
  /** 저장된 거래처 거르기(화면 상태 기억) */
  supplier: string | null;
  onSupplierReset: () => void;
  onOpenPurchase: (id: string) => void;
}

/** 지난달을 모르면(조회 전·실패) null. 다시 받다 실패해도 이전 목록이 있으면 그 값을 쓰지 않는다(확정 아님). */
function knownRows(query: PurchaseQuery): Purchase[] | null {
  return query.loaded && !query.error ? query.purchases : null;
}

function rowItem(purchase: Purchase, category: string | null, onOpen: (id: string) => void): LedgerRowItem {
  const sub = purchaseSubline(purchase, category);
  const iconCategory = category ?? Object.keys(categoryAmountsOf(purchase))[0] ?? purchase.category;
  const title = purchase.supplier?.trim() || '거래처 없음';
  return { key: purchase.id, title, sub, amount: formatWon(purchase.amount), icon: purchaseIconOf(iconCategory),
    accessibilityLabel: `${title}, ${sub}, ${formatWon(purchase.amount)}, 상세 보기`, onPress: () => onOpen(purchase.id) };
}

export function usePurchaseLedger(input: PurchaseLedgerInput) {
  const { month, today, active, categories, categoriesLoading, supplier, onSupplierReset, onOpenPurchase } = input;
  const current = usePurchases(month, active);
  const previous = usePurchases(shiftMonth(month, -1), active);
  const older = usePurchases(shiftMonth(month, -2), active);
  const [category, setCategory] = useState<string | null>(null);
  // 해제 알림은 해제한 달에만 보인다(달을 바꾸며 해제해도 같은 그리기에서 지워지지 않게 달로 기억한다).
  const [noticeMonth, setNoticeMonth] = useState<string | null>(null);
  const supplierNotice = noticeMonth === month;
  const filter: PurchaseFilter = useMemo(() => ({ category, supplier }), [category, supplier]);
  const day = comparisonDay(month, today);

  // 고른 달에 없는 거래처·카테고리면 거르기를 풀고(거래처는 알린다). 예전 화면과 같은 규칙.
  const settled = current.loaded && !current.loading && !current.error;
  const suppliers = useMemo(() => suppliersOf(current.purchases), [current.purchases]);
  useEffect(() => {
    if (!settled || supplier === null || suppliers.includes(supplier)) return;
    onSupplierReset();
    setNoticeMonth(month);
  }, [settled, supplier, suppliers, onSupplierReset, month]);
  const knownCategories = useMemo(() => [...new Set([...categories, ...current.purchases.flatMap(p => Object.keys(categoryAmountsOf(p)))])],
    [categories, current.purchases]);
  // 카테고리 목록을 받는 중에는 풀지 않는다(예전 화면처럼 목록이 정해진 뒤에 판단).
  useEffect(() => {
    if (settled && !categoriesLoading && category !== null && !knownCategories.includes(category)) setCategory(null);
  }, [settled, categoriesLoading, category, knownCategories]);

  const hasContent = current.loaded;
  const filtered = useMemo(() => filterPurchases(current.purchases, filter), [current.purchases, filter]);
  const amounts = useMemo(() => new Map([...dailyTotals(filtered.map(p => ({ date: p.date, amount: p.amount })))]
    .map(([date, total]) => [date, formatCompactWon(total)])), [filtered]);

  const previousRows = knownRows(previous);
  const olderRows = knownRows(older);
  const summary: PurchaseSummary = useMemo(() => {
    if (current.error) return { kind: 'error', stale: current.loaded };
    if (!current.loaded) return { kind: 'loading' };
    const amount = purchaseTotalUpToDay(current.purchases, null);
    const prevTotal = previousRows ? purchaseTotalUpToDay(previousRows, day) : null;
    return { kind: 'ready', amount, comparison: compareSpend(amount, prevTotal, month, today, '매입') };
  }, [current.error, current.loaded, current.purchases, previousRows, day, month, today]);

  const bars: MonthBar[] = useMemo(() => buildMonthBars(month, [
    olderRows ? purchaseTotalUpToDay(olderRows, day) : null,
    previousRows ? purchaseTotalUpToDay(previousRows, day) : null,
    current.loaded && !current.error ? purchaseTotalUpToDay(current.purchases, null) : null,
  ]), [month, olderRows, previousRows, current.loaded, current.error, current.purchases, day]);

  const groups: LedgerDayGroup[] = useMemo(() => {
    const byDate = new Map<string, Purchase[]>();
    for (const purchase of filtered) byDate.set(purchase.date, [...(byDate.get(purchase.date) ?? []), purchase]);
    return [...byDate.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([date, rows]) => ({
      date, total: rows.reduce((sum, row) => sum + row.amount, 0), rows: rows.map(row => rowItem(row, category, onOpenPurchase)),
    }));
  }, [filtered, category, onOpenPurchase]);

  /** 하루 시트는 달력 칸과 같은 기준(거르기 적용)으로 보인다. */
  const dayRows = useCallback((date: string): { rows: LedgerRowItem[]; total: number } => {
    const rows = filtered.filter(purchase => purchase.date === date);
    return { rows: rows.map(row => rowItem(row, category, onOpenPurchase)), total: rows.reduce((sum, row) => sum + row.amount, 0) };
  }, [filtered, category, onOpenPurchase]);

  const categoryList: CategoryRow[] | null = useMemo(() => {
    if (!current.loaded || current.error) return null;
    return categoryRows(current.purchases, previousRows ? purchasesUpToDay(previousRows, day) : null, categories, month, today);
  }, [current.loaded, current.error, current.purchases, previousRows, day, categories, month, today]);

  const refetchAll = useCallback(async () => {
    await Promise.all([current.refetch(), previous.refetch(), older.refetch()]);
  }, [current.refetch, previous.refetch, older.refetch]);

  return {
    title: summaryTitle(month, today, '매입'), summary, bars, amounts, groups, dayRows, categoryList,
    filter, setCategory, hasFilter: hasPurchaseFilter(filter), suppliers, supplierNotice, dismissSupplierNotice: () => setNoticeMonth(null),
    loading: !hasContent && !current.error, loaded: current.loaded, error: current.error, empty: current.loaded && current.purchases.length === 0,
    refetch: current.refetch, refetchAll,
  };
}
