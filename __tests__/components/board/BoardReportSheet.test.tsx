import { Alert } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BoardReportSheet } from '../../../lib/components/board/BoardReportSheet';

const mockDirty: boolean[] = [];
jest.mock('../../../lib/components/ui/TitledSheet', () => ({ TitledSheet: ({ visible, title, children, footer, dirty }: any) => {
  const { Text, View } = require('react-native');
  mockDirty.push(!!dirty);
  return visible ? <View><Text>{title}</Text>{children}{footer}</View> : null;
} }));
jest.mock('../../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));

function submitButton() {
  return screen.getByRole('button', { name: '신고하기' });
}

beforeEach(() => { jest.clearAllMocks(); mockDirty.length = 0; });

test('사유를 골라야 신고하기 버튼이 켜진다', () => {
  // Arrange
  render(<BoardReportSheet visible onClose={jest.fn()} onSubmit={jest.fn()} />);
  // Assert
  expect(screen.getByText('어떤 점이 문제인가요?')).toBeTruthy();
  expect(submitButton().props.accessibilityState.disabled).toBe(true);
  // Act
  fireEvent.press(screen.getByRole('radio', { name: '스팸·광고' }));
  // Assert
  expect(submitButton().props.accessibilityState.disabled).toBe(false);
  // 사유만 고른 채로 닫을 때는 '버릴까요?'를 묻지 않는다.
  expect(mockDirty.at(-1)).toBe(false);
});

test('글을 적었을 때만 닫기 전에 버릴지 묻는다', () => {
  render(<BoardReportSheet visible onClose={jest.fn()} onSubmit={jest.fn()} />);
  fireEvent.press(screen.getByRole('radio', { name: '스팸·광고' }));
  fireEvent.changeText(screen.getByLabelText('자세한 내용'), '   ');
  expect(mockDirty.at(-1)).toBe(false);
  fireEvent.changeText(screen.getByLabelText('자세한 내용'), '광고 글이에요');
  expect(mockDirty.at(-1)).toBe(true);
});

test("'기타'는 내용을 한 글자 이상 적어야 켜지고 안내 문구가 바뀐다", () => {
  render(<BoardReportSheet visible onClose={jest.fn()} onSubmit={jest.fn()} />);
  expect(screen.getByPlaceholderText('자세한 내용을 적어 주세요(선택)')).toBeTruthy();
  fireEvent.press(screen.getByRole('radio', { name: '기타' }));
  const input = screen.getByPlaceholderText('어떤 점이 문제인지 적어 주세요');
  expect(submitButton().props.accessibilityState.disabled).toBe(true);
  fireEvent.changeText(input, '   ');
  expect(submitButton().props.accessibilityState.disabled).toBe(true);
  fireEvent.changeText(input, '반말을 해요');
  expect(submitButton().props.accessibilityState.disabled).toBe(false);
  expect(input.props.maxLength).toBe(300);
});

test('보내면 고른 사유와 적은 내용을 넘기고, 성공하면 시트를 닫은 뒤 안내를 띄운다', async () => {
  jest.useFakeTimers();
  try {
    // Arrange
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const onClose = jest.fn();
    const onSubmit = jest.fn().mockResolvedValue(false);
    render(<BoardReportSheet visible onClose={onClose} onSubmit={onSubmit} />);
    fireEvent.press(screen.getByRole('radio', { name: '욕설·괴롭힘' }));
    fireEvent.changeText(screen.getByPlaceholderText('자세한 내용을 적어 주세요(선택)'), ' 계속 욕을 해요 ');
    // Act
    await act(async () => { fireEvent.press(submitButton()); });
    // Assert
    expect(onSubmit).toHaveBeenCalledWith('abuse', '계속 욕을 해요');
    expect(onClose).toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(400); });
    expect(alert).toHaveBeenCalledWith('신고했어요', '확인한 뒤 필요한 조치를 할게요.');
  } finally { jest.useRealTimers(); }
});

test('실패하면 시트를 닫지 않고 고른 사유를 둔 채 안내를 보인다', async () => {
  const onClose = jest.fn();
  const onSubmit = jest.fn().mockRejectedValue({ code: '22023', message: 'BOARD_REPORT_LIMIT' });
  render(<BoardReportSheet visible onClose={onClose} onSubmit={onSubmit} />);
  fireEvent.press(screen.getByRole('radio', { name: '개인정보 노출' }));
  await act(async () => { fireEvent.press(submitButton()); });
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByText('잠시 뒤에 다시 신고해 주세요.')).toBeTruthy();
  expect(screen.getByRole('radio', { name: '개인정보 노출' }).props.accessibilityState.checked).toBe(true);

  onSubmit.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { fireEvent.press(submitButton()); });
  expect(screen.getByText('신고하지 못했어요. 다시 시도해 주세요.')).toBeTruthy();
});

test('시트를 다시 열면 고른 사유와 적은 내용을 비운다', () => {
  const view = render(<BoardReportSheet visible onClose={jest.fn()} onSubmit={jest.fn()} />);
  fireEvent.press(screen.getByRole('radio', { name: '기타' }));
  fireEvent.changeText(screen.getByPlaceholderText('어떤 점이 문제인지 적어 주세요'), '내용');
  view.rerender(<BoardReportSheet visible={false} onClose={jest.fn()} onSubmit={jest.fn()} />);
  view.rerender(<BoardReportSheet visible onClose={jest.fn()} onSubmit={jest.fn()} />);
  expect(screen.getByRole('radio', { name: '기타' }).props.accessibilityState.checked).toBe(false);
  expect(screen.getByPlaceholderText('자세한 내용을 적어 주세요(선택)').props.value).toBe('');
});
