/** S07 재고 화면(확정 v2, 2026-11-30)의 판정과 글: 적어요·다 떨어졌어요, 분류별 마지막 확인, 7일 안내. */
import type { Ingredient } from '../../types';
import type { PackFields } from '../types/stockRecipe';
import { PACK_LABELS, packOf, packsToQuantity, parsePackCountInput, wholePacks } from './pack';

/** 이 일수 이상 확인하지 않은 분류는 맨 위 회색 안내로 알린다(사용자 확정 '안내 · 7일'). */
export const STALE_CHECK_DAYS = 7;
/** 분류 카드에서 접지 않고 보이는 품목 줄 수. */
export const CARD_PREVIEW_ROWS = 4;

export type StockStatus = 'out' | 'low' | 'ok';
export type StockItem = Pick<Ingredient, 'id' | 'name' | 'category' | 'current_stock' | 'min_stock' | 'unit'> & PackFields;

export interface CategoryCheck {
  category: string;
  checked_at: string;
  checked_by_name: string | null;
}

export interface StockGroup<T extends StockItem = StockItem> {
  category: string;
  items: T[];
  lowCount: number;
}

/** 0 이하는 다 떨어짐, 기준이 있고 기준 이하이면 적음. 홈 재고 부족 수(is_low_stock = 남은 양 ≤ 기준)와 같은 기준이다. */
export function stockStatus(item: Pick<Ingredient, 'current_stock' | 'min_stock'>): StockStatus {
  if (item.current_stock <= 0) return 'out';
  if (item.min_stock > 0 && item.current_stock <= item.min_stock) return 'low';
  return 'ok';
}

export function isLowOrOut(item: Pick<Ingredient, 'current_stock' | 'min_stock'>): boolean {
  return stockStatus(item) !== 'ok';
}

/** 수량에 천 단위 쉼표. 소수는 둘째 자리까지(뒤 0은 뺀다). */
export function formatQuantity(value: number): string {
  if (!Number.isFinite(value)) return '-';
  // Intl 지원에 기대지 않고 직접 쉼표를 넣는다(기기 런타임마다 다를 수 있음).
  const rounded = Math.round(value * 100) / 100;
  const [whole, fraction] = Math.abs(rounded).toFixed(2).replace(/\.?0+$/, '').split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${rounded < 0 ? '-' : ''}${grouped}${fraction ? `.${fraction}` : ''}`;
}

type AmountItem = Pick<Ingredient, 'current_stock' | 'unit'> & PackFields;

/**
 * 카드 품목 줄의 남은 양. 묶음이 있으면 앞은 온전한 묶음 수(뜯은 묶음 뺌), 뒤는 실제 양: { main: '18팩', sub: '18,500ml' }.
 * 묶음이 없으면 { main: '9개', sub: null }.
 */
export function stockAmountParts(item: AmountItem): { main: string; sub: string | null } {
  const plain = `${formatQuantity(item.current_stock)}${item.unit}`;
  const pack = packOf(item);
  if (!pack) return { main: plain, sub: null };
  return { main: `${formatQuantity(wholePacks(item.current_stock, pack))}${pack.label}`, sub: plain };
}

export function formatStockAmount(item: AmountItem): string {
  const { main, sub } = stockAmountParts(item);
  return sub ? `${main} · ${sub}` : main;
}

/** 기준(최소) 재고 글: 묶음의 정수배면 '4팩', 아니면 품목 단위 '1,500ml'(소수 묶음은 보이지 않는다). */
export function formatMinStock(item: Pick<Ingredient, 'min_stock' | 'unit'> & PackFields): string {
  const pack = packOf(item);
  if (pack) {
    const count = item.min_stock / pack.size;
    if (Math.abs(count - Math.round(count)) < 1e-9) return `${formatQuantity(Math.round(count))}${pack.label}`;
  }
  return `${formatQuantity(item.min_stock)}${item.unit}`;
}

/** 화면 읽기용: '아보카도, 9개, 기준 15개보다 적어요'. */
export function stockAccessibilityLabel(item: StockItem): string {
  const status = stockStatus(item);
  const base = `${item.name}, ${formatStockAmount(item)}`;
  if (status === 'out') return `${base}, 다 떨어졌어요`;
  if (status === 'low') return `${base}, 기준 ${formatMinStock(item)}보다 적어요`;
  return base;
}

function byStatusThenName(a: StockItem, b: StockItem): number {
  return Number(!isLowOrOut(a)) - Number(!isLowOrOut(b)) || a.name.localeCompare(b.name, 'ko');
}

/** 매장 분류 순서대로 묶고(목록에 없는 분류는 뒤에 이름순), 카드 안은 적은 품목 먼저·이름순. 품목 없는 분류는 뺀다. */
export function groupByCategory<T extends StockItem>(items: readonly T[], categoryOrder: readonly string[]): StockGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(item.category, [...(map.get(item.category) ?? []), item]);
  const known = categoryOrder.filter(name => map.has(name));
  const rest = [...map.keys()].filter(name => !categoryOrder.includes(name)).sort((a, b) => a.localeCompare(b, 'ko'));
  return [...known, ...rest].map(category => {
    const list = [...(map.get(category) ?? [])].sort(byStatusThenName);
    return { category, items: list, lowCount: list.filter(isLowOrOut).length };
  });
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** 달력 날짜로 센 지난 일수(오늘 0, 어제 1). 앞으로의 시각은 0. */
export function daysSince(iso: string, now: Date): number {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 0;
  return Math.max(0, Math.round((startOfLocalDay(now) - startOfLocalDay(at)) / 86_400_000));
}

function clock(date: Date): string {
  const hour = date.getHours();
  const minute = String(date.getMinutes()).padStart(2, '0');
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour < 12 ? '오전' : '오후'} ${h12}:${minute}`;
}

