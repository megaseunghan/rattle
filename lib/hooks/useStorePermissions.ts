import { useAuth } from '../contexts/AuthContext';

/** 관리 capability와 일반 직원의 재고·레시피 업무를 분리한다. */
export function useStorePermissions() {
  const { user, store, storeRole, permissionsReady, canManageStore, canReadFinancials, devPreviewMode } = useAuth();
  const ready = !!user && !!store && permissionsReady;
  const preview = devPreviewMode !== 'self';
  const isAdmin = ready && canManageStore;
  const regularWork = ready && (canManageStore || storeRole === 'employee');
  return {
    canReadFinancials, isAdmin, isPartTime: storeRole === 'part_timer', permissionsReady: ready,
    canReadRecipes: ready,
    canManageRecipes: regularWork && !preview,
    canManageStock: regularWork && !preview,
    canAdjustStock: ready && !preview,
    // 재료 단가·레시피 원가 보기: 사장·점장·정규직(파트타이머만 숨김, 권한 표 2026-12-03). 서버 get_* 함수와 같은 기준.
    canSeeCost: regularWork,
    // 매입·비용 쓰기(고정비·증빙 포함): 사장·점장·정규직, 손익 공유 매장(권한 표 ③ 2026-12-03). 서버 can_write_store_sales·financial_sharing_gate와 같은 기준.
    canWriteLedger: regularWork && !preview && !!canReadFinancials,
  };
}
