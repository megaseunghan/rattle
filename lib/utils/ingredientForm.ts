/**
 * S40 품목 정보·S41 품목 추가 입력 검사와 안내 문구(2026-12-03 질문함 RQ-42 시안).
 * 오류는 창 대신 칸 아래에 보이고, 화면은 첫 오류 칸으로 올라간다.
 * S41은 재고·기준을 품목 단위(g·ml 등)로 적고 아래 '= 10봉지'를 보인다.
 * S40은 저장된 묶음이 있으면 묶음 수로 적고 아래 '= 10,000g'을 보인다(RQ-43 A). 저장은 언제나 품목 단위.
 */
import { formatQuantity, josa, parseQuantityInput } from './stockCheck';
import { packsToQuantity, parsePackCountInput, wholePacks, type Pack } from './pack';

export type IngredientField = 'name' | 'pack' | 'current' | 'min' | 'price';
export type IngredientFormErrors = Partial<Record<IngredientField, string>>;

/** 화면 위에서 아래 순서. 첫 오류 칸으로 올라갈 때 쓴다. */
export const INGREDIENT_FIELD_ORDER: readonly IngredientField[] = ['name', 'pack', 'current', 'min', 'price'];

export const UNIT_HELP = '레시피에서는 같은 종류 단위로 바꿔 계산해요. oz는 무게 온스(약 28.35g)예요.';
export const AMOUNT_HELP = "남은 양이 기준 이하가 되면 재고 화면에 '적어요'로 보여요.";
export const PART_TIME_HELP = '이름·단위·기준은 사장·점장·직원이 고쳐요.';

const AMOUNT_ERROR = '0 이상 숫자로 적어 주세요.';
const PRICE_ERROR = '0원 이상 숫자로 적어 주세요.';

/** 남은 양·기준 칸. 빈칸은 0, 숫자가 아니거나 음수면 null(오류). 쉼표는 지운다. */
export function parseAmountOrZero(text: string): number | null {
  return text.trim() === '' ? 0 : parseQuantityInput(text);
}

/** 단가 칸. 빈칸은 '모름'(null), 숫자가 아니거나 음수면 'invalid'. 0원과 모름을 구분한다. */
export function parsePriceInput(text: string): number | null | 'invalid' {
  const cleaned = text.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 ? value : 'invalid';
}

export interface IngredientFormInput {
  name: string;
  currentText: string;
  minText: string;
  priceText: string;
  pack: Pack | null | 'invalid';
  packLabel: string;
  /** 사장·점장·직원만 이름·기준·묶음을 고친다. 파트타이머는 남은 양만 검사한다. */
  canManage: boolean;
  /** 파트타이머는 단가를 보지도 보내지도 않는다. */
  canSeePrice: boolean;
  /** S40 묶음 품목은 남은 양·기준을 묶음 수로 적는다(RQ-43 A). 없으면 품목 단위. */
  entryPack?: Pack | null;
}

export function validateIngredientForm(input: IngredientFormInput): IngredientFormErrors {
  const errors: IngredientFormErrors = {};
  if (input.canManage && !input.name.trim()) errors.name = '품목 이름을 적어 주세요.';
  if (input.canManage && input.pack === 'invalid') errors.pack = `한 ${input.packLabel}에 든 양을 0보다 큰 숫자로 적어 주세요.`;
  const pack = input.entryPack ?? null;
  if (amountTextToBase(input.currentText, pack, 'current') === null) {
    errors.current = pack ? `${pack.label} 수를 0 이상 정수로 적어 주세요.` : AMOUNT_ERROR;
  }
  if (input.canManage && amountTextToBase(input.minText, pack, 'min') === null) errors.min = AMOUNT_ERROR;
  if (input.canManage && input.canSeePrice && parsePriceInput(input.priceText) === 'invalid') errors.price = PRICE_ERROR;
  return errors;
}

export function firstErrorField(errors: IngredientFormErrors): IngredientField | null {
  return INGREDIENT_FIELD_ORDER.find(field => !!errors[field]) ?? null;
}

/** 단위를 바꾸면 숫자는 그대로 두고 알린다(자동으로 바꾸지 않음). 단위 이름은 모두 받침 없이 읽혀 '로'를 쓴다. */
export function unitChangeNotice(before: string, after: string): string | null {
  if (!before || before === after) return null;
  return `단위를 ${before}에서 ${after}로 바꿨어요. 숫자는 그대로예요 — 새 단위에 맞는지 봐 주세요.`;
}

