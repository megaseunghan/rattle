/**
 * 직접 입력 매장의 매출 본문(S25 B안): 이번 달 매출 카드 → 달력(또는 목록) → 날짜를 누르면 하루 시트.
 * 조회 실패는 0원 대신 안내, 다시 받다가 실패하면 이전 내역은 보이되 합계는 미확정, 삭제 결과를 모르면 다시 불러올 때까지 삭제를 막는다.
 */
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { formatCompactWon, formatDayLabel, formatWon, type CalendarDay } from '../../calendar/monthGrid';
import type { ManualSaleRemoveResult } from '../../hooks/useManualSales';
import { useManualSaleSave, type ManualSaleSaveInput, type ManualSaleSaveResult } from '../../hooks/useManualSaleSave';
import {
  BEST_LEGEND, bestSalesDates,
  compareMonths, emptyPastDates, manualSaleTotal, paymentShareChips, rowsUpToSameDay, summarizeManualSales,
} from '../../sales/salesMonth';
import { getErrorMessage } from '../../utils/error';
import type { ManualSale } from '../../../types';
import { AmountCalendar } from '../ledger/AmountCalendar';
import { LedgerDayList, type LedgerDayItem, type LedgerSort } from '../ledger/LedgerDayList';
import { LedgerNote } from '../ledger/LedgerNote';
import { LedgerSummaryCard, type LedgerSummaryState } from '../ledger/LedgerSummaryCard';
import { ManualSaleDaySheet } from './ManualSaleDaySheet';

/** useManualSales 결과 중 화면이 쓰는 부분 */
export interface ManualSalesData {
  sales: ManualSale[];
  loading?: boolean;
  ready?: boolean;
  refreshing?: boolean;
  error?: string | null;
  actionError?: string | null;
  removingId?: string | null;
  refetch: () => Promise<void>;
  remove?: (id: string) => Promise<ManualSaleRemoveResult>;
}

export interface ManualSalesViewProps {
  storeId: string;
  month: string;
  today: string;
  /** 매장을 만든 날(한국 날짜). 그 전 날은 비어 있는 날로 보지 않는다. */
  firstDate: string | null;
  tab: 'calendar' | 'list';
  sort: LedgerSort;
  onToggleSort: () => void;
  canEdit: boolean;
  current: ManualSalesData;
  previous: ManualSalesData;
  onToast: (message: string) => void;
}

const NO_DATES: ReadonlySet<string> = new Set();

