/**
 * S20 '확인할 일'(질문함 #31 A안): 홈 겹친 알림과 같은 자료다. 홈에서 밀어 숨긴 것도 hidden으로 남기고,
 * 처리하면(원천 조건이 풀리면) 사라진다. 사장·점장은 스케줄 변경 신청·출퇴근 정정 요청·급여 마감·월급날·매장 정보 카드도 함께 본다.
 * 정정 요청 카드는 이 화면에서 승인·반려 시트(sheet)를 연다.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { router } from 'expo-router';
import { useAuth } from '../../contexts/AuthContext';
import { useHomeAlerts } from '../../hooks/useHomeAlerts';
import { usePendingScheduleRequestCount } from '../../hooks/usePendingScheduleRequestCount';
import { useStoreFillPrompt } from '../../hooks/useStoreFillPrompt';
import { useTossSync } from '../../hooks/useTossSync';
import { fillAlertCards } from '../home/HomeFillPrompt';
import { scheduleRequestCards } from '../home/alerts/scheduleRequestCard';
import { boardNoticeCards } from '../home/alerts/boardNoticeCard';
import { useBoardSummary } from '../../hooks/useBoard';
import { TITLES } from '../home/alerts/HomeAlertStack';
import { useCorrectionInbox } from '../work/store/CorrectionInbox';

export interface CheckItem {
  key: string;
  title: string;
  description: string;
  actionHint: string;
  /** 홈 카드에서 밀어 숨긴 알림 */
  hidden: boolean;
  onPress: () => void;
}

export interface CheckItemsState {
  items: CheckItem[];
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
  /** 정정 요청 승인·반려 시트. 화면에 함께 그린다. */
  sheet: ReactNode;
}

export function useCheckItems(active: boolean): CheckItemsState {
  const { store, canManageStore, canReadFinancials, realRole, devPreviewMode } = useAuth();
  // 관리자 미리보기(직원 화면 보기) 중에는 정정 요청을 받지 않는다(직원은 본인 요청만 보인다).
  const managing = canManageStore && !(realRole === 'admin' && devPreviewMode !== 'self');
  const { todaySales, loadTodaySales, error: salesError } = useTossSync();
  // 오늘 매출을 이 화면에서 직접 읽은 뒤에만 넘긴다. 모르는 동안 0으로 넘기면 '매출 동기화' 카드가 잘못 뜬다.
  const [salesKnownFor, setSalesKnownFor] = useState<string | null>(null);
  const salesTarget = active && canManageStore && canReadFinancials && store?.id ? store.id : null;
  useEffect(() => {
    setSalesKnownFor(null);
    if (!salesTarget) return;
    let alive = true;
    void loadTodaySales().then(() => { if (alive) setSalesKnownFor(salesTarget); });
    return () => { alive = false; };
  }, [salesTarget, loadTodaySales]);
  const knownSales = salesTarget && salesKnownFor === salesTarget && !salesError ? todaySales : undefined;
  const data = useHomeAlerts(knownSales, undefined, canManageStore, active);
  const fillPrompt = useStoreFillPrompt(store?.id ?? null, { active });
  const schedule = usePendingScheduleRequestCount(active);
  const corrections = useCorrectionInbox(active && managing);
  const board = useBoardSummary(active);
  const leading = [...boardNoticeCards(board.summary), ...scheduleRequestCards(schedule.count), ...(managing ? corrections.cards : []), ...fillAlertCards(fillPrompt)]
    .map(card => ({ ...card, hidden: false }));
  const alerts = data.allAlerts.map(alert => ({
    key: alert.key, title: alert.message, description: `${TITLES[alert.kind]} · ${alert.actionLabel}`,
    actionHint: `${alert.actionLabel} 화면으로 이동해요`, hidden: alert.hidden, onPress: () => router.push(alert.route as never),
  }));
  const { refetch: refetchAlerts } = data;
  const { refetch: refetchSchedule } = schedule;
  const { refetch: refetchCorrections } = corrections;
  const { refetch: refetchBoard } = board;
  const refetch = useCallback(async () => {
    await Promise.all([refetchAlerts(), canManageStore ? refetchSchedule() : undefined, managing ? refetchCorrections().catch(() => undefined) : undefined,
      refetchBoard().catch(() => undefined)]);
  }, [refetchAlerts, refetchSchedule, refetchCorrections, refetchBoard, canManageStore, managing]);
  return { items: [...leading, ...alerts], loading: data.initialLoading, error: data.error, refetch, sheet: managing ? corrections.sheet : null };
}
