/**
 * 매입 달력(S06 v2) 계산. 한 매입이 여러 카테고리 금액(category_amounts)을 가지면
 * 카테고리를 고른 동안에는 그 카테고리 금액만 센다(예전 화면과 같은 규칙).
 */
import type { Purchase } from '../../types';
import { diffLine, shareChip, sumUpToDay } from '../ledger/spendMonth';
import type { ShareChip } from '../sales/salesMonth';

export interface PurchaseFilter {
  /** null이면 전체 */
  category: string | null;
  /** null이면 전체 */
  supplier: string | null;
}

export const NO_PURCHASE_FILTER: PurchaseFilter = { category: null, supplier: null };

/** 카테고리별 금액. 서버가 나눠 준 금액이 없으면 대표 카테고리에 전액. */
export function categoryAmountsOf(purchase: Pick<Purchase, 'category' | 'amount' | 'category_amounts'>): Record<string, number> {
  return purchase.category_amounts ?? { [purchase.category]: purchase.amount };
}

/** 거른 매입(카테고리를 고르면 금액이 그 카테고리 금액으로 바뀐 새 객체). 원본은 바꾸지 않는다. */
export function filterPurchases(purchases: readonly Purchase[], filter: PurchaseFilter): Purchase[] {
  return purchases.flatMap(purchase => {
    if (filter.supplier !== null && purchase.supplier !== filter.supplier) return [];
    if (filter.category === null) return [purchase];
    const amounts = categoryAmountsOf(purchase);
    if (!Object.hasOwn(amounts, filter.category)) return [];
    return [{ ...purchase, amount: amounts[filter.category] }];
  });
}

export function hasPurchaseFilter(filter: PurchaseFilter): boolean {
  return filter.category !== null || filter.supplier !== null;
}

/** 이 달 매입에 실제로 있는 거래처(이름 순서는 처음 나온 순서). */
export function suppliersOf(purchases: readonly Purchase[]): string[] {
  return [...new Set(purchases.map(purchase => purchase.supplier).filter(name => !!name?.trim()))];
}

/** 줄 아래 작은 글자: '식자재 · 품목 3개'. 여러 카테고리면 '식자재 · 비품'. */
export function purchaseSubline(purchase: Purchase, category: string | null): string {
  const label = category ?? Object.keys(categoryAmountsOf(purchase)).join(' · ');
  const count = purchase.item_count ?? 0;
  return count > 0 ? `${label} · 품목 ${count}개` : label;
}

export interface CategoryRow {
  /** 카테고리 이름 또는 '그 외' */
  label: string;
  /** 누르면 거를 카테고리(그 외는 null = 전체) */
  filter: string | null;
  amount: number;
  chip: ShareChip | null;
  /** '지난달 이때보다 3만원 더'. 지난달을 모르면 null */
  diff: string | null;
}

const TOP_ROWS = 3;
export const OTHER_LABEL = '그 외';

function totalsByCategory(purchases: readonly Purchase[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const purchase of purchases) {
    for (const [name, value] of Object.entries(categoryAmountsOf(purchase))) totals.set(name, (totals.get(name) ?? 0) + Number(value));
  }
  return totals;
}

/**
 * '카테고리별' 카드 줄: 금액 큰 3개 + 나머지는 '그 외' 한 줄(하나뿐이면 그 이름 그대로).
 * previous는 지난달 매입(이미 같은 날까지로 거른 것). null이면 비교 줄을 비운다.
 * categories는 매장이 쓰는 카테고리 이름(이번 달 금액이 없어도 줄을 채우는 데 쓴다).
 */
export function categoryRows(current: readonly Purchase[], previous: readonly Purchase[] | null, categories: readonly string[],
  month: string, today: string): CategoryRow[] {
  const now = totalsByCategory(current);
  const before = previous ? totalsByCategory(previous) : null;
  const names = [...new Set([...categories, ...now.keys()])];
  const total = [...now.values()].reduce((sum, value) => sum + value, 0);
  const ranked = names.map(name => ({ name, amount: now.get(name) ?? 0, prev: before ? before.get(name) ?? 0 : null }))
    .sort((a, b) => b.amount - a.amount);
  const top = ranked.slice(0, TOP_ROWS);
  const rest = ranked.slice(TOP_ROWS);
  const row = (label: string, filter: string | null, amount: number, prev: number | null, highlight: boolean): CategoryRow => ({
    label, filter, amount, chip: shareChip(amount, total, highlight),
    diff: amount > 0 ? diffLine(amount, prev, month, today) : null,
  });
  const rows = top.map((item, index) => row(item.name, item.name, item.amount, item.prev, index === 0));
  if (rest.length === 1) rows.push(row(rest[0].name, rest[0].name, rest[0].amount, rest[0].prev, false));
  if (rest.length > 1) {
    const amount = rest.reduce((sum, item) => sum + item.amount, 0);
    const prev = before ? rest.reduce((sum, item) => sum + (item.prev ?? 0), 0) : null;
    rows.push(row(OTHER_LABEL, null, amount, prev, false));
  }
  return rows;
}

/** 같은 날까지의 매입 합계(카테고리 비교용으로 매입 자체를 거른다). */
export function purchasesUpToDay(purchases: readonly Purchase[], day: number | null): Purchase[] {
  if (day === null) return [...purchases];
  return purchases.filter(purchase => Number(purchase.date.slice(8, 10)) <= day);
}

export function purchaseTotalUpToDay(purchases: readonly Purchase[], day: number | null): number {
  return sumUpToDay(purchases.map(purchase => ({ date: purchase.date, amount: purchase.amount })), day);
}

/** 카테고리 아이콘(알려진 기본 카테고리만 색, 나머지는 회색). 색은 아이콘에만 쓴다. */
export type PurchaseIconTone = 'green' | 'blue' | 'orange' | 'gray';
export function purchaseIconOf(category: string): { name: string; tone: PurchaseIconTone } {
  switch (category) {
    case '식자재': return { name: 'leaf-outline', tone: 'green' };
    case '비품': return { name: 'cube-outline', tone: 'blue' };
    case '주류': return { name: 'wine-outline', tone: 'orange' };
    case '소모품': return { name: 'pricetag-outline', tone: 'gray' };
    default: return { name: 'cart-outline', tone: 'gray' };
  }
}
