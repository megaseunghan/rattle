import { boardWriteBlockMessage, formatBoardDateTime, formatBoardTime } from '../../lib/components/board/boardUi';
import { boardNoticeCards } from '../../lib/components/home/alerts/boardNoticeCard';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));

beforeEach(() => jest.clearAllMocks());

test('목록 시각은 방금 · n분 전 · n시간 전 · 어제 · 날짜로 줄여 보인다', () => {
  const now = new Date(2026, 11, 5, 15, 0, 0).getTime();
  const ago = (ms: number) => new Date(now - ms).toISOString();
  expect(formatBoardTime(ago(20_000), now)).toBe('방금');
  expect(formatBoardTime(ago(5 * 60_000), now)).toBe('5분 전');
  expect(formatBoardTime(ago(3 * 60 * 60_000), now)).toBe('3시간 전');
  expect(formatBoardTime(ago(30 * 60 * 60_000), now)).toBe('어제');
  expect(formatBoardTime(new Date(2026, 11, 1, 9, 0).toISOString(), now)).toBe('12월 1일');
  expect(formatBoardTime(new Date(2025, 10, 30, 9, 0).toISOString(), now)).toBe('2025년 11월 30일');
  expect(formatBoardTime('not-a-date', now)).toBe('');
});

test('글 보기 시각은 오전·오후 12시간제로 보인다', () => {
  expect(formatBoardDateTime(new Date(2026, 11, 5, 15, 10).toISOString())).toBe('12월 5일 오후 3:10');
  expect(formatBoardDateTime(new Date(2026, 11, 5, 0, 5).toISOString())).toBe('12월 5일 오전 12:05');
  expect(formatBoardDateTime(new Date(2026, 11, 5, 12, 0).toISOString())).toBe('12월 5일 오후 12:00');
});

test('꼭 확인할 공지가 없거나 받지 못했으면 홈 카드를 만들지 않는다', () => {
  expect(boardNoticeCards(null)).toEqual([]);
  expect(boardNoticeCards({ unread_count: 4, must_confirm: [] })).toEqual([]);
});

test('꼭 확인할 공지가 한 건이면 그 글로, 여러 건이면 게시판으로 간다', () => {
  const [one] = boardNoticeCards({ unread_count: 1, must_confirm: [{ id: 'p1', title: '영업시간 변경', created_at: '2026-12-05T01:00:00Z' }] });
  expect([one.title, one.description, one.onDismiss]).toEqual(['꼭 확인할 공지가 있어요', '영업시간 변경 · 확인하기', undefined]);
  one.onPress();
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/board/[id]', params: { id: 'p1' } });

  const many = boardNoticeCards({ unread_count: 2, must_confirm: [
    { id: 'p1', title: '영업시간 변경', created_at: '2026-12-05T01:00:00Z' }, { id: 'p2', title: '위생 점검', created_at: '2026-12-04T01:00:00Z' },
  ] });
  expect(many).toHaveLength(1);
  expect(many[0].title).toBe('꼭 확인할 공지가 2건 있어요');
  many[0].onPress();
  expect(mockPush).toHaveBeenLastCalledWith('/board');
});

test('쓰기 제한 안내는 기한이 있으면 그날까지, 없거나 읽을 수 없으면 기한 없이 알린다', () => {
  // Arrange
  const until = new Date(2026, 11, 20, 15, 0, 0).toISOString();
  // Act · Assert
  expect(boardWriteBlockMessage(until)).toBe('12월 20일까지 글과 댓글을 쓸 수 없어요.');
  // 기한이 자정이면 그 전날까지 막힌 것이다(12월 21일 0시 → 20일까지).
  expect(boardWriteBlockMessage(new Date(2026, 11, 21, 0, 0, 0).toISOString())).toBe('12월 20일까지 글과 댓글을 쓸 수 없어요.');
  expect(boardWriteBlockMessage(null)).toBe('글과 댓글을 쓸 수 없어요.');
  expect(boardWriteBlockMessage('not-a-date')).toBe('글과 댓글을 쓸 수 없어요.');
});
