import { fireEvent, render, screen } from '@testing-library/react-native';
import { Avatar, avatarInitial } from '../../lib/components/ui/Avatar';
import { BoardAvatar } from '../../lib/components/board/boardUi';

jest.mock('expo-image', () => ({ Image: 'Image' }));

/** 장식이라 접근성 트리에서 숨긴 부품이므로 숨긴 요소까지 찾는다. */
const HIDDEN = { includeHiddenElements: true };
const source = { uri: 'https://signed/a', cacheKey: 'avatar:a:1' };

test('사진이 없으면 이름 첫 글자 동그라미다', () => {
  render(<Avatar name=" 최유진" />);
  expect(screen.getByText('최', HIDDEN)).toBeTruthy();
  expect(screen.queryByTestId('avatar-photo', HIDDEN)).toBeNull();
});

test('이름이 비면 물음표다', () => {
  render(<Avatar name="  " />);
  expect(screen.getByText('?', HIDDEN)).toBeTruthy();
  expect(avatarInitial('')).toBe('?');
});

test('사진이 있으면 버전 키로 디스크에 두고 동그라미로 꽉 채워 그린다', () => {
  render(<Avatar name="최유진" source={source} size={40} />);
  const photo = screen.getByTestId('avatar-photo', HIDDEN);
  expect(photo.props.source).toEqual({ uri: source.uri, cacheKey: source.cacheKey });
  expect(photo.props.contentFit).toBe('cover');
  expect(photo.props.cachePolicy).toBe('memory-disk');
  expect(photo.props.transition).toBeUndefined();
  expect(screen.getByTestId('avatar', HIDDEN).props.accessible).toBe(false);
});

test('사진을 못 불러오면 첫 글자로 돌아가고, 새 주소가 오면 다시 그려 본다', () => {
  const view = render(<Avatar name="최유진" source={source} />);
  fireEvent(screen.getByTestId('avatar-photo', HIDDEN), 'error');
  expect(screen.queryByTestId('avatar-photo', HIDDEN)).toBeNull();
  expect(screen.getByText('최', HIDDEN)).toBeTruthy();
  view.rerender(<Avatar name="최유진" source={{ uri: 'https://signed/a?t=2', cacheKey: 'avatar:a:1' }} />);
  expect(screen.getByTestId('avatar-photo', HIDDEN)).toBeTruthy();
});

test('게시판 동그라미는 같은 부품을 쓴다(사진 없으면 첫 글자)', () => {
  const view = render(<BoardAvatar name="박민수" />);
  expect(screen.getByText('박', HIDDEN)).toBeTruthy();
  view.rerender(<BoardAvatar name="박민수" source={source} />);
  expect(screen.getByTestId('avatar-photo', HIDDEN)).toBeTruthy();
});
