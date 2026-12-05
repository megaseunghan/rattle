/* design-system: DESIGN.md — 합류 승인·직원 정보의 수습 시트 계산(순수 함수). 3개월은 90일이 아니라 lib/payroll의 달력 개월 계산을 쓴다. */
import {
  addDays, addMonthsInclusiveEnd, canReduceProbationPay, DEFAULT_PROBATION_RATE, isBelowProbationFloor, isBelowProbationMinimum, isIsoDate,
  maxProbationEnd, minimumWageFor, PayrollStandardMissingError, probationConditionUnanswered, type MinimumWageInput, type ProbationConditions,
} from '../../payroll';

export type ProbationMonths = 1 | 2 | 3;
export const PROBATION_QUICK_MONTHS: readonly ProbationMonths[] = [1, 2, 3];

/** 시트가 다루는 값. rate는 1~100 사이 %를 문자열로 둔다(입력 중). */
export interface ProbationDraft {
  isProbation: boolean;
  endsOn: string;
  ratePercent: string;
}

/** 입사일부터 n개월의 마지막 날(N개월 뒤 같은 날 하루 전, 없는 날이면 그달 말일). */
export function probationQuickEnd(joinedAt: string, months: ProbationMonths): string {
  return addMonthsInclusiveEnd(joinedAt, months);
}

/** 매장 기본 기간으로 계산한 첫 마지막 날. 매장 기본이 없으면 3개월 끝. */
export function defaultProbationEnd(joinedAt: string, storeMonths: ProbationMonths | null | undefined): string {
  return storeMonths ? probationQuickEnd(joinedAt, storeMonths) : maxProbationEnd(joinedAt);
}

/** 고를 수 있는 범위(입사일 ~ 3개월 끝) 안으로 맞춘다. */
export function clampProbationEnd(endsOn: string, joinedAt: string): string {
  const max = maxProbationEnd(joinedAt);
  if (!isIsoDate(endsOn) || endsOn > max) return max;
  return endsOn < joinedAt ? joinedAt : endsOn;
}

/** 입사일부터 마지막 날까지 일수(양 끝 포함). */
export function probationSpanDays(joinedAt: string, endsOn: string): number {
  const start = Date.UTC(+joinedAt.slice(0, 4), +joinedAt.slice(5, 7) - 1, +joinedAt.slice(8, 10));
  const end = Date.UTC(+endsOn.slice(0, 4), +endsOn.slice(5, 7) - 1, +endsOn.slice(8, 10));
  return Math.round((end - start) / 86_400_000) + 1;
}

/** 비율(0~1)을 화면 %로. 매장 기본이 없으면 90. */
export function ratePercentOf(rate: number | string | null | undefined): string {
  const value = Number(rate);
  const safe = rate != null && Number.isFinite(value) && value > 0 && value <= 1 ? value : DEFAULT_PROBATION_RATE;
  return String(Math.round(safe * 1000) / 10);
}

