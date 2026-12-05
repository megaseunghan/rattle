import type {
  EmployeeWithResignedAt, LeftStoreMember, MembersByTenure, StoreMemberWithLeftAt,
} from '../types/memberTenure';

/** 이름이 지워진 퇴사자(퇴사 5년 뒤 파기, 20261204220000)와 같은 표기 */
export const LEFT_MEMBER_FALLBACK_NAME = '(퇴사 직원)';

interface TenureContext {
  /** 매장 소유자 계정 */
  ownerId: string | null | undefined;
  /** 현재 점장 멤버 행 */
  managerMemberId: string | null | undefined;
}

function latest(values: (string | null | undefined)[]): string | null {
  let best: { at: string; time: number } | null = null;
  for (const at of values) {
    if (!at) continue;
    const time = new Date(at).getTime();
    if (Number.isNaN(time)) continue;
    if (!best || time > best.time) best = { at, time };
  }
  return best?.at ?? null;
}

/**
 * 승인된 멤버를 '현재 멤버'와 '떠난 사람'으로 나눈다. 화면 분류일 뿐 서버 권한을 바꾸지 않는다.
 * 떠난 사람: 서버가 매장에서 빠진 시각(left_at)을 적었거나, 같은 계정의 직원 행이 있는데 모두 퇴사(비활성) 처리된 멤버.
 * 소유자·현재 점장·관리자 멤버 행은 늘 현재 멤버다. 직원 행이 하나도 없는 멤버는 시각을 모르므로 현재 멤버에 두고
 * 기존처럼 '직원 정보를 확인해주세요'를 보인다(보유 기간 SQL 적용 뒤에는 서버가 left_at을 채운다).
 * employees에는 퇴사자를 포함한 직원 목록을 넘긴다. 직원 목록을 못 받으면 아무도 떠난 사람으로 옮기지 않는다.
 */
export function splitMembersByTenure(
  approved: readonly StoreMemberWithLeftAt[],
  employees: readonly EmployeeWithResignedAt[],
  { ownerId, managerMemberId }: TenureContext,
): MembersByTenure {
  const current: StoreMemberWithLeftAt[] = [];
  const left: LeftStoreMember[] = [];
  for (const member of approved) {
    // 관리자 멤버 행(예전에 소유권을 넘긴 이전 사장 등)은 매장을 떠난 것이 아니다(보유 기간 SQL도 같은 기준).
    // 20261205211000(PN1)부터는 소유권을 넘기면 옛 사장 멤버 행이 'member'로 낮아져, 직원 행에 따라 아래 일반 멤버 판정을 탄다.
    if ((ownerId && member.user_id === ownerId) || (managerMemberId && member.id === managerMemberId) || member.role === 'admin') {
      current.push(member);
      continue;
    }
    const linked = employees.filter(e => !!member.user_id && e.user_id === member.user_id);
    if (linked.some(e => e.is_active)) {
      current.push(member);
      continue;
    }
    if (!member.left_at && linked.length === 0) {
      current.push(member);
      continue;
    }
    left.push({
      member,
      name: member.applicant_name ?? linked.find(e => e.name)?.name ?? member.user_email ?? LEFT_MEMBER_FALLBACK_NAME,
      kind: linked.length > 0 ? 'resigned' : 'unlinked',
      leftAt: latest(linked.map(e => e.resigned_at)),
    });
  }
  left.sort((a, b) => (b.leftAt ? new Date(b.leftAt).getTime() : 0) - (a.leftAt ? new Date(a.leftAt).getTime() : 0));
  return { current, left };
}

/** 떠난 사람 한 줄 아래 설명. 직원 행 없이 빠진 사람은 '매장에서 빠짐', 퇴사한 날을 모르면 '퇴사'만 보인다. */
export function leftMemberCaption(left: Pick<LeftStoreMember, 'kind' | 'leftAt'>): string {
  if (left.kind === 'unlinked') return '매장에서 빠짐';
  if (!left.leftAt) return '퇴사';
  const date = new Date(left.leftAt);
  return Number.isNaN(date.getTime()) ? '퇴사' : `${date.toLocaleDateString('ko-KR')} 퇴사`;
}

/** 현재 멤버의 역할 표시. 재입사처럼 같은 계정의 퇴사 직원 행이 함께 있어도 재직 중인 행으로 판단한다. */
export function currentMemberRoleLabel(
  member: StoreMemberWithLeftAt,
  employees: readonly EmployeeWithResignedAt[],
  { ownerId, managerMemberId }: TenureContext,
): string {
  if (ownerId && member.user_id === ownerId) return '사장';
  if (managerMemberId && member.id === managerMemberId) return '점장';
  const active = employees.find(e => e.is_active && !!member.user_id && e.user_id === member.user_id);
  if (!active) return '직원 정보를 확인해주세요';
  return active.employment_type === 'part_time' ? '파트타이머' : '직원';
}

/**
 * 소유권을 받을 수 있는지. 서버 transfer_store_ownership(20261204234000)과 같은 기준이다:
 * 관리자 멤버 행이거나 같은 계정의 재직 직원 행이 있어야 한다(직원 정보 미연결 멤버는 서버가 거절).
 */
export function canReceiveOwnership(
  member: StoreMemberWithLeftAt,
  employees: readonly EmployeeWithResignedAt[],
): boolean {
  if (member.role === 'admin') return true;
  return employees.some(e => e.is_active && !!member.user_id && e.user_id === member.user_id);
}
