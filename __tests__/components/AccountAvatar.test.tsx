import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { AccountAvatar } from '../../lib/components/account/AccountAvatar';

const mockChange = jest.fn(), mockRemove = jest.fn(), mockPick = jest.fn(), mockMeasure = jest.fn(), mockPrepare = jest.fn();
let mockSource: { uri: string; cacheKey: string } | null = null;
let mockCanWrite = true;
let mockUserId = 'me';
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: mockUserId } }) }));
jest.mock('../../lib/hooks/useScopedWriteGuard', () => ({ useScopedWriteGuard: () => () => mockCanWrite }));
jest.mock('../../lib/hooks/useAvatars', () => ({ useMyAvatar: () => ({ source: mockSource, change: mockChange, remove: mockRemove, busy: false }) }));
jest.mock('../../lib/media/avatarPhoto', () => ({
  pickAvatarPhoto: (...args: unknown[]) => mockPick(...args),
  measureAvatarPhoto: (...args: unknown[]) => mockMeasure(...args),
  prepareAvatarBytes: (...args: unknown[]) => mockPrepare(...args),
}));
// 시트는 보일 때 내용을 그리고, 닫히면 다 내려간 뒤처럼 onDismiss를 부른다.
jest.mock('../../lib/components/ui/TitledSheet', () => ({ TitledSheet: ({ visible, title, children, onDismiss }: any) => {
  const React = require('react'); const { Text, View } = require('react-native');
  const was = React.useRef(visible);
  React.useEffect(() => { if (was.current && !visible) onDismiss?.(); was.current = visible; }, [visible, onDismiss]);
  return visible ? <View testID="sheet"><Text>{title}</Text>{children}</View> : null;
} }));
jest.mock('../../lib/components/account/AvatarCropModal', () => ({ AvatarCropModal: ({ photo, onConfirm, onCancel }: any) => {
  const { Pressable, Text, View } = require('react-native');
  return photo ? <View testID="crop">
    <Pressable accessibilityRole="button" accessibilityLabel="이 사진으로 하기" onPress={() => onConfirm({ originX: 1, originY: 2, size: 300 })}><Text>ok</Text></Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="취소" onPress={onCancel}><Text>cancel</Text></Pressable>
  </View> : null;
} }));

const onResult = jest.fn();
beforeEach(() => {
  jest.clearAllMocks(); mockSource = null; mockCanWrite = true; mockUserId = 'me';
  mockPick.mockResolvedValue('file:///picked.jpg');
  mockMeasure.mockResolvedValue({ width: 1200, height: 900 });
  mockPrepare.mockResolvedValue(new ArrayBuffer(4));
  mockChange.mockResolvedValue(undefined);
  mockRemove.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const openSheet = () => fireEvent.press(screen.getByRole('button', { name: '대표 이미지 바꾸기' }));

test('누르면 사진 고르기·사진 찍기 시트가 열리고, 사진이 없으면 지우기는 없다', () => {
  render(<AccountAvatar name="최유진" onResult={onResult} />);
  openSheet();
  expect(screen.getByText('대표 이미지')).toBeTruthy();
  expect(screen.getByRole('button', { name: '사진 고르기' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '사진 찍기' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '지우기' })).toBeNull();
});

test('고른 사진을 맞춘 뒤 올리면 화면 안에 바꿨다고 알린다', async () => {
  render(<AccountAvatar name="최유진" onResult={onResult} />);
  openSheet();
  fireEvent.press(screen.getByRole('button', { name: '사진 고르기' }));
  // 시트가 내려간 뒤에 사진 고르기를 연다.
  await waitFor(() => expect(mockPick).toHaveBeenCalledWith('library'));
  await waitFor(() => expect(screen.getByTestId('crop')).toBeTruthy());
  expect(mockMeasure).toHaveBeenCalledWith('file:///picked.jpg');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '이 사진으로 하기' })); });
  expect(mockPrepare).toHaveBeenCalledWith('file:///picked.jpg', { originX: 1, originY: 2, size: 300 }, { width: 1200, height: 900 });
  expect(mockChange).toHaveBeenCalledTimes(1);
  expect(onResult).toHaveBeenLastCalledWith({ kind: 'saved', text: '대표 이미지를 바꿨어요' });
});

test('고르기를 취소하면 아무것도 바꾸지 않는다', async () => {
  mockPick.mockResolvedValue(null);
  render(<AccountAvatar name="최유진" onResult={onResult} />);
  openSheet();
  fireEvent.press(screen.getByRole('button', { name: '사진 찍기' }));
  await waitFor(() => expect(mockPick).toHaveBeenCalledWith('camera'));
  expect(mockMeasure).not.toHaveBeenCalled();
  expect(screen.queryByTestId('crop')).toBeNull();
  expect(mockChange).not.toHaveBeenCalled();
});

test('올리기에 실패하면 원문 대신 다시 해 보라는 안내를 보인다', async () => {
  mockChange.mockRejectedValue(new Error('new row violates row-level security policy'));
  render(<AccountAvatar name="최유진" onResult={onResult} />);
  openSheet();
  fireEvent.press(screen.getByRole('button', { name: '사진 고르기' }));
  await waitFor(() => expect(screen.getByTestId('crop')).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '이 사진으로 하기' })); });
  expect(onResult).toHaveBeenLastCalledWith({ kind: 'error', text: '대표 이미지를 바꾸지 못했어요. 다시 시도해 주세요.' });
});

test('올리는 중 계정이 바뀌면 결과를 화면에 알리지 않는다', async () => {
  let finish: () => void = () => {};
  mockChange.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const view = render(<AccountAvatar name="최유진" onResult={onResult} />);
  openSheet();
  fireEvent.press(screen.getByRole('button', { name: '사진 고르기' }));
  await waitFor(() => expect(screen.getByTestId('crop')).toBeTruthy());
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '이 사진으로 하기' })); });
  onResult.mockClear();
  mockUserId = 'other';
  view.rerender(<AccountAvatar name="다른 사람" onResult={onResult} />);
  await act(async () => { finish(); });
  expect(onResult).not.toHaveBeenCalled();
});

test('지우기는 확인한 뒤에만 지우고 지웠다고 알린다', async () => {
  mockSource = { uri: 'https://signed/me', cacheKey: 'avatar:me:1' };
  render(<AccountAvatar name="최유진" onResult={onResult} />);
  openSheet();
  fireEvent.press(screen.getByRole('button', { name: '지우기' }));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
  const [title, , buttons] = (Alert.alert as jest.Mock).mock.calls[0];
  expect(title).toBe('대표 이미지를 지울까요?');
  expect(buttons.map((button: { text: string }) => button.text)).toEqual(['닫기', '지우기']);
  expect(mockRemove).not.toHaveBeenCalled();
  await act(async () => { buttons[1].onPress(); });
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(onResult).toHaveBeenLastCalledWith({ kind: 'saved', text: '대표 이미지를 지웠어요' });
});

test('역할 미리보기 중에는 시트를 열지 않고 저장할 수 없다고 알린다', () => {
  mockCanWrite = false;
  render(<AccountAvatar name="최유진" onResult={onResult} />);
  openSheet();
  expect(screen.queryByTestId('sheet')).toBeNull();
  expect(onResult).toHaveBeenLastCalledWith({ kind: 'error', text: '역할 미리보기 중에는 저장할 수 없어요.' });
});