/** 입력한 %를 비율로. 1~100(소수 한 자리까지)이 아니면 null. */
export function parseRatePercent(text: string): number | null {
  const cleaned = text.trim();
  if (!/^\d{1,3}(\.\d)?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return value >= 1 && value <= 100 ? Math.round(value * 10) / 1000 : null;
}

export function isStoreDefaultRate(text: string, storeRate: number | null | undefined): boolean {
  const parsed = parseRatePercent(text);
  return parsed != null && ratePercentOf(parsed) === ratePercentOf(storeRate);
}

/** 수습 시트를 열 때의 첫 값. */
export function initialProbationDraft(input: {
  isProbation: boolean; endsOn: string | null | undefined; rate: number | string | null | undefined;
  joinedAt: string; storeMonths: ProbationMonths | null | undefined; storeRate: number | null | undefined;
}): ProbationDraft {
  const valid = isIsoDate(input.joinedAt);
  const endsOn = !valid ? '' : input.endsOn ? clampProbationEnd(input.endsOn, input.joinedAt) : defaultProbationEnd(input.joinedAt, input.storeMonths);
  return { isProbation: input.isProbation, endsOn, ratePercent: ratePercentOf(input.isProbation && input.rate != null ? input.rate : input.storeRate) };
}

/** 달력에서 한 달을 그릴 때의 칸: 앞쪽 빈칸 수와 날짜들. */
export function calendarCells(year: number, month: number): { leading: number; dates: string[] } {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  return { leading: first.getUTCDay(), dates: Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`) };
}

export function shiftMonth(year: number, month: number, offset: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + offset;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export interface ProbationWageInput {
  isPart: boolean;
  hourlyWage: number | null;
  monthlySalary: number | null;
  weeklyMinutes: number | null;
  weeklyRestIncluded: boolean | null;
}

/** 수습 비율을 적용한 금액이 최저임금 90%보다 적은지. 기준이 없거나 비교할 수 없으면 false(막지 않고 안내에만 쓴다). */
export function probationBelowFloor(wage: ProbationWageInput, rate: number, date: string): boolean {
  let minimum: number;
  try { minimum = minimumWageFor(date); }
  catch (error) { if (error instanceof PayrollStandardMissingError) return false; throw error; }
  return wage.isPart
    ? wage.hourlyWage != null && isBelowProbationFloor({ hourlyWage: wage.hourlyWage * rate, weeklyRestIncluded: wage.weeklyRestIncluded, weeklyMinutes: wage.weeklyMinutes }, minimum)
    : wage.monthlySalary != null && isBelowProbationFloor({ monthlySalary: wage.monthlySalary * rate, weeklyMinutes: wage.weeklyMinutes }, minimum);
}

/**
 * 최저임금 90% 안내 문구(확정 시안 join-v9, 2026-11-28 사용자 결정: '줄 수 없어요' 대신 '위험해요').
 * 막지 않고 안내만 한다. 시급(주휴 별도)이면 금액을 함께 적고, 월급·주휴 포함 시급은 비교 금액이 달라 금액을 빼요.
 */
export function probationFloorNotice(wage: ProbationWageInput, rate: number, date: string): string | null {
  if (!probationBelowFloor(wage, rate, date)) return null;
  const tail = '수습이어도 이보다 적게 주면 위험해요. 그래도 저장할 수 있어요.';
  if (wage.isPart && wage.hourlyWage != null && wage.weeklyRestIncluded !== true) {
    const floor = Math.ceil(minimumWageFor(date) * PROBATION_FLOOR_RATE);
    return `수습 중 시급 ${wonText(wage.hourlyWage * rate)}은 최저임금의 90%(${wonText(floor)})보다 적어요. ${tail}`;
  }
  const label = wage.isPart ? '시급' : '월 기본급';
  const base = wage.isPart ? wage.hourlyWage : wage.monthlySalary;
  return `수습 중 ${label} ${wonText((base ?? 0) * rate)}은 최저임금의 90%보다 적어요. ${tail}`;
}

const PROBATION_FLOOR_RATE = 0.9;
function wonText(value: number): string { return `${Math.round(value).toLocaleString('ko-KR')}원`; }

/** 예시 금액 한 줄(‘시급 10,000원이면 수습 중 9,000원이에요.’). */
export function probationExample(wage: ProbationWageInput, rate: number): string | null {
  const base = wage.isPart ? wage.hourlyWage : wage.monthlySalary;
  if (base == null || !Number.isFinite(base) || base <= 0) return null;
  const label = wage.isPart ? '시급' : '월 기본급';
  return `${label} ${base.toLocaleString('ko-KR')}원이면 수습 중 ${Math.round(base * rate).toLocaleString('ko-KR')}원이에요.`;
}

/** 수습 마지막 날 다음 날(급여가 원래대로 돌아오는 날). */
export function probationReturnDate(endsOn: string): string {
  return addDays(endsOn, 1);
}

/** 수습 조건 두 질문의 답(null = 아직 답하지 않음). */
export interface ProbationAnswers {
  contract1y: boolean | null;
  simpleLabor: boolean | null;
}

export function answersOf(conditions: ProbationConditions | null | undefined): ProbationAnswers {
  return { contract1y: conditions?.probation_contract_1y ?? null, simpleLabor: conditions?.probation_simple_labor ?? null };
}

export function conditionsOf(answers: ProbationAnswers): Required<ProbationConditions> {
  return { probation_contract_1y: answers.contract1y, probation_simple_labor: answers.simpleLabor };
}

/** 회색 안내 한 덩어리(굵은 제목 + 본문). */
export interface ProbationNotice { title: string; body: string }

function probationWageInput(wage: ProbationWageInput, rate: number): MinimumWageInput | null {
  if (wage.isPart) return wage.hourlyWage == null ? null : { hourlyWage: wage.hourlyWage * rate, weeklyRestIncluded: wage.weeklyRestIncluded, weeklyMinutes: wage.weeklyMinutes };
  return wage.monthlySalary == null ? null : { monthlySalary: wage.monthlySalary * rate, weeklyMinutes: wage.weeklyMinutes };
}

/**
 * 수습 조건(계약 1년 이상·단순 업무 아님)이 맞지 않거나 답하지 않았으면 최저임금 100%와 비교한다(시안 O7).
 * 조건이 맞으면 null(기존 90% 안내 probationFloorNotice를 쓴다). 막지 않고 안내만 한다.
 */
export function probationConditionNotice(wage: ProbationWageInput, rate: number, date: string, conditions: ProbationConditions): ProbationNotice | null {
  if (canReduceProbationPay(conditions)) return null;
  let minimum: number;
  try { minimum = minimumWageFor(date); }
  catch (error) { if (error instanceof PayrollStandardMissingError) return null; throw error; }
  const input = probationWageInput(wage, rate);
  if (!input || !isBelowProbationMinimum(input, minimum, conditions)) return null;
  const title = wage.isPart ? '수습 시급이 최저임금보다 적어요' : '수습 중 월 기본급이 최저임금보다 적어요';
  const limit = wage.isPart ? `최저임금 ${wonText(minimum)}보다` : '최저임금보다';
  if (conditions.probation_simple_labor === true) return { title, body: `설거지·주방 보조만 하는 직원은 수습 중에도 ${limit} 적게 줄 수 없어요.` };
  if (conditions.probation_contract_1y === false) return { title, body: `근로계약 기간이 1년 미만이면 수습 중에도 ${limit} 적게 줄 수 없어요.` };
  return { title, body: `위 두 가지에 답해 주세요. 조건에 맞지 않으면 수습 중에도 ${limit} 적게 줄 수 없어요.` };
}

/** 시트·직원 정보의 수습 안내: 조건이 맞으면 90% 기준, 아니면(미답 포함) 100% 기준. */
export function probationMinimumNotice(wage: ProbationWageInput, rate: number, date: string, conditions: ProbationConditions): ProbationNotice | null {
  if (!canReduceProbationPay(conditions)) return probationConditionNotice(wage, rate, date, conditions);
  const floor = probationFloorNotice(wage, rate, date);
  return floor ? { title: '', body: floor } : null;
}

/** 이미 수습 중인데 두 질문에 답하지 않았는지('수습 조건 확인하기'를 붙인다). */
export function needsProbationAnswers(employee: { is_probation: boolean } & ProbationConditions): boolean {
  return employee.is_probation && probationConditionUnanswered(employee);
}
