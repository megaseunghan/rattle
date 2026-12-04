import type { StoreMember } from '../../types';

/**
 * 거절된 합류 신청 한 줄 이름. 거절하면 서버가 이름·연락처·이메일을 지우므로(20261204160000) 거절한 날만 보여 준다.
 * 서버 적용 전에 거절된 행은 이메일이 남아 있을 수 있어 그때는 이메일을 쓴다.
 */
export function rejectedLabel(member: Pick<StoreMember, 'user_email' | 'rejected_at'>): string {
  if (member.user_email) return member.user_email;
  if (member.rejected_at) {
    const date = new Date(member.rejected_at);
    if (!Number.isNaN(date.getTime())) return `${date.toLocaleDateString('ko-KR')}에 거절한 신청`;
  }
  return '거절한 신청';
}
