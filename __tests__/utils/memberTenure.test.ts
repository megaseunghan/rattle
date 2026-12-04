import { canReceiveOwnership, currentMemberRoleLabel, leftMemberCaption, LEFT_MEMBER_FALLBACK_NAME, splitMembersByTenure } from '../../lib/utils/memberTenure';
import type { EmployeeWithResignedAt, StoreMemberWithLeftAt } from '../../lib/types/memberTenure';

const member = (id: string, userId: string, extra: Partial<StoreMemberWithLeftAt> = {}): StoreMemberWithLeftAt => ({
  id, store_id: 'store', user_id: userId, user_email: `${userId}@example.test`, applicant_name: `이름-${userId}`,
  phone: null, role: 'member', status: 'approved', created_at: '2026-01-01T00:00:00Z', ...extra,
});
const employee = (id: string, userId: string | null, isActive: boolean, extra: Partial<EmployeeWithResignedAt> = {}) =>
  ({ id, store_id: 'store', user_id: userId, name: `직원-${id}`, employment_type: 'regular', is_active: isActive, ...extra }) as EmployeeWithResignedAt;
const ctx = { ownerId: 'owner', managerMemberId: 'm-manager' };

describe('splitMembersByTenure', () => {
  test('재직 중인 직원 행이 있는 멤버는 현재 멤버로 둔다', () => {
    const result = splitMembersByTenure([member('m1', 'u1')], [employee('e1', 'u1', true)], ctx);
    expect(result.current.map(m => m.id)).toEqual(['m1']);
    expect(result.left).toEqual([]);
  });

  test('직원 행이 모두 퇴사 처리된 멤버는 떠난 사람으로 옮기고 가장 늦은 퇴사 시각을 쓴다', () => {
    const result = splitMembersByTenure([member('m1', 'u1')], [
      employee('e1', 'u1', false, { resigned_at: '2025-03-01T00:00:00Z' }),
      employee('e2', 'u1', false, { resigned_at: '2026-11-30T00:00:00Z' }),
    ], ctx);
    expect(result.current).toEqual([]);
    expect(result.left).toEqual([{ member: expect.objectContaining({ id: 'm1' }), name: '이름-u1', kind: 'resigned', leftAt: '2026-11-30T00:00:00Z' }]);
  });

  test('재입사로 퇴사 행과 재직 행이 함께 있으면 현재 멤버다', () => {
    const result = splitMembersByTenure([member('m1', 'u1')], [employee('old', 'u1', false), employee('new', 'u1', true)], ctx);
    expect(result.current.map(m => m.id)).toEqual(['m1']);
  });

  test('퇴사 시각을 모르는 서버 적용 전 퇴사자는 떠난 날 없이 떠난 사람이다', () => {
    const result = splitMembersByTenure([member('m1', 'u1')], [employee('e1', 'u1', false)], ctx);
    expect(result.left[0].leftAt).toBeNull();
  });

  test('서버가 매장에서 빠진 시각을 적었으면 직원 행이 없어도(계정 연결 끊김) 떠난 사람이고, 그 시각은 날짜로 쓰지 않는다', () => {
    // #209 적용 전 행은 left_at이 적용 시각으로 채워져 실제 퇴사일이 아닐 수 있다.
    const purged = member('m1', 'u1', { applicant_name: null, user_email: null, left_at: '2021-06-01T00:00:00Z' });
    const result = splitMembersByTenure([purged], [employee('e1', null, false, { name: '(퇴사 직원)' })], ctx);
    expect(result.left).toEqual([{ member: purged, name: LEFT_MEMBER_FALLBACK_NAME, kind: 'unlinked', leftAt: null }]);
    expect(leftMemberCaption(result.left[0])).toBe('매장에서 빠짐');
  });

  test('직원 행이 남아 있으면 left_at보다 퇴사 시각(resigned_at)을 쓴다', () => {
    const result = splitMembersByTenure([member('m1', 'u1', { left_at: '2027-01-01T00:00:00Z' })],
      [employee('e1', 'u1', false, { resigned_at: '2026-03-01T00:00:00Z' })], ctx);
    expect(result.left[0]).toMatchObject({ kind: 'resigned', leftAt: '2026-03-01T00:00:00Z' });
  });

  test('직원 행도 빠진 시각도 없는 멤버는 현재 멤버로 두어 직원 정보 확인을 안내한다', () => {
    const result = splitMembersByTenure([member('m1', 'u1')], [], ctx);
    expect(result.current.map(m => m.id)).toEqual(['m1']);
    expect(currentMemberRoleLabel(result.current[0], [], ctx)).toBe('직원 정보를 확인해주세요');
  });

  test('소유자·점장·관리자 멤버 행은 직원 행이 퇴사여도 떠난 사람으로 옮기지 않는다', () => {
    const members = [
      member('m-owner', 'owner'),
      member('m-manager', 'u2'),
      member('m-admin', 'u3', { role: 'admin', left_at: '2026-01-01T00:00:00Z' }),
    ];
    const employees = [employee('e1', 'owner', false), employee('e2', 'u2', false), employee('e3', 'u3', false)];
    const result = splitMembersByTenure(members, employees, ctx);
    expect(result.current.map(m => m.id)).toEqual(['m-owner', 'm-manager', 'm-admin']);
    expect(result.left).toEqual([]);
  });

  test('직원 목록을 받지 못했으면(빈 목록) 아무도 떠난 사람으로 옮기지 않는다', () => {
    const result = splitMembersByTenure([member('m1', 'u1'), member('m2', 'u2')], [], ctx);
    expect(result.left).toEqual([]);
  });

  test('신청 이름이 없으면 직원 이름, 그다음 이메일, 모두 없으면 (퇴사 직원)을 쓴다', () => {
    const result = splitMembersByTenure([
      member('m1', 'u1', { applicant_name: null }),
      member('m2', 'u2', { applicant_name: null }),
    ], [employee('e1', 'u1', false), employee('e2', 'u2', false, { name: '' })], ctx);
    expect(result.left.map(l => l.name).sort()).toEqual(['u2@example.test', '직원-e1']);
  });

  test('떠난 사람은 최근에 떠난 순서이고 떠난 날을 모르는 사람은 뒤에 둔다', () => {
    const result = splitMembersByTenure([member('a', 'u1'), member('b', 'u2'), member('c', 'u3')], [
      employee('e1', 'u1', false),
      employee('e2', 'u2', false, { resigned_at: '2026-01-01T00:00:00Z' }),
      employee('e3', 'u3', false, { resigned_at: '2026-06-01T00:00:00Z' }),
    ], ctx);
    expect(result.left.map(l => l.member.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('currentMemberRoleLabel', () => {
  test('재직 중인 행의 고용 형태로 표시한다(같은 계정의 퇴사 행은 무시)', () => {
    const employees = [employee('old', 'u1', false), employee('new', 'u1', true, { employment_type: 'part_time' })];
    expect(currentMemberRoleLabel(member('m1', 'u1'), employees, ctx)).toBe('파트타이머');
    expect(currentMemberRoleLabel(member('m2', 'u2'), [employee('e', 'u2', true)], ctx)).toBe('직원');
    expect(currentMemberRoleLabel(member('m-owner', 'owner'), [], ctx)).toBe('사장');
    expect(currentMemberRoleLabel(member('m-manager', 'u9'), [], ctx)).toBe('점장');
  });
});

describe('canReceiveOwnership', () => {
  test('재직 직원 행이나 관리자 멤버 행이 있어야 받을 수 있다(서버 234000과 같은 기준)', () => {
    expect(canReceiveOwnership(member('m1', 'u1'), [employee('e1', 'u1', true)])).toBe(true);
    expect(canReceiveOwnership(member('m1', 'u1'), [employee('e1', 'u1', false)])).toBe(false);
    expect(canReceiveOwnership(member('m1', 'u1'), [])).toBe(false);
    expect(canReceiveOwnership(member('m1', 'u1', { role: 'admin' }), [])).toBe(true);
  });
});

describe('leftMemberCaption', () => {
  test('떠난 날을 모르면 퇴사만 보인다', () => {
    expect(leftMemberCaption({ kind: 'resigned', leftAt: null })).toBe('퇴사');
    expect(leftMemberCaption({ kind: 'resigned', leftAt: '잘못된 값' })).toBe('퇴사');
    expect(leftMemberCaption({ kind: 'resigned', leftAt: '2026-11-30T03:00:00Z' })).toMatch(/2026.*퇴사$/);
    expect(leftMemberCaption({ kind: 'unlinked', leftAt: null })).toBe('매장에서 빠짐');
  });
});
