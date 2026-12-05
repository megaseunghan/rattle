/**
 * 결원·대타·주휴 조회 키와 저장 뒤 무효화할 도메인(docs/intent/결원-대타-주휴-인건비.md).
 * 키는 ['rattle', scope, storeId, domain, …] 순서다(invalidateStoreData의 위치 기반 필터가 3번째 칸 domain을 본다).
 * 매장·기간을 키에 넣어 계정·매장·기간이 바뀌면 이전 응답이 섞이지 않게 한다. 금액은 메모리 캐시에만 있다.
 */
import { ATTENDANCE_WORK_CACHE_DOMAINS } from '../services/attendanceWorkCache';
import { queryKeys } from './client';

export const ABSENCE_DOMAINS = {
  /** 급여 마감 빠진 것·주휴 예상·마감 안내·상시 근로자 참고값 */
  payrollClose: 'payroll-close',
  /** 내 대타 상태(내 근무 탭 카드) */
  shiftCover: 'shift-cover',
  /** 날짜별 근무표 예외. 근무표 저장('schedule' 무효화)에도 같이 새로 받도록 근무표 도메인에 둔다 */
  dayExceptions: 'schedule',
  breakRules: 'break-rules',
  payReduction: 'pay-reduction',
} as const;

export const absenceKeys = {
  closeGaps: (scope: string, storeId: string, yearMonth: string) =>
    queryKeys.store(scope, storeId, ABSENCE_DOMAINS.payrollClose, 'gaps', yearMonth),
  weeklyRest: (scope: string, storeId: string, yearMonth: string) =>
    queryKeys.store(scope, storeId, ABSENCE_DOMAINS.payrollClose, 'weekly-rest', yearMonth),
  closeNotices: (scope: string, storeId: string, yearMonth: string) =>
    queryKeys.store(scope, storeId, ABSENCE_DOMAINS.payrollClose, 'notices', yearMonth),
  headcount: (scope: string, storeId: string) =>
    queryKeys.store(scope, storeId, ABSENCE_DOMAINS.payrollClose, 'headcount'),
  dayExceptions: (scope: string, storeId: string, from: string, to: string) =>
    queryKeys.store(scope, storeId, ABSENCE_DOMAINS.dayExceptions, 'day-exceptions', from, to),
  shiftCoverState: (scope: string, storeId: string) =>
    queryKeys.store(scope, storeId, ABSENCE_DOMAINS.shiftCover, 'mine'),
  breakRules: (scope: string, storeId: string) =>
    queryKeys.store(scope, storeId, ABSENCE_DOMAINS.breakRules, 'current'),
  payReductions: (scope: string, storeId: string) =>
    queryKeys.store(scope, storeId, ABSENCE_DOMAINS.payReduction, 'list'),
};

/** 명세 금액이 바뀌는 저장 뒤: 그 달 명세·일별 근무·마감 빠진 것·주휴 예상·손익(인건비). */
export const PAY_CHANGE_DOMAINS: readonly string[] = [
  'payroll', 'daily-work', ABSENCE_DOMAINS.payrollClose,
  'financial', 'detailed-financial', 'shared-payroll', 'shared-employee-pay', 'shared-financial-summary',
  'attendance-work-record', 'attendance-work-issues',
];

/** 쉰 날 답·매장이 쉰 날: 금액 + 근무 보드·달력의 예외 줄. */
export const REST_DAY_DOMAINS: readonly string[] = [...PAY_CHANGE_DOMAINS, ABSENCE_DOMAINS.dayExceptions];

/** 주휴 확인. */
export const WEEKLY_REST_DOMAINS: readonly string[] = PAY_CHANGE_DOMAINS;

/** '휴게 못 줬어요': 그날 일별 근무가 다시 계산된다. */
export const BREAK_WAIVE_DOMAINS: readonly string[] = PAY_CHANGE_DOMAINS;

/** 휴게 기준 저장: 지난 날짜는 다시 계산하지 않으므로 기준 조회만. */
export const BREAK_RULE_DOMAINS: readonly string[] = [ABSENCE_DOMAINS.breakRules];

/** 대타 신청·수락·취소: 내 근무 달력·근무 보드(예외 줄)·대타 상태·알림·마감 쉰 날 후보. */
export const SHIFT_COVER_DOMAINS: readonly string[] = [
  ABSENCE_DOMAINS.shiftCover, ABSENCE_DOMAINS.dayExceptions, 'notifications', ABSENCE_DOMAINS.payrollClose,
];

/** 출퇴근 정정 승인·관리자 기록(v2): 기존 v1 무효화 + 감액 확인 요청·마감 빠진 것·금액. */
export const ATTENDANCE_CHANGE_DOMAINS: readonly string[] = [...new Set([
  ...ATTENDANCE_WORK_CACHE_DOMAINS, 'attendance-corrections', 'shared-attendance-requests',
  ABSENCE_DOMAINS.payReduction, ...PAY_CHANGE_DOMAINS,
])];

/** 감액 정정 동의·거절·관리자 기록: 반영되면 출퇴근·일별 근무·명세가 바뀐다. */
export const PAY_REDUCTION_DOMAINS: readonly string[] = [...new Set([...ATTENDANCE_CHANGE_DOMAINS, 'notifications'])];