export function ManualSalesView(props: ManualSalesViewProps) {
  const { storeId, month, today, current, canEdit, onToast } = props;
  const [openDate, setOpenDate] = useState<string | null>(null);
  const { save, saving } = useManualSaleSave();
  const byDate = useMemo(() => new Map(current.sales.map(row => [row.date, row])), [current.sales]);
  const hasStaleRows = !!current.error && current.sales.length > 0;
  const showContent = !!current.ready || hasStaleRows;
  const gaps = useMemo(() => showContent ? emptyPastDates(month, new Set(byDate.keys()), today, props.firstDate) : [],
    [showContent, month, byDate, today, props.firstDate]);
  const amounts = useMemo(() => new Map([...byDate].map(([date, row]) => [date, formatCompactWon(manualSaleTotal(row))])), [byDate]);
  // 다시 받기에 실패해 마지막으로 받은 내역만 보일 때는 최고 날을 단정하지 않는다.
  const best = useMemo(() => (current.error ? NO_DATES : bestSalesDates([...byDate].map(([date, row]) => ({ date, amount: manualSaleTotal(row) })))),
    [byDate, current.error]);
  const deleteLocked = !!current.refreshing || !!current.error || !!current.actionError || !!current.removingId || !current.ready;
  const reload = useCallback(() => { void current.refetch(); }, [current.refetch]);
  const openToday = useCallback(() => setOpenDate(today), [today]);
  const summary = useSummaryState(props, reload, openToday);
  const handleSave = useCallback(async (input: ManualSaleSaveInput): Promise<ManualSaleSaveResult> => {
    const result = await save(input);
    if (result.kind === 'saved') {
      setOpenDate(null);
      const label = `${Number(input.date.slice(5, 7))}월 ${Number(input.date.slice(8, 10))}일`;
      onToast(result.refreshFailed ? `${label} 매출을 저장했어요. 목록을 다시 불러와 확인해 주세요.` : `${label} 매출을 저장했어요`);
      if (result.refreshFailed) reload();
    }
    return result;
  }, [save, onToast, reload]);
  const handleDelete = useCallback(async (row: ManualSale) => {
    if (!current.remove) return;
    const label = `${Number(row.date.slice(5, 7))}월 ${Number(row.date.slice(8, 10))}일`;
    let result: ManualSaleRemoveResult;
    try { result = await current.remove(row.id); } catch (error) { onToast(getErrorMessage(error)); return; }
    if (result === 'deleted') { setOpenDate(null); onToast(`${label} 매출을 삭제했어요`); }
    else if (result === 'uncertain') setOpenDate(null);
    else onToast('지금은 삭제할 수 없어요. 목록을 다시 불러온 뒤 해 주세요.');
  }, [current.remove, onToast]);

  const describe = useCallback((day: CalendarDay) => {
    const row = byDate.get(day.date);
    const head = `${Number(day.date.slice(5, 7))}월 ${day.day}일${day.isToday ? ' 오늘' : ''}`;
    if (row) return `${head} 매출 ${formatWon(manualSaleTotal(row))}${best.has(day.date) ? ', 이 달 최고 매출' : ''}`;
    return gaps.includes(day.date) ? `${head} 매출 비어 있음` : head;
  }, [byDate, gaps, best]);

  const listItems = useMemo<LedgerDayItem[]>(() => {
    const dates = [...new Set([...byDate.keys(), ...gaps])].sort();
    if (props.sort === 'new') dates.reverse();
    return dates.map(date => {
      const row = byDate.get(date);
      const label = formatDayLabel(date);
      if (!row) {
        return { key: date, title: `${label} · ${canEdit ? '비어 있어요' : '아직 입력 전이에요'}`, muted: true,
          actionText: canEdit ? '입력하기' : undefined, accessibilityLabel: `${label} 매출 비어 있음`, onPress: () => setOpenDate(date) };
      }
      const parts = [`카드 ${formatWon(Number(row.card_amount))}`, `현금 ${formatWon(Number(row.cash_amount))}`];
      if (Number(row.discount_amount) > 0) parts.push(`할인 ${formatWon(Number(row.discount_amount))}`);
      return { key: date, title: label, sub: parts.join(' · '), memo: row.memo, amount: formatWon(manualSaleTotal(row)), chevron: 'down',
        accessibilityLabel: `${label} 매출 ${formatWon(manualSaleTotal(row))}, ${parts.join(', ')}`, onPress: () => setOpenDate(date) };
    });
  }, [byDate, gaps, props.sort, canEdit]);

  return <View style={{ gap: 12 }} testID="manual-sales">
    <LedgerSummaryCard title={`${Number(month.slice(5, 7))}월 매출`} state={summary} />
    {current.actionError && <LedgerNote text={current.actionError} actionLabel="다시 불러오기" onAction={reload} busy={current.refreshing} />}
    {hasStaleRows && <LedgerNote text="마지막으로 받은 내역이에요. 다시 불러와 확인해 주세요." actionLabel="다시 불러오기" onAction={reload} busy={current.refreshing} />}
    {props.tab === 'calendar'
      ? (current.error && !hasStaleRows ? null : <AmountCalendar month={month} today={today} amounts={amounts} dashed={new Set(gaps)} best={best}
        loading={!showContent} legend={gaps.length ? '점선은 매출이 비어 있는 날이에요' : undefined} bestLegend={BEST_LEGEND} describe={describe} onSelect={setOpenDate} testID="sales-calendar" />)
      : (!showContent ? (current.error ? null : <LedgerDayList items={[]} sort={props.sort} onToggleSort={props.onToggleSort} loading />)
        : byDate.size > 0 && <LedgerDayList items={listItems} sort={props.sort} onToggleSort={props.onToggleSort} loading={false} />)}
    <ManualSaleDaySheet storeId={storeId} date={openDate} today={today} row={openDate ? byDate.get(openDate) ?? null : null}
      canEdit={canEdit} saving={saving} deleting={!!current.removingId} deleteLocked={deleteLocked}
      onSave={handleSave} onDelete={row => { void handleDelete(row); }} onReload={reload} onClose={() => setOpenDate(null)} />
  </View>;
}

function useSummaryState(props: ManualSalesViewProps, retry: () => void, openToday: () => void): LedgerSummaryState {
  const { current, previous, month, today, canEdit } = props;
  return useMemo<LedgerSummaryState>(() => {
    if (current.actionError) return { kind: 'error', title: '삭제 결과를 확인하지 못했어요', body: '다시 불러와 실제 내역을 확인해 주세요.', onRetry: retry };
    if (current.error) return { kind: 'error', title: '매출을 불러오지 못했어요', body: '인터넷 연결을 확인하고 다시 해 주세요.', onRetry: retry };
    if (!current.ready) return { kind: 'loading', rows: ['카드', '현금', '할인'] };
    if (current.sales.length === 0) {
      const isCurrentMonth = month === today.slice(0, 7);
      return { kind: 'empty', title: `${Number(month.slice(5, 7))}월에 입력한 매출이 없어요`,
        body: canEdit ? '달력에서 날짜를 눌러 입력해요.' : '매장에서 입력하면 여기에 보여요.',
        ...(canEdit && isCurrentMonth ? { actionLabel: '매출 입력하기', onAction: openToday } : {}) };
    }
    const totals = summarizeManualSales(current.sales);
    const inProgress = month === today.slice(0, 7);
    const previousKnown = !!previous.ready && !previous.error;
    const previousRows = previousKnown ? rowsUpToSameDay(previous.sales, month, today) : [];
    const previousTotals = summarizeManualSales(previousRows);
    const chips = paymentShareChips(totals.card, totals.cash);
    return {
      kind: 'ready', amount: totals.total,
      comparison: compareMonths(totals.total, previousKnown ? previousTotals.total : null, previousTotals.days, inProgress),
      rows: [
        { label: '카드', chip: chips.card, value: formatWon(totals.card) },
        { label: '현금', chip: chips.cash, value: formatWon(totals.cash) },
        { label: '할인', value: totals.discount > 0 ? formatWon(totals.discount) : '없음' },
      ],
    };
  }, [current.actionError, current.error, current.ready, current.sales, previous.ready, previous.error, previous.sales, month, today, canEdit, retry, openToday]);
}
