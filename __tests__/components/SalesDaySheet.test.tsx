import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { ManualSalesView, type ManualSalesData } from '../../lib/components/sales/ManualSalesView';
import { UserFacingError } from '../../lib/utils/error';
import type { ManualSale } from '../../types';

const mockSave = jest.fn();
jest.mock('../../lib/services/manualSales', () => ({ saveManualSale: (...args: unknown[]) => mockSave(...args) }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useNavigation: () => ({ addListener: () => () => {}, dispatch: jest.fn() }) }));
let mockPreview = 'self';
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ devPreviewMode: mockPreview }) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/ui/TitledSheet', () => ({ TitledSheet: ({ visible, title, onClose, children }: any) => {
  const { Text, View } = require('react-native');
  const { Pressable } = require('react-native');
  return visible ? <View testID="day-sheet"><Text>{title}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="시트 닫기" onPress={onClose} />{children}</View> : null;
} }));

const row = (date: string, card: number, cash: number, discount = 0): ManualSale => ({
  id: `id-${date}`, store_id: 'store', date, card_amount: card, cash_amount: cash, discount_amount: discount, memo: null, created_by: null, created_at: '',
});

function data(overrides: Partial<ManualSalesData> = {}): ManualSalesData {
  return { sales: [row('2026-11-05', 2000, 1000, 500)], loading: false, ready: true, refreshing: false, error: null, actionError: null,
    removingId: null, refetch: jest.fn().mockResolvedValue(undefined), remove: jest.fn().mockResolvedValue('deleted'), ...overrides };
}

function renderView(options: { canEdit: boolean; current?: ManualSalesData }) {
  const onToast = jest.fn();
  const current = options.current ?? data();
  const view = (next: ManualSalesData) => <ManualSalesView storeId="store" month="2026-11" today="2026-11-20" firstDate={null} tab="calendar" sort="new"
    onToggleSort={jest.fn()} canEdit={options.canEdit} current={next} previous={data({ sales: [] })} onToast={onToast} />;
  const utils = render(view(current));
  return { onToast, current, rerender: (next: ManualSalesData) => utils.rerender(view(next)) };
}

beforeEach(() => { jest.clearAllMocks(); mockPreview = 'self'; });

