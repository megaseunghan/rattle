/**
 * POS 자동(우리 매장) 매출 본문(S25 B안): 이번 달 매출(주문 수 · 지난달 비교) → 'POS에서 받아 와요 · 새로 받기' →
 * 달력(또는 목록). 날짜를 누르면 하루 합계·주문 수 시트, 거기서 기존 품목별 매출 화면으로 간다.
 * 하루 합계에는 카드·현금 구분이 없어 결제 수단은 나누지 않는다.
 */
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { formatCompactWon, formatDayLabel, formatWon, shiftMonth, type CalendarDay } from '../../calendar/monthGrid';
import { BEST_LEGEND, bestSalesDates, compareMonths, rowsUpToSameDay, summarizePosDays } from '../../sales/salesMonth';
import type { DailySummary } from '../../../types';
import { AmountCalendar } from '../ledger/AmountCalendar';
import { LedgerDayList, type LedgerDayItem, type LedgerSort } from '../ledger/LedgerDayList';
import { LedgerNote } from '../ledger/LedgerNote';
import { LedgerSummaryCard, type LedgerSummaryState } from '../ledger/LedgerSummaryCard';
import { PosDaySheet } from './PosDaySheet';
import { posItemsHref } from '../../utils/posItemsRange';

export interface PosSalesViewProps {
  month: string;
  today: string;
  tab: 'calendar' | 'list';
  sort: LedgerSort;
  onToggleSort: () => void;
  /** 이번 달과 지난달 영업일 합계(한 번에 받은 범위) */
  summaries: readonly DailySummary[];
  loading: boolean;
  /** 자동 받기·새로 받기 중 */
  syncing: boolean;
  failed: boolean;
  lastSyncAt: string | null;
  onSync: () => void;
}

function openItems(summary: DailySummary): void {
  // 서버 범위의 '+' 시간대는 외부 링크 해석에서 공백이 되므로, 앱 안 이동도 방어용으로 Z 형식으로 넘긴다(posItemsRange).
  const href = posItemsHref(summary.date, summary.dateFrom, summary.dateTo);
  if (href) router.push(href);
}

function syncTimeLabel(iso: string, today: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  const local = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return local === today ? `오늘 ${time}` : `${date.getMonth() + 1}월 ${date.getDate()}일 ${time}`;
}

export function PosSalesView(props: PosSalesViewProps) {
  const { month, today, summaries, loading, syncing, failed, onSync } = props;
  const [openDate, setOpenDate] = useState<string | null>(null);
  const previousMonth = shiftMonth(month, -1);
  const currentRows = useMemo(() => summaries.filter(row => row.date.startsWith(month)), [summaries, month]);
  const byDate = useMemo(() => new Map(currentRows.map(row => [row.date, row])), [currentRows]);
  const amounts = useMemo(() => new Map(currentRows.map(row => [row.date, formatCompactWon(row.totalAmount)])), [currentRows]);
  // 최신 받기에 실패해 이전에 받은 매출만 보일 때는 최고 날을 단정하지 않는다.
  const best = useMemo(() => (failed ? EMPTY_SET : bestSalesDates(currentRows.map(row => ({ date: row.date, amount: row.totalAmount })))),
    [currentRows, failed]);
  const waiting = loading && currentRows.length === 0;

  const summary = useMemo<LedgerSummaryState>(() => {
    if (waiting) return { kind: 'loading', rows: [] };
    if (failed && currentRows.length === 0) return { kind: 'error', title: '매출을 불러오지 못했어요', body: '인터넷 연결을 확인하고 다시 해 주세요.', onRetry: onSync };
    if (currentRows.length === 0) return { kind: 'empty', title: `${Number(month.slice(5, 7))}월에 받은 매출이 없어요`, body: 'POS에 매출이 있다면 새로 받아 보세요.', actionLabel: '새로 받기', onAction: onSync };
    const totals = summarizePosDays(currentRows);
    const previous = summarizePosDays(rowsUpToSameDay(summaries.filter(row => row.date.startsWith(previousMonth)), month, today));
    const comparison = compareMonths(totals.total, failed ? null : previous.total, previous.days, month === today.slice(0, 7));
    return { kind: 'ready', amount: totals.total, prefix: `주문 ${totals.orders.toLocaleString('ko-KR')}건${comparison ? ' · ' : ''}`, comparison, rows: [] };
  }, [waiting, failed, currentRows, summaries, month, previousMonth, today, onSync]);

  const note = waiting ? null
    : syncing ? <LedgerNote text="POS에서 매출을 받는 중이에요. 받는 동안 기존 매출을 보여 드려요." busy />
    : failed && currentRows.length > 0 ? <LedgerNote text="최신 매출을 받지 못했어요. 보이는 건 이전에 받은 매출이에요." actionLabel="다시 받기" onAction={onSync} />
    : failed ? null
    : <LedgerNote text={`POS에서 받아 와요${props.lastSyncAt ? ` · ${syncTimeLabel(props.lastSyncAt, today)}` : ''}`} actionLabel="새로 받기" onAction={onSync} />;

  const describe = useCallback((day: CalendarDay) => {
    const row = byDate.get(day.date);
    const head = `${Number(day.date.slice(5, 7))}월 ${day.day}일${day.isToday ? ' 오늘' : ''}`;
    return row ? `${head} 매출 ${formatWon(row.totalAmount)}, 주문 ${row.orderCount}건${best.has(day.date) ? ', 이 달 최고 매출' : ''}` : head;
  }, [byDate, best]);

  const listItems = useMemo<LedgerDayItem[]>(() => {
    const rows = [...currentRows].sort((a, b) => a.date.localeCompare(b.date));
    if (props.sort === 'new') rows.reverse();
    return rows.map(row => ({ key: row.date, title: formatDayLabel(row.date), sub: `주문 ${row.orderCount.toLocaleString('ko-KR')}건`,
      amount: formatWon(row.totalAmount), chevron: 'right',
      accessibilityLabel: `${formatDayLabel(row.date)} 매출 ${formatWon(row.totalAmount)}, 주문 ${row.orderCount}건, 품목별로 보기`,
      onPress: () => openItems(row) }));
  }, [currentRows, props.sort]);

  return <View style={{ gap: 12 }} testID="pos-sales">
    <LedgerSummaryCard title={`${Number(month.slice(5, 7))}월 매출`} state={summary} />
    {note}
    {props.tab === 'calendar'
      ? (failed && currentRows.length === 0 ? null : <AmountCalendar month={month} today={today} amounts={amounts} dashed={EMPTY_SET} best={best}
        loading={waiting} bestLegend={BEST_LEGEND} describe={describe} onSelect={setOpenDate} testID="sales-calendar" />)
      : waiting ? <LedgerDayList items={[]} sort={props.sort} onToggleSort={props.onToggleSort} loading />
      : currentRows.length > 0 && <LedgerDayList items={listItems} sort={props.sort} onToggleSort={props.onToggleSort} loading={false} />}
    <PosDaySheet date={openDate} today={today} summary={openDate ? byDate.get(openDate) ?? null : null}
      onShowItems={row => { setOpenDate(null); openItems(row); }} onClose={() => setOpenDate(null)} />
  </View>;
}

const EMPTY_SET: ReadonlySet<string> = new Set();