/** 카드 머리 글: '방금 확인'·'오늘 오전 10:12 확인'·'어제 확인'·'12일 전 확인'. 기록이 없으면 '확인 기록 없어요'. */
export function checkLabel(check: Pick<CategoryCheck, 'checked_at'> | null | undefined, now: Date, compact = false): string {
  if (!check) return '확인 기록 없어요';
  const at = new Date(check.checked_at);
  if (Number.isNaN(at.getTime())) return '확인 기록 없어요';
  const days = daysSince(check.checked_at, now);
  if (days === 0) {
    if (now.getTime() - at.getTime() < 60_000) return '방금 확인';
    return compact ? `오늘 ${clock(at).replace(/^오[전후] /, '')} 확인` : `오늘 ${clock(at)} 확인`;
  }
  if (days === 1) return '어제 확인';
  return `${days}일 전 확인`;
}

/** 시트 위 한 줄: '마지막 확인 12일 전 · 이도윤'. */
export function lastCheckLine(check: CategoryCheck | null | undefined, now: Date): string {
  if (!check) return '아직 확인 기록이 없어요';
  const when = checkLabel(check, now).replace(/ 확인$/, '');
  return `마지막 확인 ${when}${check.checked_by_name ? ` · ${check.checked_by_name}` : ''}`;
}

export function isStaleCheck(check: Pick<CategoryCheck, 'checked_at'> | null | undefined, now: Date): boolean {
  return !!check && daysSince(check.checked_at, now) >= STALE_CHECK_DAYS;
}

/**
 * 확인 기록이 있고 7일 이상 지난 분류만, 오래된 순. 한 번도 확인하지 않은 분류는 안내하지 않는다
 * (처음 배포 때 모든 분류가 안내되는 것을 막는다 — 의도 문서 「자료 설계」).
 */
export function staleCategories(groups: readonly Pick<StockGroup, 'category'>[], checks: ReadonlyMap<string, CategoryCheck>, now: Date): { category: string; days: number }[] {
  return groups
    .map(group => ({ category: group.category, check: checks.get(group.category) }))
    .filter(entry => isStaleCheck(entry.check, now))
    .map(entry => ({ category: entry.category, days: daysSince(entry.check!.checked_at, now) }))
    .sort((a, b) => b.days - a.days || a.category.localeCompare(b.category, 'ko'));
}

/** 받침이 있으면 첫째, 없으면 둘째 조사. 한글이 아니면 둘째. */
export function josa(word: string, withFinal: string, withoutFinal: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return withoutFinal;
  return code % 28 > 0 ? withFinal : withoutFinal;
}

/** 확인 시트 안내: 이 분류에 쓰인 묶음 이름으로 '뜯은 팩·병은 빼고 남은 것만 세어 주세요.' 묶음이 없으면 null. */
export function openedPackNotice(items: readonly PackFields[]): string | null {
  const labels = PACK_LABELS.filter(label => items.some(item => packOf(item)?.label === label));
  if (!labels.length) return null;
  const last = labels[labels.length - 1];
  return `뜯은 ${labels.join('·')}${josa(last, '은', '는')} 빼고 남은 것만 세어 주세요.`;
}

/** 맨 위 회색 안내 글. 없으면 null. */
export function staleNotice(stale: readonly { category: string; days: number }[]): string | null {
  if (!stale.length) return null;
  const [first] = stale;
  if (stale.length === 1) return `${first.category}${josa(first.category, '은', '는')} ${first.days}일 동안 확인하지 않았어요`;
  return `${first.category} 등 ${stale.length}개 분류를 ${STALE_CHECK_DAYS}일 이상 확인하지 않았어요`;
}

/** 입력칸 글을 수량으로. 비었거나 숫자가 아니거나 음수면 null. 쉼표는 지운다. */
export function parseQuantityInput(text: string): number | null {
  const cleaned = text.replace(/,/g, '').trim();
  if (!cleaned || !/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** 확인 시트 입력칸의 처음 글: 묶음이면 온전한 묶음 수, 아니면 품목 단위 양(쉼표 없이). */
export function initialCountText(item: AmountItem): string {
  const pack = packOf(item);
  return pack ? String(wholePacks(item.current_stock, pack)) : formatQuantity(item.current_stock).replace(/,/g, '');
}

/** 확인 시트 입력칸 글 → 저장할 품목 단위 양. 묶음이면 정수 묶음 수만 받는다(뜯은 묶음은 이미 쓴 것으로 침). 잘못되면 null. */
export function draftToQuantity(item: PackFields, text: string): number | null {
  const pack = packOf(item);
  if (!pack) return parseQuantityInput(text);
  const count = parsePackCountInput(text);
  return count === null ? null : packsToQuantity(count, pack);
}

/** 확인 시트: 원래 값과 달라진 품목만 보낸다(같은 값을 다시 쓰면 그 사이 다른 사람이 고친 수량을 덮는다). */
export function changedCounts(items: readonly StockItem[], drafts: Readonly<Record<string, string>>): { counts: { id: string; current_stock: number }[]; invalid: string[] } {
  const counts: { id: string; current_stock: number }[] = [];
  const invalid: string[] = [];
  for (const item of items) {
    const draft = drafts[item.id];
    if (draft === undefined) continue;
    const value = draftToQuantity(item, draft);
    if (value === null) { invalid.push(item.id); continue; }
    if (value !== item.current_stock) counts.push({ id: item.id, current_stock: value });
  }
  return { counts, invalid };
}
