import { allowsFinancialSharing, isBlockedFinancialRoute, isFinancialRoute } from '../../lib/utils/financialSharing';
it.each([
  ['none','regular',false], ['none','part_time',false], ['regular_only','regular',true], ['regular_only','part_time',false], ['all_staff','regular',true], ['all_staff','part_time',true], ['all_staff',null,false], [undefined,'regular',false],
] as const)('%s/%s financial access %s', (scope, employment, expected) => expect(allowsFinancialSharing(scope, employment)).toBe(expected));
it('financial deep links are denied while own payroll and work remain available', () => {
  ['/pos','/pos/2026-10-22','/purchases/new','/expenses','/profit-loss'].forEach(path => expect(isFinancialRoute(path)).toBe(true));
  ['/mypage/payslip','/mypage/schedule','/stock','/cleaning'].forEach(path => expect(isFinancialRoute(path)).toBe(false));
});

describe('손익 경로 차단(권한 표 ③ 2026-12-03)', () => {
  const partTimer = { canReadFinancials: true, canManageStore: false, storeRole: 'part_timer' };
  it('손익을 공유받은 파트타이머는 매출·비용과 매입 목록만 열고, 매입 등록·상세는 막는다(PN2 2026-12-05)', () => {
    ['/pos', '/pos/2026-12-02', '/purchases', '/expenses'].forEach(path => expect(isBlockedFinancialRoute(path, partTimer)).toBe(false));
    ['/purchases/new', '/purchases/new?date=2026-12-03', '/purchases/new/', '/purchases/abc', '/purchases/3f1c-uuid', '/purchases/newer']
      .forEach(path => expect(isBlockedFinancialRoute(path, partTimer)).toBe(true));
    expect(isBlockedFinancialRoute('/stock', partTimer)).toBe(false);
  });
  it('정규직·관리자는 매입 상세를 그대로 연다', () => {
    expect(isBlockedFinancialRoute('/purchases/abc', { canReadFinancials: true, canManageStore: false, storeRole: 'employee' })).toBe(false);
    expect(isBlockedFinancialRoute('/purchases/abc', { canReadFinancials: true, canManageStore: true, storeRole: 'owner' })).toBe(false);
  });
  it('손익 공유가 없으면 역할과 관계없이 손익 경로를 막는다', () => {
    expect(isBlockedFinancialRoute('/pos', { ...partTimer, canReadFinancials: false })).toBe(true);
    expect(isBlockedFinancialRoute('/purchases', { canReadFinancials: false, canManageStore: false, storeRole: 'employee' })).toBe(true);
  });
  it('정규직·관리자는 공유받으면 매입·비용도 연다', () => {
    expect(isBlockedFinancialRoute('/purchases', { canReadFinancials: true, canManageStore: false, storeRole: 'employee' })).toBe(false);
    expect(isBlockedFinancialRoute('/expenses', { canReadFinancials: true, canManageStore: true, storeRole: 'manager' })).toBe(false);
  });
});
