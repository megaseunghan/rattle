/**
 * 정정 요청 승인·반려(확정 시안 O9). 먼저 v2로 보내고, 정산을 마친 달 급여가 줄면(confirm_required) 아무것도 바꾸지 않은 채
 * 전·후를 돌려받아 시트 안에서 '직원에게 확인 요청 보내기'를 묻는다. 서버에 v2가 없으면(not_ready) 예전 v1 흐름 그대로 처리한다.
 * 결과를 모르면 다시 시도하지 않고 목록을 다시 받아 확인하게 한다(v1과 같은 원칙).
 */
import { useCallback, useRef, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useAttendanceChangeV2 } from '../../../hooks/usePayReductions';
import { useCorrectionReview, type ReviewOutcome } from '../../../hooks/useStoreWork';
import { useScopedWriteGuard } from '../../../hooks/useScopedWriteGuard';
import type { AttendanceChangeV2Result } from '../../../services/attendance';
import type { AttendanceChangeResult } from '../../../../types';

/** v1 결과에 '확인 요청을 보냈어요'를 더한 결과. */
export type ReviewOutcomeV2 = ReviewOutcome | 'confirm_sent';

/** confirm_required 때 시트에 보일 전·후(금액·분을 모르면 null). */
export type ChangePreview = Pick<AttendanceChangeResult, 'before_minutes' | 'after_minutes' | 'before_gross' | 'after_gross'>;

export interface ReviewStateV2 {
  id: string;
  outcome: ReviewOutcomeV2;
  /** confirm_required일 때만 */
  preview: ChangePreview | null;
}

const EMPTY: ReviewStateV2 = { id: '', outcome: '', preview: null };
type Failure = Exclude<AttendanceChangeV2Result, { status: 'success' } | { status: 'not_ready' }>;

/** 성공·실패 결과를 화면 결과로. not_ready는 여기 오지 않는다. */
export function outcomeOf(result: Exclude<AttendanceChangeV2Result, { status: 'not_ready' }>, approve: boolean): ReviewStateV2['outcome'] {
  if (result.status === 'success') {
    if (result.data.status === 'confirm_required') return 'confirm_required';
    if (result.data.status === 'confirm_sent') return 'confirm_sent';
    return approve ? 'approved' : 'rejected';
  }
  if (result.status === 'unknown') return 'unknown';
  const code = (result as Failure).error.code;
  return code === 'ATTENDANCE_OWNER_REQUIRED' ? 'forbidden' : code === 'PAY_REDUCTION_CONFIRM_REQUIRED' ? 'confirm_required' : 'failed';
}

function previewOf(result: AttendanceChangeV2Result): ChangePreview | null {
  if (result.status !== 'success') return null;
  const { before_minutes, after_minutes, before_gross, after_gross } = result.data;
  return { before_minutes, after_minutes, before_gross, after_gross };
}

export function useCorrectionReviewV2(refresh: () => Promise<unknown>) {
  const { store } = useAuth();
  const canWrite = useScopedWriteGuard([store?.id]);
  const change = useAttendanceChangeV2();
  const legacy = useCorrectionReview(refresh);
  const [state, setState] = useState<ReviewStateV2>(EMPTY);
  /** true면 서버에 v2가 없어 v1 결과(legacy)를 보인다. */
  const [usingV1, setUsingV1] = useState(false);
  const busy = useRef(false);
  /** confirm_required를 받은 승인 때 적은 메모. 확인 요청을 보낼 때 그대로 넘긴다. */
  const confirmNote = useRef<{ id: string; note: string } | null>(null);

  const send = useCallback(async (id: string, approve: boolean, note: string, sendConfirm: boolean) => {
    if (busy.current || !canWrite()) return;
    busy.current = true;
    setState({ id, outcome: 'saving', preview: null });
    try {
      const result = await change.review({ p_request_id: id, p_approve: approve, p_note: note.trim() || null, p_send_confirm: sendConfirm });
      if (!canWrite()) return;
      if (result.status === 'not_ready') {
        setUsingV1(true); setState(EMPTY);
        busy.current = false;
        await legacy.review(id, approve, note);
        return;
      }
      const outcome = outcomeOf(result, approve);
      setUsingV1(false);
      if (outcome === 'confirm_required') confirmNote.current = { id, note };
      setState({ id, outcome, preview: outcome === 'confirm_required' ? previewOf(result) : null });
      if (result.status !== 'success' || result.refreshRequired) await refresh().catch(() => undefined);
    } catch {
      if (canWrite()) setState({ id, outcome: 'unknown', preview: null });
      await refresh().catch(() => undefined);
    } finally {
      busy.current = false;
    }
  }, [canWrite, change, legacy, refresh]);

  const review = useCallback((id: string, approve: boolean, note: string) => send(id, approve, note, false), [send]);
  /** confirm_required 화면의 '확인 요청 보내기'. 처음 승인할 때 적은 메모와 함께 승인으로 다시 보내며 p_send_confirm=true. */
  const sendConfirm = useCallback((id: string) =>
    send(id, true, confirmNote.current?.id === id ? confirmNote.current.note : '', true), [send]);
  const { reset: resetLegacy } = legacy;
  const reset = useCallback(() => { setState(EMPTY); setUsingV1(false); confirmNote.current = null; resetLegacy(); }, [resetLegacy]);
  const shown: ReviewStateV2 = usingV1 ? { id: legacy.id, outcome: legacy.outcome, preview: null } : state;
  return { ...shown, review, sendConfirm, reset };
}
