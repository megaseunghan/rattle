import { DEFAULT_HOME_WORKFLOW, homeFinancialAccess, isHomeWorkflow, visibleHomeActionIds } from '../../lib/utils/homeWorkflow';
it('빈 단계와 순서가 있는 유효한 설정을 허용한다', () => {
  expect(isHomeWorkflow(DEFAULT_HOME_WORKFLOW)).toBe(true);
  expect(isHomeWorkflow({ open: [], business: ['stock', 'purchase'], close: [] })).toBe(true);
});
it('누락, 중복, 알 수 없는 기능과 추가 필드를 거부한다', () => {
  for (const value of [null, [], {}, { open: [], business: [] }, { open: ['stock', 'stock'], business: [], close: [] }, { open: ['payroll_admin'], business: [], close: [] }, { ...DEFAULT_HOME_WORKFLOW, extra: [] }]) expect(isHomeWorkflow(value)).toBe(false);
});

describe('홈 할 일 노출(사용자 결정 2026-12-02)', () => {
  const all = ['stock', 'purchase', 'recipes', 'sales', 'expenses'] as const;
  it('재무 바로가기를 쓰는 역할은 모두 본다', () => {
    expect(visibleHomeActionIds(all, { canUseFinancialTabs: true, canViewSales: true })).toEqual([...all]);
  });
  it('손익을 공유받은 파트타이머는 재무 항목 중 매출 확인만 본다', () => {
    expect(visibleHomeActionIds(all, { canUseFinancialTabs: false, canViewSales: true })).toEqual(['stock', 'sales']);
  });
  it('손익을 공유받지 않으면 재무 항목을 모두 숨긴다', () => {
    expect(visibleHomeActionIds(all, { canUseFinancialTabs: false, canViewSales: false })).toEqual(['stock']);
  });
});

describe('홈 재무 칸 권한(역할·손익 공유 → 칸 노출)', () => {
  it.each([
    ['사장', { canReadFinancials: true, canManageStore: true, storeRole: 'owner' }, { canUseFinancialTabs: true, canViewSales: true }],
    ['공유받은 정규직', { canReadFinancials: true, canManageStore: false, storeRole: 'employee' }, { canUseFinancialTabs: true, canViewSales: true }],
    ['공유받은 파트타이머', { canReadFinancials: true, canManageStore: false, storeRole: 'part_timer' }, { canUseFinancialTabs: false, canViewSales: true }],
    ['공유받지 못한 파트타이머', { canReadFinancials: false, canManageStore: false, storeRole: 'part_timer' }, { canUseFinancialTabs: false, canViewSales: false }],
    ['공유받지 못한 정규직', { canReadFinancials: false, canManageStore: false, storeRole: 'employee' }, { canUseFinancialTabs: false, canViewSales: false }],
    ['권한 확인 중(역할 없음)', { canReadFinancials: false, canManageStore: false, storeRole: null }, { canUseFinancialTabs: false, canViewSales: false }],
  ] as const)('%s', (_label, access, expected) => {
    expect(homeFinancialAccess(access)).toEqual(expected);
  });
});
