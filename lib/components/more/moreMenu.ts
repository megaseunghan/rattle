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

/** 손익 화면(매출·매입·비용)을 열 수 있는지. 손익 공유를 받으면 파트타이머도 보기만 연다(권한 표 ③ 2026-12-03). */
export function canOpenFinancialSections(access: MoreAccess): boolean {
  return access.canReadFinancials;
}

/**
 * 바로가기 3×2(DESIGN.md 2026-11-30): 사장·점장 6개, 손익을 볼 수 있는 정규직·파트타이머 5개(인건비 없음), 그 밖의 직원은 재고·레시피.
 * 파트타이머는 매출·매입·비용을 보기만 한다(권한 표 ③ 2026-12-03). 쓰기 버튼은 각 화면이 숨긴다.
 */
export function visibleShortcuts(access: MoreAccess): SectionName[] {
  if (access.canManageStore) return ['sales', 'purchases', 'expenses', 'stock', 'recipes', 'payroll'];
  if (canOpenFinancialSections(access)) return ['sales', 'purchases', 'expenses', 'stock', 'recipes'];
  return ['stock', 'recipes'];
}

/** 3칸 격자를 줄로 나눈다. 마지막 줄이 덜 차면 그 줄 칸들이 폭을 나눠 가져 빈칸이 생기지 않는다. */
export function shortcutRows<T>(items: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += 3) rows.push(items.slice(index, index + 3));
  return rows;
}

/** 매장 목록 화면 경로(더보기 '매장 변경'). 상단 바 매장 시트의 '매장 추가·참여하기'(app/(tabs)/_layout.tsx)도 같은 화면을 연다. */
export const STORE_LIST_PATH = '/(auth)/select-store';

/** '매장 관리'(사장·점장) 또는 '내 매장'(직원) 묶음. 맨 위 '매장 변경'은 모든 역할에게 보인다(2026-12-04). */
export function storeMenuRows(access: MoreAccess): MenuRowSpec[] {
  const switchStore = { id: 'switch', label: '매장 변경', icon: 'repeat-outline', path: STORE_LIST_PATH };
  const cleaning = { id: 'cleaning', label: '청소 체크리스트', icon: 'checkmark-done-outline', path: '/cleaning' };
  if (!access.canManageStore) return [switchStore, cleaning];
  return [
    switchStore,
    { id: 'members', label: '멤버 관리', icon: 'people-outline', path: '/settings/members' },
    cleaning,
    { id: 'store', label: '매장 정보', icon: 'storefront-outline', path: '/settings/store' },
    ...(access.isOwner ? [
      { id: 'manager', label: '점장 지정', icon: 'person-outline', path: '/settings/store-manager' },
      { id: 'sharing', label: '열람 설정', icon: 'eye-outline', path: '/settings/store-visibility' },
    ] : []),
    { id: 'pos', label: '포스 연결', icon: 'desktop-outline', path: '/settings/pos-sync' },
    { id: 'scanner', label: '매장폰', icon: 'time-outline', path: '/settings/scanner-pairing' },
  ];
}

/** 더보기 맨 위 프로필 카드가 여는 내 정보 화면. '계정' 묶음의 '내 계정' 줄을 대신한다(2026-12-04). */
export const ACCOUNT_PATH = '/settings/account';

/** '계정' 묶음. 알림 설정은 사람마다 본인 것을 고르므로 모든 역할에게 보인다(권한 표 ④, 2026-12-03). */
export function accountMenuRows({ canChangePassword }: { canChangePassword: boolean }): MenuRowSpec[] {
  return [
    { id: 'notifications', label: '알림 설정', icon: 'notifications-outline', path: '/notifications/settings' },
    ...(canChangePassword ? [{ id: 'password', label: '비밀번호 바꾸기', icon: 'lock-closed-outline', path: '/settings/password' }] : []),
  ];
}

export const ROLE_LABELS: Record<string, string> = { owner: '사장', manager: '점장', employee: '정규직', part_timer: '파트타이머' };