/** 단가 칸 아래 설명(RQ-42: 매입 기준으로 바뀌고 레시피 원가에 쓰인다). */
export function priceHelp(unit: string): string {
  const u = unit || '개';
  return `이 품목이 든 매입을 저장하면 그 매입의 1${u}당 값으로 바뀌어요. 레시피 원가는 '재료 양 × 이 단가'로 계산해요. 모르면 비워 두세요 — 원가에 '확인 필요'로 보여요.`;
}

/** 묶음이 있으면 단가 아래 '1봉지 = 28,000원'. 단가를 모르거나 잘못 적었으면 숨긴다. */
export function packPriceHint(priceText: string, pack: Pack | null): string | null {
  const price = parsePriceInput(priceText);
  if (!pack || price === null || price === 'invalid') return null;
  return `1${pack.label} = ${Math.round(price * pack.size).toLocaleString('ko-KR')}원`;
}

/** 파트타이머 남은 양 칸 아래. 묶음이면 '= 10,000g · 적어요 기준 2봉지', 아니면 '적어요 기준 2,000g'. base는 저장할 양. */
export function partTimeAmountHint(base: number | null, minLabel: string, unit: string, pack: Pack | null): string {
  const min = `적어요 기준 ${minLabel}`;
  if (!pack || base === null) return min;
  return `= ${formatQuantity(base)}${unit} · ${min}`;
}

/**
 * S40 남은 양·기준 칸의 처음 글(RQ-43 A, 2026-12-03). 저장된 묶음이 있으면 묶음 수로 보인다.
 * 남은 양은 재고 세기 시트와 같이 온전한 묶음만 센다(뜯은 묶음은 이미 쓴 것, RQ-25).
 * 기준은 묶음의 소수 둘째 자리까지 보인다(1,500g / 1,000g → '1.5').
 */
export function initialAmountTexts(current: number, min: number, pack: Pack | null): { current: string; min: string } {
  // 묶음이 없으면 저장값 그대로(반올림하지 않음). 묶음 기준은 소수 둘째 자리까지, 손대지 않으면 저장값을 보낸다.
  if (!pack) return { current: String(current), min: String(min) };
  return { current: String(wholePacks(current, pack)), min: formatQuantity(min / pack.size).replace(/,/g, '') };
}

/**
 * 칸 글 → 저장할 품목 단위 양. 빈칸은 0. 묶음이면 남은 양은 정수 묶음 수, 기준은 소수 묶음 수도 받는다.
 * 잘못 적었으면 null.
 */
export function amountTextToBase(text: string, pack: Pack | null, kind: 'current' | 'min'): number | null {
  if (text.trim() === '') return 0;
  if (!pack) return parseQuantityInput(text);
  const count = kind === 'current' ? parsePackCountInput(text) : parseQuantityInput(text);
  return count === null ? null : packsToQuantity(count, pack);
}

/** 묶음 칸 아래 '= 10,000g'. */
export function baseAmountHint(base: number | null, unit: string): string | null {
  return base === null ? null : `= ${formatQuantity(base)}${unit}`;
}

/** 묶음 품목 남은 양 카드 아래: '뜯은 봉지는 이미 쓴 것으로 쳐요(재고 세기와 같아요).' */
export function openedPackHelp(pack: Pack): string {
  return `뜯은 ${pack.label}${josa(pack.label, '은', '는')} 이미 쓴 것으로 쳐요(재고 세기와 같아요).`;
}

/** 묶음 설정을 바꿨을 때: 남은 양은 저장된 묶음으로 적는다(입력 중 묶음 크기가 바뀌어 숫자가 흔들리지 않게). */
export function savedPackEntryNotice(pack: Pack, unit: string): string {
  return `남은 양은 저장된 묶음(한 ${pack.label} ${formatQuantity(pack.size)}${unit})으로 적어요. 바꾼 묶음은 저장한 뒤부터 써요.`;
}

/** '한 봉지 1,000g' */
export function packSizeLabel(pack: Pack, unit: string): string {
  return `한 ${pack.label} ${formatQuantity(pack.size)}${unit}`;
}
