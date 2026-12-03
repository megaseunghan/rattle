import { fireEvent, render, screen } from '@testing-library/react-native';
import { KeyboardAvoidingView, Text } from 'react-native';
import { TitledSheet } from '../../lib/components/ui/TitledSheet';

// 작은 화면(iPhone SE 375×667)에서 키보드가 뜨면 시트 제목·닫기가 상태 표시줄 위·화면 밖으로 밀리던 문제(2026-12-02 시뮬레이터 확인).
// 레이아웃 자체는 Jest가 계산하지 않으므로, 시트가 '키보드를 뺀 남은 공간'에 맞춰 줄어드는 구조인지 고정한다.
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 20, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
const mockSheetModalProps = jest.fn();
jest.mock('../../lib/components/ui/SheetModal', () => ({ SheetModal: (props: any) => { mockSheetModalProps(props); return props.visible ? props.children : null; } }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ width: 375, height: 667, scale: 2, fontScale: 1 }) }));

function renderSheet(onClose = jest.fn()) {
  render(<TitledSheet visible title="11월 5일(목)" onClose={onClose}><Text>본문</Text></TitledSheet>);
  return onClose;
}

describe('제목 있는 아래 시트', () => {
  it('덮개 위쪽에 상태 표시줄 높이만큼 여백을 둬 시트가 그 위로 올라가지 않는다', () => {
    renderSheet();
    expect(screen.getByTestId('titled-sheet-overlay')).toHaveStyle({ paddingTop: 28 });
  });

  it('키보드 회피 뷰는 덮개 하나뿐이다(시트만 감싸면 키보드 높이만큼 시트가 화면 밖으로 밀린다)', () => {
    renderSheet();
    const avoiding = screen.UNSAFE_getAllByType(KeyboardAvoidingView);
    expect(avoiding).toHaveLength(1);
    expect(avoiding[0].props.testID).toBe('titled-sheet-overlay');
  });

  it('시트는 키보드를 뺀 남은 높이에 맞춰 줄어들고, 길면 본문만 스크롤한다', () => {
    renderSheet();
    const sheet = screen.getByTestId('titled-sheet');
    expect(sheet).toHaveStyle({ flexShrink: 1, maxHeight: 667 * 0.88 });
    // 제목·닫기는 스크롤 밖(늘 보이는 머리)에 있고 본문만 스크롤 안에 있다.
    expect(screen.getByRole('header', { name: '11월 5일(목)' })).toBeTruthy();
    expect(screen.getByTestId('titled-sheet-body')).toHaveStyle({ flexShrink: 1 });
  });

  it('키보드가 떠 있어도 시트 안 버튼·입력 상자는 첫 터치에 눌린다(본문 스크롤이 터치를 가로채지 않음)', () => {
    renderSheet();
    expect(screen.getByTestId('titled-sheet-body').props.keyboardShouldPersistTaps).toBe('handled');
  });

  it('시트가 완전히 닫힌 뒤 알림(onDismiss)을 모달에 그대로 넘긴다(#171 연속 시트 열기)', () => {
    const onDismiss = jest.fn();
    render(<TitledSheet visible title="12월 2일" onClose={jest.fn()} onDismiss={onDismiss}><Text>본문</Text></TitledSheet>);
    expect(mockSheetModalProps).toHaveBeenLastCalledWith(expect.objectContaining({ onDismiss }));
  });

  it('닫기를 누르면 onClose를 부른다', () => {
    const onClose = renderSheet();
    const [, closeButton] = screen.getAllByRole('button', { name: '닫기' });
    fireEvent.press(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('onBack이 없으면 뒤로 단추가 없다(기존 시트 모양 유지)', () => {
    renderSheet();
    expect(screen.queryByRole('button', { name: '뒤로' })).toBeNull();
  });

  describe('뒤로(onBack)를 받으면 — 같은 시트 안 다음 단계(S50 고치기)', () => {
    function renderBackable() {
      const onClose = jest.fn();
      const onBack = jest.fn();
      render(<TitledSheet visible title="퇴근 시각 고치기" onClose={onClose} onBack={onBack}><Text>본문</Text></TitledSheet>);
      return { onClose, onBack };
    }

    it('제목 왼쪽 뒤로 단추를 두고 닫기는 숨긴다', () => {
      renderBackable();
      expect(screen.queryByRole('button', { name: '닫기' })).toBeNull();
      expect(screen.getAllByRole('button', { name: '뒤로' })).toHaveLength(2); // 덮개 + 머리 단추
    });

    it('뒤로 단추·덮개·Android 뒤로는 모두 onBack을 부르고 onClose는 부르지 않는다', () => {
      const { onClose, onBack } = renderBackable();
      const [backdrop, backButton] = screen.getAllByRole('button', { name: '뒤로' });
      fireEvent.press(backButton);
      fireEvent.press(backdrop);
      mockSheetModalProps.mock.lastCall[0].onRequestClose();
      expect(onBack).toHaveBeenCalledTimes(3);
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});
