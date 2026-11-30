import { router } from 'expo-router';
import type { ScopeTarget, SectionName, TabName } from '../contexts/TabPagerContext';

/** 더보기 바로가기 화면의 이름과 경로. 상단 바 '매장 이름 › 화면 이름'에 같은 이름을 쓴다. */
export const SECTIONS: Record<SectionName, { label: string; path: string }> = {
  sales: { label: '매출', path: '/pos' },
  purchases: { label: '매입', path: '/purchases' },
  expenses: { label: '비용', path: '/expenses' },
  stock: { label: '재고', path: '/stock' },
  recipes: { label: '레시피', path: '/recipes' },
  payroll: { label: '인건비', path: '/payroll' },
};

const TABS: readonly TabName[] = ['home', 'work', 'more'];

export function isTabName(target: string | undefined): target is TabName {
  return !!target && (TABS as readonly string[]).includes(target);
}

export function isSectionName(target: string | undefined): target is SectionName {
  return !!target && Object.prototype.hasOwnProperty.call(SECTIONS, target);
}

/** 바로가기 화면을 연다. month('YYYY-MM')를 주면 그 달로 연다. */
export function openSection(section: SectionName, month?: string): void {
  const { path } = SECTIONS[section];
  if (month) router.push({ pathname: path, params: { month } } as never);
  else router.push(path as never);
}

export type { ScopeTarget };
