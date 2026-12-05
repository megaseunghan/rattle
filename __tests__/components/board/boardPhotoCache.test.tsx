import { render } from '@testing-library/react-native';
import { BoardPhotoStrip } from '../../../lib/components/board/BoardPhotos';
import { BoardPostRow } from '../../../lib/components/board/BoardPostRows';
import { boardPhotoSource } from '../../../lib/components/board/boardPhotoSource';
import type { BoardPostSummary } from '../../../lib/types/board';

jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('../../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

type ImageSource = { uri: string; cacheKey: string };
function imageSources(tree: ReturnType<typeof render>): ImageSource[] {
  return tree.UNSAFE_queryAllByType('Image' as never).map(node => node.props.source as ImageSource);
}

test('서명 주소가 바뀌어도 캐시 키는 저장소 경로 그대로다(사진을 다시 내려받지 않는다)', () => {
  expect(boardPhotoSource('set-1/a.jpg', 'https://signed/a?token=1')).toEqual({ uri: 'https://signed/a?token=1', cacheKey: 'board-photo:set-1/a.jpg' });
  expect(boardPhotoSource('set-1/a.jpg', 'https://signed/a?token=2').cacheKey).toBe(boardPhotoSource('set-1/a.jpg', 'https://signed/a?token=1').cacheKey);
});

test('글 보기 사진 줄은 경로 기준 캐시 키로 그린다', () => {
  const photos = [{ id: 'a', path: 'set-1/a.jpg' }, { id: 'b', path: 'set-1/b.jpg' }];
  const first = render(<BoardPhotoStrip photos={photos} urls={{ 'set-1/a.jpg': 'https://signed/a?t=1', 'set-1/b.jpg': 'https://signed/b?t=1' }} />);
  const again = render(<BoardPhotoStrip photos={photos} urls={{ 'set-1/a.jpg': 'https://signed/a?t=2', 'set-1/b.jpg': 'https://signed/b?t=2' }} />);
  expect(imageSources(first).map(source => source.cacheKey)).toEqual(['board-photo:set-1/a.jpg', 'board-photo:set-1/b.jpg']);
  expect(imageSources(again).map(source => source.cacheKey)).toEqual(imageSources(first).map(source => source.cacheKey));
  expect(imageSources(again)[0].uri).toBe('https://signed/a?t=2');
});

test('목록의 작은 사진도 첫 사진 경로로 캐시 키를 고정한다', () => {
  const post = {
    id: 'p1', store_id: 's', kind: 'free', title: '사진 글', author_id: 'u', author_name: '김', author_role: 'employee', audience: 'all',
    is_pinned: false, must_confirm: false, admin_only: false, allow_comments: true, hidden: false, created_at: '2026-12-05T10:00:00Z',
    edited_at: null, is_mine: false, is_read: true, confirmed_at: null, needs_confirm: false, photo_count: 2, first_photo_path: 'set-9/x.jpg', comment_count: 0,
  } as BoardPostSummary;
  const tree = render(<BoardPostRow post={post} first photoUrl="https://signed/x?t=3" onPress={() => undefined} />);
  expect(imageSources(tree)).toEqual([{ uri: 'https://signed/x?t=3', cacheKey: 'board-photo:set-9/x.jpg' }]);
});
