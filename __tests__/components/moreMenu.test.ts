import { accountMenuRows, shortcutRows, storeMenuRows, visibleShortcuts } from '../../lib/components/more/moreMenu';

const owner = { canManageStore: true, isOwner: true, storeRole: 'owner', canReadFinancials: true };
const manager = { ...owner, isOwner: false, storeRole: 'manager' };
const regular = { canManageStore: false, isOwner: false, storeRole: 'employee', canReadFinancials: true };

it('바로가기는 사장·점장 6개, 손익을 보는 정규직 5개(인건비 없음), 그 밖의 직원 재고·레시피', () => {
  expect(visibleShortcuts(owner)).toEqual(['sales', 'purchases', 'expenses', 'stock', 'recipes', 'payroll']);
  expect(visibleShortcuts(manager)).toHaveLength(6);
  expect(visibleShortcuts(regular)).toEqual(['sales', 'purchases', 'expenses', 'stock', 'recipes']);
  expect(visibleShortcuts({ ...regular, canReadFinancials: false })).toEqual(['stock', 'recipes']);
  // 손익을 공유받은 파트타이머도 지금 경로 허용 범위대로 손익 화면은 열지 않는다.
  expect(visibleShortcuts({ ...regular, storeRole: 'part_timer' })).toEqual(['stock', 'recipes']);
});

it('3칸 격자의 마지막 줄은 남은 칸끼리 폭을 나눈다', () => {
  expect(shortcutRows([1, 2, 3, 4, 5, 6])).toEqual([[1, 2, 3], [4, 5, 6]]);
  expect(shortcutRows([1, 2, 3, 4, 5])).toEqual([[1, 2, 3], [4, 5]]);
  expect(shortcutRows([1, 2])).toEqual([[1, 2]]);
});

it('매장 관리 묶음은 관리자만, 점장 지정·손익 공유 범위는 사장만, 직원은 청소만', () => {
  const ids = (rows: { id: string }[]) => rows.map(row => row.id);
  expect(ids(storeMenuRows(owner))).toEqual(['members', 'cleaning', 'store', 'manager', 'sharing', 'pos', 'scanner']);
  expect(ids(storeMenuRows(manager))).toEqual(['members', 'cleaning', 'store', 'pos', 'scanner']);
  expect(ids(storeMenuRows(regular))).toEqual(['cleaning']);
});

it('계정 묶음: 미리보기에선 내 계정 숨김, 알림 설정은 관리자, 비밀번호는 이메일 가입자', () => {
  const ids = (rows: { id: string }[]) => rows.map(row => row.id);
  expect(ids(accountMenuRows({ isPreviewing: false, canChangePassword: true, canManageStore: true }))).toEqual(['account', 'notifications', 'password']);
  expect(ids(accountMenuRows({ isPreviewing: true, canChangePassword: false, canManageStore: false }))).toEqual([]);
  expect(ids(accountMenuRows({ isPreviewing: false, canChangePassword: false, canManageStore: false }))).toEqual(['account']);
});
