import { createContext, useContext } from 'react';

/** 하단 탭 3개(DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」). */
export type TabName = 'home' | 'work' | 'more';
/** 더보기 바로가기로 들어가는 각각 따로 화면. 경로는 lib/navigation/sections.ts. */
export type SectionName = 'sales' | 'purchases' | 'expenses' | 'stock' | 'recipes' | 'payroll';
/** 매장을 고른 뒤 갈 곳: 하단 탭이거나 바로가기 화면. */
export type ScopeTarget = TabName | SectionName;
export type HomeMode = 'dashboard' | 'store';

interface TabPagerContextValue {
  activeTab: TabName;
  goToTab: (tab: TabName) => void;
  /** 사장님 홈 탭 — 'dashboard'(통합 대시보드) / 'store'(선택한 매장의 일반 홈 화면) */
  homeMode: HomeMode;
  setHomeMode: (mode: HomeMode) => void;
  openStorePicker: (target?: ScopeTarget) => void;
  selectStoreScope: (storeId: string, target?: ScopeTarget) => Promise<void>;
  selectedMonth: string;
  setSelectedMonth: (month: string) => void;
  /** 확인할 일에서 진입한 뒤 완료 시 복원할 홈 범위. */
  returnScope?: 'all' | 'store';
  viewState?: Record<string, string>;
  setViewState?: (key: string, value: string) => void;
  employeeRegistration?: { storeId: string; id: number };
  consumeEmployeeRegistration?: () => void;
  /** Inner horizontal interaction owns a lock until all fingers end or its view unmounts. */
  innerGestureActive?: boolean;
  setPagerGestureActive?: (owner: string, active: boolean, allTouchesEnded?: boolean) => void;
  /** Compatible alias for the reviewed notification swipe implementation. */
  setAlertGestureActive?: (owner: string, active: boolean, allTouchesEnded?: boolean) => void;
}

export const TabPagerContext = createContext<TabPagerContextValue | null>(null);

export function useTabPager(): TabPagerContextValue {
  const ctx = useContext(TabPagerContext);
  if (!ctx) throw new Error('useTabPager must be used within TabPagerContext.Provider');
  return ctx;
}
