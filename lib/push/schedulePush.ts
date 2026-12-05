/**
 * 방금 저장한 대타 신청·수락, 급여 정정 확인 요청·응답의 알림을 휴대폰 푸시로 내보내 달라고 서버에 알린다
 * (Edge Function schedule-push, 게시판 requestBoardPush와 같은 방식).
 * 본문은 {coverRequestId} 또는 {payReductionId} 하나뿐이다. 누구에게 무엇을 보낼지는 서버가 정한다.
 * 실패해도 저장은 이미 끝났으므로 던지지 않는다(앱 안 알림은 그대로 남는다). 실패는 코드만 기록한다.
 */
import { supabase } from '../supabase';

export type SchedulePushTarget = { coverRequestId: string } | { payReductionId: string };

export async function requestSchedulePush(target: SchedulePushTarget): Promise<void> {
  const body = 'coverRequestId' in target ? { coverRequestId: target.coverRequestId } : { payReductionId: target.payReductionId };
  try {
    const { error } = await supabase.functions.invoke('schedule-push', { body });
    if (error) console.warn('[SchedulePush] REQUEST_FAILED');
  } catch {
    console.warn('[SchedulePush] REQUEST_FAILED');
  }
}
