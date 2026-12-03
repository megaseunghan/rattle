/** 매입 등록 폼 상태 ↔ 임시 저장(기기 안) 변환과 목록 요약. 화면과 상관없는 순수 함수만 둔다. */
import type { ReceiptDraftRow } from '../components/PurchaseReceiptRows';
import type { PurchaseTempDraft, PurchaseTempDraftRow } from '../types/purchaseTempDrafts';
import { isBlankReceiptRow } from './purchaseDraft';

type EntryMode = PurchaseTempDraft['mode'];
type RowFields = Pick<ReceiptDraftRow, 'name' | 'inputName' | 'amount'>;

const DIGITS = /^\d+$/;
const amountOf = (text: string | undefined): number => (text && DIGITS.test(text) ? Number(text) : 0);

/** 뺀 줄과 아무것도 안 적은 빈 줄은 남기지 않는다. 재고 품목은 ID·이름·단위만 남긴다. */
export function toTempDraftRows(rows: readonly ReceiptDraftRow[]): PurchaseTempDraftRow[] {
  return rows.filter(row => !row.removed && !isBlankReceiptRow(row)).map(row => ({
    name: row.name, amount: row.amount, quantity: row.quantity,
    ...(row.inputName !== undefined ? { inputName: row.inputName } : {}),
    ...(row.category !== undefined ? { category: row.category } : {}),
    ...(row.unit !== undefined ? { unit: row.unit } : {}),
    ...(row.ingredient ? { ingredient: { id: row.ingredient.id, name: row.ingredient.name, unit: row.ingredient.unit } } : {}),
  }));
}

/** 되살릴 때 줄마다 새 ID를 준다. 맨 아래 빈 줄은 화면이 따로 붙이므로 빈 줄은 되살리지 않는다(예전 임시 저장에 남은 빈 줄 포함). */
export function fromTempDraftRows(rows: readonly PurchaseTempDraftRow[], idPrefix: string): ReceiptDraftRow[] {
  return rows.map((row, index) => ({ ...row, id: `${idPrefix}-${index}` })).filter(row => !isBlankReceiptRow(row));
}

/** 합계 카드·임시 저장 목록의 개수: 품목별은 이름이나 금액을 적은 줄, 금액별은 금액을 적은 카테고리. */
export function entryCount(mode: EntryMode, rows: readonly RowFields[], amounts: Readonly<Record<string, string>>): number {
  if (mode === 'amounts') return Object.values(amounts).filter(value => amountOf(value) > 0).length;
  return rows.filter(row => !!(row.inputName ?? row.name).trim() || amountOf(row.amount) > 0).length;
}

export function entryTotal(mode: EntryMode, rows: readonly RowFields[], amounts: Readonly<Record<string, string>>): number {
  if (mode === 'amounts') return Object.values(amounts).reduce((sum, value) => sum + amountOf(value), 0);
  return rows.reduce((sum, row) => sum + amountOf(row.amount), 0);
}

const shortDate = (iso: string): string => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;

export interface TempDraftSummary {
  /** 적은 금액이 없으면 null('금액 없음'으로 보인다. 0원으로 만들지 않는다) */
  total: number | null;
  title: string;
  detail: string;
}

export function tempDraftSummary(draft: PurchaseTempDraft): TempDraftSummary {
  const total = entryTotal(draft.mode, draft.rows, draft.amounts);
  const count = entryCount(draft.mode, draft.rows, draft.amounts);
  const title = `${draft.supplier.trim() || '거래처 안 고름'} · ${shortDate(draft.date)}`;
  if (!total) return { total: null, title, detail: '금액 안 적음' };
  return { total, title, detail: `${draft.mode === 'amounts' ? '카테고리' : '품목'} ${count}개` };
}

/** 임시 저장한 때: '12월 2일 오전 9:12'(기기 시간대). */
export function savedAtLabel(savedAt: string): string {
  const at = new Date(savedAt);
  const hour = at.getHours();
  const half = hour < 12 ? '오전' : '오후';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${at.getMonth() + 1}월 ${at.getDate()}일 ${half} ${h12}:${String(at.getMinutes()).padStart(2, '0')}`;
}
