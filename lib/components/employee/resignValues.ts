/* design-system: DESIGN.md 「직원 정보 수정(S05)」 — 직원에서 뺄 때 받는 마지막 근무일(순수 함수). */
import { isIsoDate } from '../../payroll';
import { formatKoreanDate } from '../pickers/dateParts';
import type { DeactivateResult } from '../../services/employees';

/** 입사일이 오늘 뒤인 직원(미리 등록했고 아직 일한 날이 없음) */
export function joinsLater(joinedAt: string | null | undefined, today: string): boolean {
  return !!joinedAt && isIsoDate(joinedAt) && joinedAt > today;
}

/**
 * 마지막 근무일이 쓸 수 있는 날인지. 입사일부터 오늘까지만 받는다. 문제가 없으면 null.
 * 입사 전 직원은 고를 날이 없으므로 입사일 그대로 두면 마지막 근무일 없이 뺀다(resignEmployee).
 */
export function resignDateError(date: string, joinedAt: string | null | undefined, today: string): string | null {
  if (!isIsoDate(date)) return '마지막 근무일을 골라 주세요.';
  if (joinsLater(joinedAt, today) && date === joinedAt) return null;
  if (date > today) return '마지막 근무일은 오늘이나 그 전으로 골라 주세요.';
  if (joinedAt && isIsoDate(joinedAt) && date < joinedAt) return `마지막 근무일은 입사일(${formatKoreanDate(joinedAt, { weekday: false })})과 같거나 그 뒤로 골라 주세요.`;
  return null;
}

/** 시트를 열 때 고를 날: 오늘. 입사일이 오늘 뒤면(미리 등록한 직원) 입사일. */
export function initialResignDate(joinedAt: string | null | undefined, today: string): string {
  return joinedAt && isIsoDate(joinedAt) && joinedAt > today ? joinedAt : today;
}

/** 휠 아래 한 줄: '12월 5일(금)까지 일했어요.' 입사 전 직원은 마지막 근무일 없이 뺀다고 알린다. */
export function resignCaption(date: string, today?: string): string {
  if (!isIsoDate(date)) return '';
  if (today && date > today) return '아직 입사 전이라 마지막 근무일 없이 직원에서 빼요.';
  return `${formatKoreanDate(date)}까지 일했어요.`;
}

export type ResignResult = DeactivateResult;

/**
 * 마지막 근무일과 함께 직원에서 뺀다 — 권한 검사가 있는 훅 함수(useEmployees.deactivate)로 한 번에 저장한다.
 * 서버에 마지막 근무일 칸이 없으면(적용 전) 서비스가 날짜 없이 빼기만 하고 resignedOnSaved=false를 돌려준다.
 */
export async function resignEmployee(args: {
  id: string; resignedOn: string; today: string;
  deactivate: (id: string, resignedOn?: string) => Promise<DeactivateResult>;
}): Promise<ResignResult> {
  // 입사 전 직원(고른 날이 오늘 뒤)은 일한 날이 없으므로 마지막 근무일 없이 뺀다.
  if (args.resignedOn > args.today) return args.deactivate(args.id);
  return args.deactivate(args.id, args.resignedOn);
}
