/**
 * 비용 달력(S06 v2) 계산. 한 달 비용 = 직접 적은 비용 + 매달 나가는 고정비 발생분 + (이번 달 고정비가 없을 때) 예전 월 단위 고정비 이월.
 * 사장·점장·정규직 모두 같은 공식이다(예전 화면의 관리자 합계 규칙). 반복 규칙으로 옮겨진 예전 고정비 원본(adoptedSourceIds)은 빼서 두 번 세지 않는다.
 * '예정'은 매달 나가는 고정비 발생분 중 오늘보다 뒤 날짜뿐이다: 합계·비교에 넣지 않고 'n원 더 나갈 예정'으로 따로 보인다.
 * 직접 적은 비용은 날짜가 오늘 뒤여도 예전 화면처럼 이미 적힌 비용으로 센다.
 */
import type { ExpenseCategory } from '../../types';
import type { DatedExpense } from '../types/expenses';
import type { RecurringFixedExpenseMonth, RecurringFixedExpenseOccurrence } from '../types/recurringExpenses';
import { diffLine, shareChip, sumAmounts, sumUpToDay } from '../ledger/spendMonth';
import type { ShareChip } from '../sales/salesMonth';
import type { LedgerTone } from '../components/ledger/LedgerRow';

export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ['고정비', '공과금', '마케팅', '시설보수', '기타'];

export interface ExpenseSchedule {
  occurrences: readonly RecurringFixedExpenseOccurrence[];
  adoptedSourceIds: readonly string[];
}

export type ExpenseEntryKind = 'manual' | 'recurring' | 'carried';

export interface ExpenseEntry {
  key: string;
  kind: ExpenseEntryKind;
  category: ExpenseCategory;
  name: string;
  amount: number;
  /** 이 달 안의 날짜. 날짜를 모르는 예전 기록·이월 고정비는 null(달 전체 금액) */
  date: string | null;
  /** 오늘보다 뒤 날짜의 반복 고정비 발생분(아직 나가지 않음) */
  scheduled: boolean;
  /** 매달 나가는 고정비의 날(반복 발생분만) */
  paymentDay: number | null;
  /** 고칠 원본(직접 적은 비용·이월 고정비) */
  expense: DatedExpense | null;
  /** 반복 규칙 ID(발생분만) */
  ruleId: string | null;
}

export interface ExpenseMonthInput {
  month: string;
  today: string;
  expenses: readonly DatedExpense[];
  carried: readonly DatedExpense[];
  schedule: ExpenseSchedule;
}

/** 예전 월 단위 고정비 이월(반복 발생분·옮겨진 원본 제외). 이번 달 고정비가 있으면 쓰지 않는다. */
export function legacyCarriedOf(expenses: readonly DatedExpense[], carried: readonly DatedExpense[], schedule: ExpenseSchedule): DatedExpense[] {
  const adopted = new Set(schedule.adoptedSourceIds);
  const visible = expenses.filter(item => !adopted.has(item.id));
  if (visible.some(item => item.category === '고정비')) return [];
  return carried.filter(item => !item.id.startsWith('recurring:') && !adopted.has(item.id));
}

export function buildExpenseEntries({ month, today, expenses, carried, schedule }: ExpenseMonthInput): ExpenseEntry[] {
  const adopted = new Set(schedule.adoptedSourceIds);
  const inMonth = (date: string | null) => (date && date.startsWith(`${month}-`) ? date : null);
  const manual: ExpenseEntry[] = expenses.filter(item => !adopted.has(item.id)).map(item => {
    const date = inMonth(item.occurred_on);
    return { key: item.id, kind: 'manual', category: item.category, name: item.name, amount: Number(item.amount), date,
      scheduled: false, paymentDay: null, expense: item, ruleId: null };
  });
  const recurring: ExpenseEntry[] = schedule.occurrences.filter(item => item.year_month === month).map(item => ({
    key: item.id, kind: 'recurring', category: '고정비', name: item.name, amount: Number(item.amount), date: inMonth(item.occurred_on),
    scheduled: item.occurred_on > today, paymentDay: item.payment_day, expense: null, ruleId: item.rule_id,
  }));
  const legacy: ExpenseEntry[] = legacyCarriedOf(expenses, carried, schedule).map(item => ({
    key: `carried:${item.id}`, kind: 'carried', category: '고정비', name: item.name, amount: Number(item.amount), date: null,
    scheduled: false, paymentDay: null, expense: item, ruleId: null,
  }));
  return [...manual, ...recurring, ...legacy];
}

/** 이미 나간 비용(예정 제외)을 day 날까지. day가 null이면 달 전체. */
export function spentUpToDay(entries: readonly ExpenseEntry[], day: number | null): number {
  return sumUpToDay(entries.filter(entry => !entry.scheduled), day);
}

export function scheduledTotal(entries: readonly ExpenseEntry[]): number {
  return sumAmounts(entries.filter(entry => entry.scheduled));
}

