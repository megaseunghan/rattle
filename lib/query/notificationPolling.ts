/** One timer and one app-state listener per visible notification query. No UI dependency. */
/**
 * 알림 배지 주기 조회 간격(아키텍처 A3·RN P8, 2026-12-04). 60초 → 5분.
 * 근거: 알림(품절 임박·출퇴근 확인·참여 요청)은 분 단위로 다룰 일이 아니고, 앱이 앞으로 올 때와
 * 화면에 들어올 때는 지금처럼 바로 다시 받는다. 보고서 추정(5,000매장·동시 2,000명) 초당 약 67건 → 약 7건.
 * 매장폰 상태 확인 주기(SCANNER_STATUS_INTERVAL_MS)와 같은 5분이다.
 */
export const NOTIFICATION_POLL_INTERVAL_MS = 5 * 60_000;
interface PollingLifecycle {
  isActive: () => boolean;
  subscribeActive: (callback: () => void) => () => void;
}
interface PollingEntry {
  subscribers: Set<() => Promise<unknown>>;
  timer: ReturnType<typeof setInterval>;
  unsubscribe: () => void;
}
const polling = new Map<string, PollingEntry>();
export function subscribeNotificationPolling(key: string, poll: () => Promise<unknown>, lifecycle: PollingLifecycle): () => void {
  let entry = polling.get(key);
  if (!entry) {
    const subscribers = new Set([poll]);
    const tick = () => {
      if (!lifecycle.isActive()) return;
      const callback = subscribers.values().next().value;
      if (callback) void callback().catch(() => { /* Query observer owns the visible error. */ });
    };
    entry = { subscribers, timer: setInterval(tick, NOTIFICATION_POLL_INTERVAL_MS), unsubscribe: lifecycle.subscribeActive(tick) };
    polling.set(key, entry);
    tick();
  } else entry.subscribers.add(poll);
  const registered = entry;
  return () => {
    registered.subscribers.delete(poll);
    if (!registered.subscribers.size) {
      clearInterval(registered.timer);
      registered.unsubscribe();
      if (polling.get(key) === registered) polling.delete(key);
    }
  };
}