describe('매출 하루 시트', () => {
  it('파트타이머는 금액·세부를 읽기만 하고 입력·삭제 버튼이 없다', () => {
    renderView({ canEdit: false });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    expect(screen.getByText('11월 5일(목)')).toBeTruthy();
    expect(screen.getByText('입력·수정은 사장님·점장님·정규직 직원이 해요.')).toBeTruthy();
    expect(screen.queryByText('저장하기')).toBeNull();
    expect(screen.queryByText('이 날 매출 삭제하기')).toBeNull();
    expect(screen.queryByLabelText('카드 금액, 원')).toBeNull();
  });

  it('파트타이머가 빈 날을 누르면 아직 입력 전이라고 보이고 닫기만 있다', () => {
    renderView({ canEdit: false });
    fireEvent.press(screen.getByRole('button', { name: '11월 6일 매출 비어 있음' }));
    expect(screen.getByText('아직 입력 전이에요')).toBeTruthy();
    expect(screen.getByText('닫기')).toBeTruthy();
    expect(screen.queryByText('매출 입력하기')).toBeNull();
  });

  it('빈 날은 금액을 넣어야 매출 입력하기가 켜지고, 새로 넣기로 저장한다', async () => {
    mockSave.mockResolvedValue({ ...row('2026-11-06', 12000, 0) });
    const { onToast } = renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 6일 매출 비어 있음' }));
    expect(screen.getByText('이 날 매출이 비어 있어요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '매출 입력하기' })).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('카드 금액, 원'), '12,000');
    expect(screen.getByText('12,000원')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '매출 입력하기' })); });
    expect(mockSave).toHaveBeenCalledWith({ storeId: 'store', date: '2026-11-06', cardAmount: 12000, cashAmount: 0, discountAmount: 0, memo: null, expected: null });
    expect(onToast).toHaveBeenCalledWith('11월 6일 매출을 저장했어요');
    expect(screen.queryByTestId('day-sheet')).toBeNull();
  });

  it('입력한 날은 바꿔야 저장하기가 켜지고, 본 값 그대로일 때만 고친다(조건부 저장)', async () => {
    mockSave.mockResolvedValue(row('2026-11-05', 2500, 1000, 500));
    renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('카드 금액, 원'), '2500');
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
    expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ cardAmount: 2500, cashAmount: 1000, discountAmount: 500, expected: row('2026-11-05', 2000, 1000, 500) }));
  });

  it('충돌하면 안내를 보이고 작성 내용은 남긴 채 목록을 다시 받는다', async () => {
    mockSave.mockRejectedValue(new UserFacingError('다른 곳에서 매출이 등록되거나 변경됐어요.'));
    const { current } = renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    fireEvent.changeText(screen.getByLabelText('현금 금액, 원'), '4000');
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
    expect(screen.getByText('다른 곳에서 매출이 등록되거나 변경됐어요.')).toBeTruthy();
    expect(screen.getByLabelText('현금 금액, 원').props.value).toBe('4,000');
    expect(current.refetch).toHaveBeenCalled();
    expect(screen.getByText('저장된 값 불러오기')).toBeTruthy();
  });

  it('삭제는 날짜·금액을 말하는 확인창 뒤에 지우고 시트를 닫는다', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { onToast, current } = renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    fireEvent.press(screen.getByText('이 날 매출 삭제하기'));
    const [title, message, buttons] = alert.mock.calls[0] as [string, string, { text: string; onPress?: () => void }[]];
    expect(title).toBe('11월 5일 매출을 삭제할까요?');
    expect(message).toBe('카드 2,000원 · 현금 1,000원, 합계 3,000원이 지워지고 손익에서도 빠져요. 되돌릴 수 없어요.');
    expect(buttons.map(b => b.text)).toEqual(['닫기', '삭제하기']);
    await act(async () => { buttons[1].onPress?.(); });
    expect(current.remove).toHaveBeenCalledWith('id-2026-11-05');
    expect(onToast).toHaveBeenCalledWith('11월 5일 매출을 삭제했어요');
    expect(screen.queryByTestId('day-sheet')).toBeNull();
    alert.mockRestore();
  });

  it('다시 받는 중이면 삭제를 막는다', () => {
    renderView({ canEdit: true, current: data({ refreshing: true }) });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    expect(screen.getByRole('button', { name: '이 날 매출 삭제하기' })).toBeDisabled();
  });

  it('삭제 결과를 모르면 시트를 닫고, 다시 불러오기 전까지 삭제를 막는다', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const remove = jest.fn().mockResolvedValue('uncertain');
    const { rerender } = renderView({ canEdit: true, current: data({ remove }) });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    fireEvent.press(screen.getByText('이 날 매출 삭제하기'));
    const buttons = alert.mock.calls[0][2] as { onPress?: () => void }[];
    await act(async () => { buttons[1].onPress?.(); });
    expect(screen.queryByTestId('day-sheet')).toBeNull();
    rerender(data({ remove, actionError: '삭제 여부를 확인하지 못했어요. 다시 불러와 실제 내역을 확인해 주세요.' }));
    expect(screen.getByText('삭제 결과를 확인하지 못했어요')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    expect(screen.getByRole('button', { name: '이 날 매출 삭제하기' })).toBeDisabled();
    alert.mockRestore();
  });

  it('시트를 연 동안 다른 곳에서 값이 바뀌면 알리고, 불러오기 전까지 저장·삭제를 막으며 기준은 처음 본 값이다', async () => {
    const { rerender } = renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    fireEvent.changeText(screen.getByLabelText('카드 금액, 원'), '2200');
    rerender(data({ sales: [row('2026-11-05', 2500, 1000, 500)] }));
    expect(screen.getByText('이 날 매출이 처음 연 값과 달라졌어요. 지금 저장된 값은 카드 2,500원 · 현금 1,000원 · 할인 500원이에요. 불러온 뒤 고쳐 주세요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '이 날 매출 삭제하기' })).toBeDisabled();
    expect(screen.getByLabelText('카드 금액, 원').props.value).toBe('2,200');
    fireEvent.press(screen.getByText('바뀐 값 불러오기'));
    expect(screen.getByLabelText('카드 금액, 원').props.value).toBe('2,500');
    fireEvent.changeText(screen.getByLabelText('카드 금액, 원'), '2600');
    mockSave.mockResolvedValue(row('2026-11-05', 2600, 1000, 500));
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
    expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ cardAmount: 2600, expected: row('2026-11-05', 2500, 1000, 500) }));
  });

  it('빈 날을 쓰는 동안 다른 곳에서 먼저 입력하면 덮어쓰지 않고 알린다', () => {
    const { rerender } = renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 6일 매출 비어 있음' }));
    fireEvent.changeText(screen.getByLabelText('현금 금액, 원'), '5000');
    rerender(data({ sales: [row('2026-11-05', 2000, 1000, 500), row('2026-11-06', 0, 7000)] }));
    expect(screen.getByText(/이 날 매출이 처음 연 값과 달라졌어요/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '매출 입력하기' })).toBeDisabled();
  });

  it('저장 응답을 못 받았지만 다시 받은 값이 쓴 값과 같으면 저장된 것으로 알린다', async () => {
    mockSave.mockRejectedValue(new Error('network'));
    const { current, rerender } = renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    fireEvent.changeText(screen.getByLabelText('카드 금액, 원'), '2200');
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '저장하기' })); });
    expect(current.refetch).toHaveBeenCalled();
    rerender(data({ sales: [row('2026-11-05', 2200, 1000, 500)] }));
    expect(screen.queryByText(/처음 연 값과 달라졌어요/)).toBeNull();
    expect(screen.getByText('이 값으로 저장돼 있어요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled();
  });

  it('화면 미리보기 중에는 저장하지 않고 안내만 보인다', async () => {
    mockPreview = 'regular';
    renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 6일 매출 비어 있음' }));
    fireEvent.changeText(screen.getByLabelText('카드 금액, 원'), '1000');
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '매출 입력하기' })); });
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('day-sheet')).toBeTruthy();
  });

  it('시트를 연 뒤 미리보기로 바꿔도 저장하지 않는다', async () => {
    const { rerender, current } = renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 6일 매출 비어 있음' }));
    fireEvent.changeText(screen.getByLabelText('카드 금액, 원'), '1000');
    mockPreview = 'part_time';
    rerender({ ...current });
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '매출 입력하기' })); });
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('저장을 연달아 눌러도 한 번만 보낸다', async () => {
    let finish!: (value: ManualSale) => void;
    mockSave.mockImplementation(() => new Promise<ManualSale>(resolve => { finish = resolve; }));
    renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 6일 매출 비어 있음' }));
    fireEvent.changeText(screen.getByLabelText('카드 금액, 원'), '1000');
    const button = screen.getByRole('button', { name: '매출 입력하기' });
    await act(async () => { fireEvent.press(button); fireEvent.press(button); });
    expect(mockSave).toHaveBeenCalledTimes(1);
    await act(async () => { finish(row('2026-11-06', 1000, 0)); });
  });

  it('작성 중에 닫으면 공통 문구로 확인하고, 계속 적기를 고르면 입력값이 남는다', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    fireEvent.changeText(screen.getByLabelText('현금 금액, 원'), '4000');
    fireEvent.press(screen.getByRole('button', { name: '시트 닫기' }));
    const [title, , buttons] = alert.mock.calls[0] as [string, string, { text: string; onPress?: () => void }[]];
    expect(title).toBe('적은 내용을 버릴까요?');
    expect(buttons.map(b => b.text)).toEqual(['계속 적기', '버리기']);
    buttons[0].onPress?.();
    expect(screen.getByTestId('day-sheet')).toBeTruthy();
    expect(screen.getByLabelText('현금 금액, 원').props.value).toBe('4,000');
    alert.mockRestore();
  });

  it('카드·현금을 모두 지우면 왜 저장이 안 되는지 보인다', () => {
    renderView({ canEdit: true });
    fireEvent.press(screen.getByRole('button', { name: '11월 5일 매출 3,000원' }));
    fireEvent.changeText(screen.getByLabelText('카드 금액, 원'), '');
    fireEvent.changeText(screen.getByLabelText('현금 금액, 원'), '');
    expect(screen.getByText('카드나 현금 금액을 입력해 주세요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '저장하기' })).toBeDisabled();
  });

  it('이 달 최고 매출인 날을 짙은 파랑 칸·흰 글자로 표시하고 화면 읽기에도 알린다', () => {
    renderView({ canEdit: true, current: data({ sales: [row('2026-11-05', 2000, 1000), row('2026-11-06', 5000, 0)] }) });
    const top = screen.getByRole('button', { name: '11월 6일 매출 5,000원, 이 달 최고 매출' });
    expect(top).toHaveStyle({ backgroundColor: '#173B70' });
    expect(within(top).getByText('6')).toHaveStyle({ color: '#FFFFFF' });
    expect(within(top).queryByTestId('today-dot')).toBeNull();
    expect(screen.getByRole('button', { name: '11월 5일 매출 3,000원' })).not.toHaveStyle({ backgroundColor: '#173B70' });
    expect(screen.getByText('짙은 파랑은 이 달 매출이 가장 높은 날이에요')).toBeTruthy();
  });

  it('매출 있는 날이 하루뿐이거나, 불러오는 중이거나, 다시 받기에 실패했으면 최고 날을 표시하지 않는다', () => {
    const { rerender } = renderView({ canEdit: true });
    expect(screen.queryByText('짙은 파랑은 이 달 매출이 가장 높은 날이에요')).toBeNull();
    const two = [row('2026-11-05', 2000, 1000), row('2026-11-06', 5000, 0)];
    rerender(data({ sales: two, ready: false, loading: true }));
    expect(screen.queryByText('짙은 파랑은 이 달 매출이 가장 높은 날이에요')).toBeNull();
    rerender(data({ sales: two, error: '매출 조회 실패' }));
    expect(screen.getByText('마지막으로 받은 내역이에요. 다시 불러와 확인해 주세요.')).toBeTruthy();
    expect(screen.queryByText('짙은 파랑은 이 달 매출이 가장 높은 날이에요')).toBeNull();
    expect(screen.queryByRole('button', { name: /이 달 최고 매출/ })).toBeNull();
  });

  it('오늘이 최고 날이면 흰 점으로 오늘을 알린다', () => {
    const onToast = jest.fn();
    render(<ManualSalesView storeId="store" month="2026-11" today="2026-11-06" firstDate={null} tab="calendar" sort="new" onToggleSort={jest.fn()}
      canEdit current={data({ sales: [row('2026-11-05', 2000, 1000), row('2026-11-06', 5000, 0)] })} previous={data({ sales: [] })} onToast={onToast} />);
    const top = screen.getByRole('button', { name: '11월 6일 오늘 매출 5,000원, 이 달 최고 매출' });
    expect(within(top).getByTestId('today-dot')).toBeTruthy();
  });

  it('이번 달 카드에 합계·카드·현금·할인과 비율 칩을 보인다', () => {
    renderView({ canEdit: true });
    expect(screen.getByText('11월 매출')).toBeTruthy();
    expect(screen.getByText('3,000원')).toBeTruthy();
    expect(screen.getByText('67%')).toBeTruthy();
    expect(screen.getByText('33%')).toBeTruthy();
    expect(screen.getByText('500원')).toBeTruthy();
    expect(screen.getByText('점선은 매출이 비어 있는 날이에요')).toBeTruthy();
  });
});
