/** 열람 설정(S48, S34 손익 공유를 합침) 문구. 매장 정보(S39) 요약 줄과 같은 말을 쓴다. */
import type { FinancialShareScope, StoreVisibilityScopes } from '../../../types';
import type { FillOption } from '../store-fill/storeFillCopy';
import type { SettingTone } from './SettingParts';

export type VisibilityKey = keyof StoreVisibilityScopes;

export const SCOPE_LABELS: Record<FinancialShareScope, string> = {
  none: '공유 안 함', regular_only: '직원만', all_staff: '직원과 파트타이머',
};

export const SCOPE_OPTIONS: FillOption<FinancialShareScope>[] = [
  { value: 'none', title: SCOPE_LABELS.none, description: '구성원은 업무와 본인 급여만 봐요' },
  { value: 'regular_only', title: SCOPE_LABELS.regular_only, description: '월급제 직원에게 보여요' },
  { value: 'all_staff', title: SCOPE_LABELS.all_staff, description: '직원·파트타이머 모두에게 보여요' },
];

export interface VisibilityRowCopy {
  key: VisibilityKey;
  label: string;
  /** 줄 이름 아래 늘 보이는 한 줄: 무엇이 보이는지. */
  what: string;
  /** 시트 설명 둘째 줄. */
  extra?: string;
  /** 공유를 켜는 쪽을 고르면 시트에 보이는 안내(질문함 #46: 급여 공유는 직원에게 미리 알리기). */
  shareNotice?: string;
  icon: 'analytics-outline' | 'time-outline' | 'cash-outline';
  tone: SettingTone;
}

/** 급여 공유를 켤 때 안내(질문함 #46, 2026-12-04 사용자 확정). */
export const PAYROLL_SHARE_NOTICE = '켜면 같은 매장 구성원이 서로의 급여를 봐요. 점장님 급여도 보여요. 직원들에게 미리 알려 주세요.';

export const VISIBILITY_ROWS: VisibilityRowCopy[] = [
  { key: 'financial_share_scope', label: '손익', what: '매출·매입·비용·인건비·영업이익 합계', extra: '공유하지 않아도 체크리스트·근무표·본인 급여·재고는 그대로 써요.', icon: 'analytics-outline', tone: 'blue' },
  { key: 'attendance_share_scope', label: '다른 직원 근태', what: '출퇴근 시각·처리 상태', icon: 'time-outline', tone: 'green' },
  { key: 'payroll_share_scope', label: '다른 직원 급여', what: '세전액·시급', extra: '계좌·공제·상세 손익은 공유하지 않아요.',
    shareNotice: PAYROLL_SHARE_NOTICE, icon: 'cash-outline', tone: 'orange' },
];

/** '손익은 누가 볼까요?' — 받침에 맞춰 은/는. */
export function visibilitySheetTitle(label: string): string {
  const code = label.charCodeAt(label.length - 1) - 0xac00;
  const hasFinal = code >= 0 && code <= 11171 && code % 28 !== 0;
  return `${label}${hasFinal ? '은' : '는'} 누가 볼까요?`;
}

/** 매장 정보 '열람 설정' 줄: 값은 손익, 아래 한 줄은 근태·급여. */
export function visibilitySummary(scopes: StoreVisibilityScopes): { value: string; detail: string } {
  return {
    value: `손익 ${SCOPE_LABELS[scopes.financial_share_scope]}`,
    detail: `근태 ${SCOPE_LABELS[scopes.attendance_share_scope]} · 급여 ${SCOPE_LABELS[scopes.payroll_share_scope]}`,
  };
}
