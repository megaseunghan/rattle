import type { StoreRole } from '../../types';

/**
 * 계좌번호 전체 보기: 매장 사장 또는 계좌 주인 본인만(질문함 #49, 2026-12-04). 점장은 끝 4자리만 본다.
 * 서버 reveal_account_number(20261204172000)와 같은 기준. 화면은 단추만 숨기고 실제 차단은 서버가 한다.
 */
export function canRevealAccount(storeRole: StoreRole | null | undefined, accountUserId: string | null | undefined, userId: string | null | undefined): boolean {
  if (storeRole === 'owner') return true;
  return !!userId && !!accountUserId && accountUserId === userId;
}
