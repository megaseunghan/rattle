/** 단가 입력을 숫자로. 빈칸·숫자가 아닌 값·음수는 '모름'(null)으로 두어 0원과 구분한다. */
export function parsePriceOrNull(input: string): number | null {
  const text = input.trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
