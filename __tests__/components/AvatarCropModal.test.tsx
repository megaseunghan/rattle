import { fireEvent, render, screen } from '@testing-library/react-native';
import { AvatarCropModal } from '../../lib/components/account/AvatarCropModal';

jest.mock('expo-image', () => ({ Image: 'Image' }));
// 손동작은 실기기에서 확인한다. 여기서는 화면 구성과 '그대로 고르기' 계산만 본다(전역 reanimated mock에 손동작용 훅이 없다).
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native');
  const chain = (): unknown => new Proxy({}, { get: () => () => chain() });
  return { Gesture: { Pan: chain, Pinch: chain, Simultaneous: chain }, GestureDetector: ({ children }: any) => children, GestureHandlerRootView: View };
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const photo = { uri: 'file:///picked.jpg', width: 1200, height: 600 };

test('닫혀 있으면 아무것도 그리지 않는다', () => {
  render(<AvatarCropModal photo={null} onCancel={jest.fn()} onConfirm={jest.fn()} />);
  expect(screen.queryByText('사진 맞추기')).toBeNull();
});

test('제목·안내·버튼을 보이고, 그대로 고르면 가운데 짧은 변 정사각을 자른다', () => {
  const onConfirm = jest.fn(), onCancel = jest.fn();
  render(<AvatarCropModal photo={photo} onCancel={onCancel} onConfirm={onConfirm} />);
  expect(screen.getByText('사진 맞추기')).toBeTruthy();
  expect(screen.getByText('대표 이미지는 다른 Rattle 사용자에게 보여요.')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '이 사진으로 하기' }));
  expect(onConfirm).toHaveBeenCalledWith({ originX: 300, originY: 0, size: 600 });
  fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
});
