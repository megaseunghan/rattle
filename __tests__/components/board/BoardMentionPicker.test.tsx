import { fireEvent, render, screen } from '@testing-library/react-native';
import { BoardMentionPicker } from '../../../lib/components/board/BoardMentionPicker';
import type { BoardMentionCandidate } from '../../../lib/types/board';

jest.mock('../../../lib/hooks/useAvatars', () => ({ useAvatarSources: () => () => null }));
jest.mock('../../../lib/components/ui/Avatar', () => ({ Avatar: () => null }));
jest.mock('../../../lib/components/ui/SheetModal', () => ({ SheetModal: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));

const people: BoardMentionCandidate[] = [
  { user_id: 'u1', name: '김민', role: 'employee' },
  { user_id: 'u2', name: '김민지', role: 'part_timer' },
  { user_id: 'u3', name: '이수', role: 'manager' },
];

test('검색어로 이름을 좁히고, 고르면 그 사람을 넘긴다', () => {
  // Arrange
  const onPick = jest.fn();
  render(<BoardMentionPicker candidates={people} query="김" pickedIds={[]} limitReached={false} onPick={onPick} />);
  // Assert
  expect(screen.getByRole('button', { name: '김민, 직원' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '김민지, 파트타이머' })).toBeTruthy();
  expect(screen.queryByText('이수')).toBeNull();
  // Act
  fireEvent.press(screen.getByRole('button', { name: '김민지, 파트타이머' }));
  // Assert
  expect(onPick).toHaveBeenCalledWith(people[1]);
});

test('이미 고른 사람은 목록에서 뺀다', () => {
  render(<BoardMentionPicker candidates={people} query="" pickedIds={['u1']} limitReached={false} onPick={jest.fn()} />);
  expect(screen.queryByRole('button', { name: '김민, 직원' })).toBeNull();
  expect(screen.getByRole('button', { name: '이수, 점장' })).toBeTruthy();
});

test('맞는 사람이 없으면 목록을 띄우지 않는다', () => {
  const view = render(<BoardMentionPicker candidates={people} query="박" pickedIds={[]} limitReached={false} onPick={jest.fn()} />);
  expect(view.toJSON()).toBeNull();
});

test('10명을 골랐으면 목록 대신 한 줄로 알린다', () => {
  render(<BoardMentionPicker candidates={people} query="" pickedIds={[]} limitReached onPick={jest.fn()} />);
  expect(screen.getByText('한 댓글에 10명까지 부를 수 있어요.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
