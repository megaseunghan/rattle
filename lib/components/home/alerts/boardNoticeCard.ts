/** 홈 겹친 알림 카드: '꼭 확인할 공지가 있어요' → 그 공지(여러 건이면 게시판). 확인하면 사라지므로 닫기 없음(확정 시안 board-v2 A안, 2026-12-05). */
import { router } from 'expo-router';
import type { BoardSummary } from '../../../types/board';
import type { AlertCardItem } from './AlertCard';

/** 확인할 공지가 없거나 받지 못했으면(조회 실패·권한 없음) 카드를 만들지 않는다. */
export function boardNoticeCards(summary: BoardSummary | null): AlertCardItem[] {
  const pending = summary?.must_confirm ?? [];
  if (pending.length === 0) return [];
  if (pending.length === 1) {
    const [notice] = pending;
    return [{
      key: `board-must-${notice.id}`, title: '꼭 확인할 공지가 있어요', description: `${notice.title} · 확인하기`,
      actionHint: '공지를 열어요', onPress: () => router.push({ pathname: '/board/[id]', params: { id: notice.id } } as never),
    }];
  }
  return [{
    key: 'board-must', title: `꼭 확인할 공지가 ${pending.length}건 있어요`, description: '게시판 · 확인하기',
    actionHint: '게시판을 열어요', onPress: () => router.push('/board' as never),
  }];
}
