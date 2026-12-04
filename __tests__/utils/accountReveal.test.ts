import { canRevealAccount } from '../../lib/utils/accountReveal';
import { buildApprovalReview, submittedAccountLast4, adminDraftError } from '../../lib/components/join/approvalValues';
import { mapMemberApprovalError } from '../../lib/services/memberApprovalErrors';
import { EMPTY_ONBOARDING_DRAFT } from '../../lib/utils/joinOnboarding';

describe('계좌 전체 보기(질문함 #49): 사장 또는 본인만', () => {
  it.each([
    ['owner', 'u2', 'u1', true],
    ['manager', 'u2', 'u1', false],
    ['manager', 'u1', 'u1', true],
    ['employee', 'u1', 'u1', true],
    ['employee', 'u2', 'u1', false],
    ['part_timer', null, 'u1', false],
    [null, 'u1', null, false],
  ] as const)('%s, 계좌 주인 %s, 나 %s → %s', (role, owner, me, expected) => {
    expect(canRevealAccount(role, owner, me)).toBe(expected);
  });
});

describe('합류 승인의 신청 계좌 그대로 쓰기', () => {
  const draft = { ...EMPTY_ONBOARDING_DRAFT, employmentType: 'regular' as const, incomeType: 'employee' as const, weeklyMinutes: 2400, baseSalary: '3000000', joinedAt: '2026-12-01', bankName: '국민은행' };
  const probation = { is_probation: false, probation_ends_on: null, probation_rate: null };
  it('암호화 값에서 끝 4자리만 꺼낸다', () => {
    expect(submittedAccountLast4('enc:v1:3456:abc')).toBe('3456');
    expect(submittedAccountLast4('123456')).toBeNull();
    expect(submittedAccountLast4(null)).toBeNull();
  });
  it('끝 4자리가 숫자가 아닌 예전·손상 값이면 그대로 쓰기를 끈다(관리자가 다시 적게)', () => {
    expect(submittedAccountLast4('enc:v1::abc')).toBeNull();
    expect(submittedAccountLast4('enc:v1:12a4:abc')).toBeNull();
  });
  it('서버가 신청 계좌를 쓰지 못하면 다시 적으라는 안내로 바꾼다', () => {
    const mapped = mapMemberApprovalError({ code: '22023', message: 'JOIN_ACCOUNT_UNAVAILABLE' }) as Error;
    expect(mapped.message).toBe('제출한 계좌를 확인하지 못했어요. 직원에게 확인해 계좌를 다시 적어 주세요');
  });
  it('계좌를 새로 적지 않으면 keep_submitted로 보내고, 적으면 그 번호를 보낸다', () => {
    expect(adminDraftError(draft, true)).toBeNull();
    expect(adminDraftError(draft, false)).toBe('계좌번호를 확인해주세요.');
    expect(buildApprovalReview(draft, probation, true).account_number).toBe('keep_submitted');
    expect(buildApprovalReview({ ...draft, accountNumber: '111-222333' }, probation, true).account_number).toBe('111222333');
  });
});
