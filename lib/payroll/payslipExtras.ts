/* 명세(PayrollSlip)·급여 CSV(payrollExport)가 함께 쓰는 순수 계산. 화면·파일 모듈을 불러오지 않는다. */
import type { Payroll } from '../../types';
import type { RegularWageSnapshot } from '../utils/regularWages';

/**
 * 명세에 따로 보일 금액(결원·대타·주휴 의도 문서). 모두 gross 안에 들어 있다:
 * 주휴수당(사장님이 확인해 더한 것)·유급 결근(파트)은 더한 금액, 결근 공제(정규직 하루치 공제)는 뺀 금액이다.
 * 0원이거나 모르면 null — 그 줄을 만들지 않는다(서버 적용 전 명세는 예전과 같은 출력).
 */
export interface PayslipExtras {
  weeklyRest: number | null;
  paidAbsence: number | null;
  absenceDeduction: number | null;
}

const positive = (value: number | null | undefined): number | null => {
  const amount = Math.round(Number(value ?? 0));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
};

/** 정규직 2판 스냅샷에서 공제로 표시한 날의 합(gross 계산과 같은 식: 기본급 × 계수 ÷ 그 달 일수, 합계 반올림). */
function snapshotDeduction(snapshot: RegularWageSnapshot | null | undefined): number | null {
  if (!snapshot || Number(snapshot.version) !== 2 || !Array.isArray(snapshot.days)) return null;
  const [year, month] = snapshot.year_month.split('-').map(Number);
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (!count) return null;
  return positive(snapshot.days.reduce((sum, day) => sum + (day.deducted ? day.base_salary * day.factor / count : 0), 0));
}

export function payslipExtras(payroll: Pick<Payroll, 'weekly_rest_pay' | 'paid_absence_pay' | 'regular_wage_snapshot'>): PayslipExtras {
  return {
    weeklyRest: positive(payroll.weekly_rest_pay),
    paidAbsence: positive(payroll.paid_absence_pay),
    absenceDeduction: snapshotDeduction(payroll.regular_wage_snapshot),
  };
}

export function hasPayslipExtras(extras: PayslipExtras): boolean {
  return extras.weeklyRest != null || extras.paidAbsence != null || extras.absenceDeduction != null;
}

/** 더하고 빼기 전 금액(gross − 주휴 − 유급 결근 + 결근 공제). 명세 첫 줄에 쓴다. */
export function payslipBaseAmount(gross: number, extras: PayslipExtras): number {
  return gross - (extras.weeklyRest ?? 0) - (extras.paidAbsence ?? 0) + (extras.absenceDeduction ?? 0);
}

