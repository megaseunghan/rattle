import type { EmploymentType, FinancialShareScope } from '../../types';

export const FINANCIAL_SHARE_OPTIONS: { value: FinancialShareScope; title: string; description: string }[] = [
  { value: 'regular_only', title: '직원에게만 공유', description: '승인된 월급제 직원에게 보여줘요.' },
  { value: 'all_staff', title: '직원과 파트타이머에게 공유', description: '직원·파트타이머 모두에게 보여줘요.' },
  { value: 'none', title: '공유하지 않기', description: '구성원은 업무와 본인 급여만 확인해요.' },
];

export function allowsFinancialSharing(scope: FinancialShareScope | undefined, employment: EmploymentType | null | undefined): boolean {
  return !!employment && (scope === 'all_staff' || (scope === 'regular_only' && employment === 'regular'));
}

export function isFinancialRoute(path: string): boolean {
  return /^\/(pos|purchases|expenses|profit-loss)(\/|$)/.test(path);
}

export interface FinancialRouteAccess {
  canReadFinancials: boolean;
  canManageStore: boolean;
  storeRole?: string | null;
}

/**
 * 손익 화면 경로를 막을지. 손익 공유가 없으면 모두 막는다. 파트타이머는 공유받으면 매출·비용을 보기만 하고,
 * 매입은 목록(`/purchases`, 품목 이름만)만 열고 등록·상세(`/purchases/<무엇이든>`)는 막는다
 * (권한 표 ③ 2026-12-03, PN2 2026-12-05, docs/intent/점장-권한.md). 화면 안의 쓰기 버튼은 각 화면이 숨기고 서버 RLS가 막는다.
 */
export function isBlockedFinancialRoute(path: string, access: FinancialRouteAccess): boolean {
  if (!isFinancialRoute(path)) return false;
  if (!access.canReadFinancials) return true;
  return !access.canManageStore && access.storeRole === 'part_timer' && /^\/purchases\/[^/?]/.test(path);
}
