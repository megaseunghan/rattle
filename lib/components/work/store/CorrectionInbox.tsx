/**
 * 사장·점장 출퇴근 정정 요청 받은함(2026-12-04 확정 시안): 홈 겹친 알림 카드·알림 탭 '확인할 일'·
 * 직원 기록 없는 사장님 내 근무 바로가기가 같은 자료와 같은 승인·반려 시트를 쓴다.
 * 승인·반려 뒤에는 정정 목록과 매장 출퇴근 기록을 함께 다시 받는다.
 */
import { useCallback, useMemo, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useNowTick } from '../../../hooks/useMyWork';
import { useCorrectionReview, usePendingCorrections } from '../../../hooks/useStoreWork';
import { invalidateStoreData } from '../../../query';
import { kstDate } from '../../../work/dates';
import { CorrectionSheet } from './CorrectionSheet';
import { correctionFailureCards, correctionRequestCards } from './correctionCards';

export { correctionFailureCards, correctionNames, correctionRequestCards } from './correctionCards';

export function useCorrectionInbox(active: boolean) {
  const { store, access } = useAuth();
  const today = kstDate(useNowTick(active));
  const corrections = usePendingCorrections(active, today);
  const [visible, setVisible] = useState(false);
  const { refetch } = corrections.query;
  const storeId = store?.id ?? '';
  const refresh = useCallback(() => Promise.all([refetch(), storeId ? invalidateStoreData(storeId, ['attendance-punches']) : undefined]), [refetch, storeId]);
  const review = useCorrectionReview(refresh);
  const { reset } = review;
  const open = useCallback(() => { reset(); setVisible(true); }, [reset]);
  // 처음 불러오기가 실패했을 때만 실패로 본다(이전 목록이 있으면 그 목록을 그대로 보인다).
  const failed = corrections.query.isError && !corrections.query.data;
  const count = corrections.pending.length;
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  const cards = useMemo(() => failed ? correctionFailureCards(retry) : correctionRequestCards(count, corrections.names, open),
    [failed, retry, count, corrections.names, open]);
  const sheet = <CorrectionSheet visible={visible} rows={corrections.pending} managerEmployeeId={access?.manager_employee_id ?? null} isOwner={corrections.isOwner}
    outcome={review} onReview={(id, approve, note) => { void review.review(id, approve, note); }} onClose={() => setVisible(false)} />;
  return {
    /** 모르면(불러오는 중·실패) null */
    count: corrections.query.data ? count : null,
    failed, cards, open, sheet, refetch,
  };
}
