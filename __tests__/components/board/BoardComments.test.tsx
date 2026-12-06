import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { BoardComments } from '../../../lib/components/board/BoardComments';
import type { BoardThread, BoardVisibleComment } from '../../../lib/types/board';

jest.mock('../../../lib/components/ui/Avatar', () => ({ Avatar: () => null }));
jest.mock('../../../lib/components/ui/SheetModal', () => ({ SheetModal: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));

const comment = (id: string, extra: Partial<BoardVisibleComment> = {}): BoardVisibleComment => ({
  id, state: 'visible', author_id: `a-${id}`, author_name: `이름${id}`, author_role: 'employee', body: `본문${id}`, mention_name: null,
  created_at: '2026-12-05T10:00:00Z', edited_at: null, hidden: false, is_mine: false, can_edit: false, can_delete: false, can_hide: false, ...extra,
});
const thread = (item: BoardVisibleComment, replies: BoardVisibleComment[] = []): BoardThread => ({ ...item, replies });

test('본문 안 태그는 답글 @이름과 같은 색 조각으로 그리고, 본문과 안 맞는 태그는 보통 글자로 둔다', () => {
  // Arrange
  const tagged = comment('t1', { body: '😀 @김민 봐 주세요 @박', mentions: [{ user_id: 'u1', name: '김민', start: 2 }, { user_id: 'u2', name: '최', start: 11 }] });
  const reply = comment('r1', { mention_name: '이름t1', body: '네' });
  // Act
  render(<BoardComments threads={[thread(tagged, [reply])]} onMenu={jest.fn()} />);
  // Assert
  const tag = screen.getByText('@김민');
  const head = screen.getByText('@이름t1 ');
  expect(StyleSheet.flatten(tag.props.style)).toEqual(StyleSheet.flatten(head.props.style));
  expect(screen.getByText(/봐 주세요 @박/)).toBeTruthy();
});

test('태그 정보가 없는 예전 응답도 본문을 그대로 보인다', () => {
  render(<BoardComments threads={[thread(comment('t1', { body: '@김민 안녕' }))]} onMenu={jest.fn()} />);
  expect(screen.getByText('@김민 안녕')).toBeTruthy();
});

test('권한이 없어도 남의 댓글에는 더 보기 버튼이 보이고(신고하기), 내 댓글은 권한이 있을 때만 보인다', () => {
  // Arrange
  const onMenu = jest.fn();
  const others = comment('t1');
  const mineNoRights = comment('t2', { is_mine: true });
  // Act
  render(<BoardComments threads={[thread(others), thread(mineNoRights)]} onMenu={onMenu} />);
  fireEvent.press(screen.getByRole('button', { name: '이름t1님 댓글 더 보기' }));
  // Assert
  expect(onMenu).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', is_mine: false }));
  expect(screen.queryByRole('button', { name: '이름t2님 댓글 더 보기' })).toBeNull();
});
