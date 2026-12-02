import type { SectionName } from '../../contexts/TabPagerContext';

/** 더보기 탭에서 누가 무엇을 보는지. 메뉴 숨김은 권한 검사가 아니다(경로 차단·서버 RLS는 따로 유지). */
export interface MoreAccess {
  /** 사장·점장(관리 권한). */
  canManageStore: boolean;
  isOwner: boolean;
  storeRole?: string | null;
  canReadFinancials: boolean;
}

export interface MenuRowSpec {
  id: string;
  label: string;
  icon: string;
  path: string;
}

/** 손익 화면(매출·매입·비용)을 열 수 있는지. 홈 할 일 바로가기와 같은 기준이다. */
export function canOpenFinancialSections(access: MoreAccess): boolean {
  return access.canReadFinancials && (access.canManageStore || access.storeRole !== 'part_timer');
}

/**
 * 바로가기 3×2(DESIGN.md 2026-11-30): 사장·점장 6개, 손익을 볼 수 있는 정규직 5개(인건비 없음),
 * 손익을 공유받은 파트타이머는 매출(보기만)·재고·레시피, 그 밖의 직원은 재고·레시피.
 * 파트타이머 매출은 손익 공유 설정을 따른다(사용자 결정 2026-12-02). 매입·비용 화면은 추가·삭제 버튼을 역할로 나누지 않아 열지 않는다.
 */
export function visibleShortcuts(access: MoreAccess): SectionName[] {
  if (access.canManageStore) return ['sales', 'purchases', 'expenses', 'stock', 'recipes', 'payroll'];
  if (canOpenFinancialSections(access)) return ['sales', 'purchases', 'expenses', 'stock', 'recipes'];
  if (access.canReadFinancials && access.storeRole === 'part_timer') return ['sales', 'stock', 'recipes'];
  return ['stock', 'recipes'];
}

/** 3칸 격자를 줄로 나눈다. 마지막 줄이 덜 차면 그 줄 칸들이 폭을 나눠 가져 빈칸이 생기지 않는다. */
export function shortcutRows<T>(items: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += 3) rows.push(items.slice(index, index + 3));
  return rows;
}

/** '매장 관리'(사장·점장) 또는 '내 매장'(직원) 묶음. */
export function storeMenuRows(access: MoreAccess): MenuRowSpec[] {
  const cleaning = { id: 'cleaning', label: '청소 체크리스트', icon: 'checkmark-done-outline', path: '/cleaning' };
  if (!access.canManageStore) return [cleaning];
  return [
    { id: 'members', label: '멤버 관리', icon: 'people-outline', path: '/settings/members' },
    cleaning,
    { id: 'store', label: '매장 정보', icon: 'storefront-outline', path: '/settings/store' },
    ...(access.isOwner ? [
      { id: 'manager', label: '점장 지정', icon: 'person-outline', path: '/settings/store-manager' },
      { id: 'sharing', label: '손익 공유 범위', icon: 'eye-outline', path: '/settings/store-visibility' },
    ] : []),
    { id: 'pos', label: '포스 연결', icon: 'desktop-outline', path: '/settings/pos-sync' },
    { id: 'scanner', label: '매장폰 등록', icon: 'time-outline', path: '/settings/scanner-pairing' },
  ];
}

/**
 * '계정' 묶음. 2026-11-30 결정은 알림 설정을 직원에게도 보이는 것이지만, 지금 설정 항목이 재고·매출 손익 알림뿐이라
 * 직원용 근무 알림 항목이 생길 때까지 사장·점장에게만 보인다.
 */
export function accountMenuRows({ isPreviewing, canChangePassword, canManageStore }: { isPreviewing: boolean; canChangePassword: boolean; canManageStore: boolean }): MenuRowSpec[] {
  return [
    ...(isPreviewing ? [] : [{ id: 'account', label: '내 계정', icon: 'person-outline', path: '/settings/account' }]),
    ...(canManageStore ? [{ id: 'notifications', label: '알림 설정', icon: 'notifications-outline', path: '/notifications/settings' }] : []),
    ...(canChangePassword ? [{ id: 'password', label: '비밀번호 변경', icon: 'lock-closed-outline', path: '/settings/password' }] : []),
  ];
}

export const ROLE_LABELS: Record<string, string> = { owner: '사장', manager: '점장', employee: '정규직', part_timer: '파트타이머' };
