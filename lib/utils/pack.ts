/**
 * S07 재고 묶음 단위(20261203150000_ingredient_pack_unit.sql): '18팩 · 18,500ml'.
 * 재고는 품목 단위(ml·g·개 등)로 저장하고, 묶음은 보기·입력용 환산이다.
 * 뜯은 묶음은 이미 쓴 것으로 친다(사용자 결정 2026-12-03 RQ-25): 온전한 묶음만 정수로 센다.
 */
import type { PackFields } from '../types/stockRecipe';

/** 고를 수 있는 묶음 이름(RQ-26). 서버 제약 ingredients_pack_label_check와 같다. */
export const PACK_LABELS = ['팩', '병', '봉지', '박스', '캔', '통'] as const;
export type PackLabel = (typeof PACK_LABELS)[number];
/** 서버 제약 ingredients_pack_size_check의 위쪽 한계 */
export const MAX_PACK_SIZE = 1_000_000;
/** 정수 묶음 수 입력 위쪽 한계(입력칸 자리 수 제한과 함께) */
export const MAX_PACK_COUNT = 100_000;

/** 나눗셈 오차(0.1 + 0.2 같은) 때문에 18,000 / 1,000이 17.999…로 내려가지 않게 */
const EPSILON = 1e-9;

export interface Pack {
  size: number;
  label: PackLabel;
}

export function isPackLabel(value: unknown): value is PackLabel {
  return typeof value === 'string' && (PACK_LABELS as readonly string[]).includes(value);
}

/** 품목의 묶음. 비었거나 잘못된 값이면 null(묶음 없이 예전처럼 보인다). */
export function packOf(item: PackFields): Pack | null {
  const size = item.pack_size == null ? NaN : Number(item.pack_size);
  if (!Number.isFinite(size) || size <= 0 || !isPackLabel(item.pack_label)) return null;
  return { size, label: item.pack_label };
}

/** 온전한 묶음 수(뜯은 묶음은 뺀다). 음수 재고는 0. */
export function wholePacks(quantity: number, pack: Pack): number {
  if (!Number.isFinite(quantity) || quantity <= 0) return 0;
  return Math.floor(quantity / pack.size + EPSILON);
}

/** 묶음 수 → 품목 단위 양(저장값). 소수 오차를 둘째 자리 아래에서 정리한다. */
export function packsToQuantity(count: number, pack: Pack): number {
  return Math.round(count * pack.size * 1e6) / 1e6;
}

/** 묶음 수 입력칸 글을 정수로. 비었거나 정수가 아니거나 너무 크면 null. 쉼표는 지운다. */
export function parsePackCountInput(text: string): number | null {
  const cleaned = text.replace(/,/g, '').trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isSafeInteger(value) && value <= MAX_PACK_COUNT ? value : null;
}

/** 묶음 크기 입력칸 글을 수로. 0보다 크고 한계 이하만. */
export function parsePackSizeInput(text: string): number | null {
  const cleaned = text.replace(/,/g, '').trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value > 0 && value <= MAX_PACK_SIZE ? value : null;
}

