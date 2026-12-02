import { HomeActionId, HomePhase, HomeWorkflow } from '../../types';
export const HOME_PHASES: { id: HomePhase; title: string }[] = [
  { id: 'open', title: '오픈 준비' }, { id: 'business', title: '영업 중' }, { id: 'close', title: '마감 정리' },
];
export const HOME_ACTIONS: { id: HomeActionId; label: string; financial?: boolean }[] = [
  { id: 'open_check', label: '오픈 체크리스트' }, { id: 'close_check', label: '마감 체크리스트' },
  { id: 'weekday_check', label: '요일별 체크' }, { id: 'stock', label: '재고 확인' },
  { id: 'stock_edit', label: '재고 수량 수정' }, { id: 'schedule', label: '내 스케줄' },
  { id: 'purchase', label: '매입 등록', financial: true }, { id: 'recipes', label: '레시피 확인', financial: true },
  { id: 'sales', label: '매출 확인', financial: true }, { id: 'expenses', label: '비용 기록', financial: true },
];
export const DEFAULT_HOME_WORKFLOW: HomeWorkflow = {
  open: ['open_check', 'stock', 'schedule'], business: ['stock_edit', 'purchase', 'recipes', 'weekday_check'], close: ['close_check', 'sales', 'expenses'],
};
export function isHomeWorkflow(value: unknown): value is HomeWorkflow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 3 && HOME_PHASES.every(({ id }) => {
    const list = record[id];
    return Array.isArray(list) && list.length <= HOME_ACTIONS.length && new Set(list).size === list.length && list.every(action => HOME_ACTIONS.some(a => a.id === action));
  });
}

export interface HomeActionAccess {
  /** 매입·비용·레시피 같은 재무 바로가기를 쓰는 역할(손익을 공유받은 정규직 이상). */
  canUseFinancialTabs: boolean;
  /** 매출을 볼 수 있는지(손익 공유 범위 안이면 파트타이머도, 보기만). */
  canViewSales: boolean;
}

/** 홈 '오늘 할 일'에 보일 항목. '매출 확인'만은 손익을 공유받은 파트타이머에게도 보인다(사용자 결정 2026-12-02). */
export function visibleHomeActionIds(ids: readonly HomeActionId[], access: HomeActionAccess): HomeActionId[] {
  return ids.filter(id => access.canUseFinancialTabs || !HOME_ACTIONS.find(action => action.id === id)?.financial
    || (id === 'sales' && access.canViewSales));
}

export interface HomeRoleAccess {
  canReadFinancials: boolean;
  canManageStore: boolean;
  storeRole?: string | null;
}

/**
 * 홈 '오늘 할 일'의 재무 칸 권한. 파트타이머는 재무 바로가기(매입·레시피·비용)를 쓰지 않고,
 * 매출은 손익을 공유받으면 보기만 연다(사용자 결정 2026-12-02). 권한 확인 중·공유 안 됨이면 모두 닫는다.
 */
export function homeFinancialAccess({ canReadFinancials, canManageStore, storeRole }: HomeRoleAccess): HomeActionAccess {
  return {
    canUseFinancialTabs: canReadFinancials && (canManageStore || storeRole !== 'part_timer'),
    canViewSales: canReadFinancials,
  };
}
