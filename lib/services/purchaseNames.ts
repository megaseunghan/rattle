/**
 * 파트타이머 매입 화면(PN2, 2026-12-05): 한 달 매입의 날짜·거래처·품목 이름만 받는다(get_purchase_name_rows, 20261205212000).
 * 금액·수량은 서버가 내려주지 않으며, 응답에 다른 칸이 섞여 와도 아래에서 고른 칸만 화면으로 넘긴다.
 */
import { supabase } from '../supabase';
import { readAllRows } from './readAllRows';
import type { PurchaseNameRow } from '../types/purchaseNameRow';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function monthRange(yearMonth: string): { from: string; to: string } {
  const lastDay = new Date(Number(yearMonth.slice(0, 4)), Number(yearMonth.slice(5, 7)), 0).getDate();
  return { from: `${yearMonth}-01`, to: `${yearMonth}-${String(lastDay).padStart(2, '0')}` };
}

/** 문자열 배열만 받는다. 서버가 빈 배열 대신 null을 주면 빈 목록으로 본다. */
function names(value: unknown): readonly string[] | null {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : null;
}

/** 모양이 맞지 않는 줄이 하나라도 있으면 null(빈 목록으로 꾸미지 않는다). */
export function toPurchaseNameRow(row: unknown): PurchaseNameRow | null {
  const value = row as Record<string, unknown> | null;
  if (!value || typeof value !== 'object') return null;
  const { purchase_id: id, purchase_date: date, supplier } = value;
  const items = names(value.item_names);
  const categories = names(value.category_names);
  if (typeof id !== 'string' || typeof date !== 'string' || !DATE.test(date)) return null;
  if (supplier !== null && supplier !== undefined && typeof supplier !== 'string') return null;
  if (!items || !categories) return null;
  return { purchase_id: id, purchase_date: date, supplier: supplier ?? null, item_names: items, category_names: categories };
}

export async function getPurchaseNameRows(storeId: string, yearMonth: string): Promise<PurchaseNameRow[]> {
  if (!storeId) throw new Error('PURCHASE_NAMES_STORE_REQUIRED');
  if (!MONTH.test(yearMonth)) throw new Error('PURCHASE_NAMES_MONTH_INVALID');
  const { from, to } = monthRange(yearMonth);
  const rows = await readAllRows<unknown>((start, end) => supabase
    .rpc('get_purchase_name_rows', { p_store_id: storeId, p_from: from, p_to: to })
    .range(start, end) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>);
  const parsed = rows.map(toPurchaseNameRow);
  if (parsed.some(row => row === null)) throw new Error('PURCHASE_NAMES_INVALID_RESPONSE');
  return parsed as PurchaseNameRow[];
}