/** 날짜 칸 합계(예정 포함). 예정이 있는 날은 점선 칸으로 따로 돌려준다. */
export function expenseCalendar(entries: readonly ExpenseEntry[]): { totals: Map<string, number>; scheduledDays: Set<string> } {
  const totals = new Map<string, number>();
  const scheduledDays = new Set<string>();
  for (const entry of entries) {
    if (!entry.date) continue;
    totals.set(entry.date, (totals.get(entry.date) ?? 0) + entry.amount);
    if (entry.scheduled) scheduledDays.add(entry.date);
  }
  return { totals, scheduledDays };
}

export interface ExpenseGroup {
  category: ExpenseCategory;
  /** 이미 나간 금액(예정 제외). 0이면 '—' */
  amount: number;
  chip: ShareChip | null;
  diff: string | null;
  /** 날짜 늦은 순, 날짜 없는(이월) 줄은 맨 아래 */
  entries: ExpenseEntry[];
}

/** '분류별' 카드 다섯 장(기타는 맨 아래). previous는 지난달 항목(null이면 비교 줄 없음). */
export function expenseGroups(entries: readonly ExpenseEntry[], previous: readonly ExpenseEntry[] | null, day: number | null,
  month: string, today: string): ExpenseGroup[] {
  const total = spentUpToDay(entries, null);
  const amounts = EXPENSE_CATEGORIES.map(category => spentUpToDay(entries.filter(entry => entry.category === category), null));
  const largest = Math.max(...amounts);
  return EXPENSE_CATEGORIES.map((category, index) => {
    const amount = amounts[index];
    const prev = previous ? spentUpToDay(previous.filter(entry => entry.category === category), day) : null;
    const rows = entries.filter(entry => entry.category === category)
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    return { category, amount, chip: shareChip(amount, total, amount > 0 && amount === largest),
      diff: amount > 0 ? diffLine(amount, prev, month, today) : null, entries: rows };
  });
}

/** 줄 아래 작은 글자. 분류 카드 안(grouped)은 '매달 25일'/'11월 14일', 목록·하루 시트는 '고정비 · 매달 25일'. */
export function expenseSubline(entry: ExpenseEntry, grouped: boolean): string {
  const when = entry.paymentDay !== null ? `매달 ${entry.paymentDay}일`
    : entry.date ? `${Number(entry.date.slice(5, 7))}월 ${Number(entry.date.slice(8, 10))}일`
    : entry.kind === 'carried' ? '지난달과 같음' : '날짜 모름';
  if (grouped) return when;
  return entry.paymentDay !== null ? `${entry.category} · ${when}` : entry.category;
}

export function expenseIconOf(category: ExpenseCategory): { name: string; tone: LedgerTone } {
  switch (category) {
    case '고정비': return { name: 'home-outline', tone: 'blue' };
    case '공과금': return { name: 'flash-outline', tone: 'orange' };
    case '마케팅': return { name: 'megaphone-outline', tone: 'green' };
    case '기타': return { name: 'grid-outline', tone: 'gray' };
    default: return { name: 'construct-outline', tone: 'gray' };
  }
}

/** 빈 분류 카드 글: '12월에 적은 공과금이 없어요' / '12월에 적은 고정비가 없어요'(받침에 따라 이/가). */
export function emptyCategoryNote(month: string, category: ExpenseCategory): string {
  const last = category.charCodeAt(category.length - 1) - 0xac00;
  const particle = last >= 0 && last <= 11171 && last % 28 !== 0 ? '이' : '가';
  return `${Number(month.slice(5, 7))}월에 적은 ${category}${particle} 없어요`;
}

/**
 * 비용을 적을 수 있는 사람(사장·점장·정규직, 손익 공유 매장)은 고정비까지 모든 분류를 적고 고친다.
 * 파트타이머는 보기만 한다(권한 표 ③ 2026-12-03). 분류 인자는 호출부 호환용으로 둔다.
 */
export function canEditCategory(_category: ExpenseCategory, canWrite: boolean): boolean {
  return canWrite;
}

/**
 * 이번 달 발생분이 없는 반복 고정비 규칙(고정비를 적을 수 있는 사람이 다시 켜거나 고칠 수 있게 고정비 카드 아래에 보인다).
 * 이번 달 직접 적은 원본에서 나온 규칙은 그 원본 줄로 고치므로 뺀다(예전 화면과 같은 규칙).
 */
export function idleRulesOf(month: RecurringFixedExpenseMonth | null, expenses: readonly DatedExpense[], yearMonth: string):
  { id: string; name: string; note: string }[] {
  if (!month) return [];
  const occurring = new Set(month.occurrences.filter(item => item.year_month === yearMonth).map(item => item.rule_id));
  return month.rules
    .filter(rule => !occurring.has(rule.id) && !expenses.some(source => source.id === rule.source_expense_id && source.year_month === yearMonth))
    .map(rule => {
      const start = rule.latest.effective_month;
      const label = `${Number(start.slice(5, 7))}월`;
      const note = !rule.latest.active ? `${label}부터 나가지 않음`
        : start > yearMonth ? `${label}부터 매달 ${rule.latest.payment_day}일`
        : rule.latest.end_month && rule.latest.end_month < yearMonth ? `${Number(rule.latest.end_month.slice(5, 7))}월까지 나갔어요`
        : '이번 달 나가지 않아요';
      return { id: rule.id, name: rule.latest.name, note };
    });
}
