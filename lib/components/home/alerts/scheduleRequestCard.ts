/** 홈 겹친 알림 카드: '스케줄 변경 신청 n건이 왔어요 · 확인하기' → 근무표 편집의 신청 시트(사용자 결정 2026-12-01 Q4). */
import { router } from 'expo-router';
import type { AlertCardItem } from './AlertCard';

/** 신청이 없거나 수를 모르면(조회 실패·권한 없음) 카드를 만들지 않는다. 처리하면 사라지므로 닫기 없음. */
export function scheduleRequestCards(count: number | null): AlertCardItem[] {
  if (!count || count <= 0) return [];
  return [{
    key: 'schedule-requests', title: `스케줄 변경 신청 ${count}건이 왔어요`, description: '근무표 · 확인하기',
    actionHint: '근무표 편집에서 신청을 확인해요', onPress: () => router.push('/schedule-edit?requests=1'),
  }];
}
