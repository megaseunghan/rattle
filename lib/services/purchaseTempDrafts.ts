/**
 * 매입 등록 임시 저장을 기기 안(AsyncStorage)에 둔다(S29, 2026-12-02 사용자 결정).
 * - 키는 사용자 ID + 매장 ID로 나눠 계정·매장이 바뀌어도 섞이지 않는다. 로그아웃 때 clearPurchaseTempDraftsForUser로 지운다.
 * - 서버 금액 자료의 캐시가 아니라 저장 전 입력이다. 재고 품목은 ID·이름·단위만 남긴다.
 * - 깨졌거나 모양이 다른 값은 버린다(외부 입력처럼 다시 확인한다).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PurchaseTempDraft, PurchaseTempDraftIngredient, PurchaseTempDraftRow } from '../types/purchaseTempDrafts';

/** 한 사용자·매장에 남기는 최대 건수 */
export const PURCHASE_TEMP_DRAFT_LIMIT = 5;
/** 이보다 오래된 임시 저장은 보여 주지 않고 다음 저장 때 정리한다 */
export const PURCHASE_TEMP_DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const KEY_PREFIX = 'purchase-temp-drafts:v1:';
const MAX_ROWS = 300;
const MAX_TEXT = 200;
// 적는 중인 글을 담으므로 입력 칸이 허용하는 모양만 확인한다(금액은 숫자만, 수량은 숫자·점). 저장 확인은 매입 저장 때 한다.
const DIGITS = /^\d{0,17}$/;
const QUANTITY = /^[\d.]{0,20}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// 읽고 고쳐 쓰는 저장·삭제가 겹치면 나중 쓰기가 앞의 변경을 덮으므로 하나씩 차례로 한다.
let writeChain: Promise<unknown> = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = writeChain.then(task, task);
  writeChain = run.catch(() => undefined);
  return run;
}

function key(userId: string, storeId: string): string {
  return `${KEY_PREFIX}${userId}:${storeId}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown, max = MAX_TEXT): value is string => typeof value === 'string' && value.length <= max;
const optionalText = (value: unknown): value is string | undefined => value === undefined || isText(value);

function readIngredient(value: unknown): PurchaseTempDraftIngredient | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value) || !isText(value.id) || !value.id || !isText(value.name) || !isText(value.unit)) return null;
  return { id: value.id, name: value.name, unit: value.unit };
}

function readRow(value: unknown): PurchaseTempDraftRow | null {
  if (!isRecord(value) || !isText(value.name) || !isText(value.amount) || !DIGITS.test(value.amount)
    || !isText(value.quantity) || !QUANTITY.test(value.quantity)
    || !optionalText(value.inputName) || !optionalText(value.category) || !optionalText(value.unit)) return null;
  const ingredient = readIngredient(value.ingredient);
  if (ingredient === null) return null;
  return {
    name: value.name, amount: value.amount, quantity: value.quantity,
    ...(value.inputName !== undefined ? { inputName: value.inputName } : {}),
    ...(value.category !== undefined ? { category: value.category } : {}),
    ...(value.unit !== undefined ? { unit: value.unit } : {}),
    ...(ingredient ? { ingredient } : {}),
  };
}

function readAmounts(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_ROWS || entries.some(([name, amount]) => !isText(name) || !isText(amount) || !DIGITS.test(amount))) return null;
  return Object.fromEntries(entries) as Record<string, string>;
}

const validRepeatDay = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isInteger(value) && ((value >= 1 && value <= 29) || value === 31));

function readDraft(value: unknown): PurchaseTempDraft | null {
  if (!isRecord(value) || !isText(value.id) || !value.id || !isText(value.savedAt) || Number.isNaN(Date.parse(value.savedAt))
    || !isText(value.date) || !ISO_DATE.test(value.date) || !isText(value.supplier) || !isText(value.type)
    || (value.mode !== 'items' && value.mode !== 'amounts') || !Array.isArray(value.rows) || value.rows.length > MAX_ROWS
    || !validRepeatDay(value.repeatDay)) return null;
  const rows = value.rows.map(readRow);
  const amounts = readAmounts(value.amounts);
  if (rows.some(row => row === null) || !amounts) return null;
  return {
    id: value.id, savedAt: value.savedAt, date: value.date, supplier: value.supplier, mode: value.mode, type: value.type,
    rows: rows as PurchaseTempDraftRow[], amounts, repeatDay: value.repeatDay,
  };
}

function fresh(draft: PurchaseTempDraft, now: Date): boolean {
  return now.getTime() - Date.parse(draft.savedAt) <= PURCHASE_TEMP_DRAFT_MAX_AGE_MS;
}

function parse(raw: string | null, now: Date): PurchaseTempDraft[] {
  if (!raw) return [];
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(value)) return [];
  return value.map(readDraft).filter((draft): draft is PurchaseTempDraft => !!draft && fresh(draft, now));
}

/** 최근에 남긴 것부터. 사용자·매장이 비면 빈 목록. */
export async function listPurchaseTempDrafts(userId: string, storeId: string, now = new Date()): Promise<PurchaseTempDraft[]> {
  if (!userId || !storeId) return [];
  const drafts = parse(await AsyncStorage.getItem(key(userId, storeId)), now);
  return [...drafts].sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
}

/** 같은 ID는 바꿔 쓰고 맨 앞에 둔다. 최대 건수를 넘으면 오래된 것부터 뺀다. 남긴 뒤의 목록을 돌려준다. */
export async function savePurchaseTempDraft(userId: string, storeId: string, draft: PurchaseTempDraft, now = new Date()): Promise<PurchaseTempDraft[]> {
  if (!userId || !storeId) throw new Error('PURCHASE_TEMP_DRAFT_SCOPE_REQUIRED');
  const clean = readDraft(draft);
  if (!clean) throw new Error('PURCHASE_TEMP_DRAFT_INVALID');
  return serialized(async () => {
    const others = (await listPurchaseTempDrafts(userId, storeId, now)).filter(item => item.id !== clean.id);
    const next = [clean, ...others].slice(0, PURCHASE_TEMP_DRAFT_LIMIT);
    await AsyncStorage.setItem(key(userId, storeId), JSON.stringify(next));
    return next;
  });
}

export async function removePurchaseTempDraft(userId: string, storeId: string, id: string): Promise<PurchaseTempDraft[]> {
  if (!userId || !storeId) return [];
  return serialized(async () => {
    const next = (await listPurchaseTempDrafts(userId, storeId)).filter(item => item.id !== id);
    if (next.length) await AsyncStorage.setItem(key(userId, storeId), JSON.stringify(next));
    else await AsyncStorage.removeItem(key(userId, storeId));
    return next;
  });
}

/** 로그아웃 때 그 사용자의 모든 매장 임시 저장을 지운다. 다른 사용자·다른 설정 값은 건드리지 않는다. */
export async function clearPurchaseTempDraftsForUser(userId: string): Promise<void> {
  if (!userId) return;
  const prefix = `${KEY_PREFIX}${userId}:`;
  await serialized(async () => {
    const keys = (await AsyncStorage.getAllKeys()).filter(item => item.startsWith(prefix));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  });
}
