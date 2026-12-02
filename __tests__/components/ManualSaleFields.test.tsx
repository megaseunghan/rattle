import { fireEvent, render, screen } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import { AmountField } from '../../lib/components/sales/ManualSaleFields';

// 2026-12-02 실기기: 카드·현금·할인 칸을 옮겨 누를 때 회색 상자 가장자리('원' 포함)를 누르면 키보드만 내려가고 칸이 안 바뀌었다.
// 입력칸이 상자 높이를 다 채우고, 상자 어디를 눌러도 그 칸으로 옮겨 가는지 고정한다.
describe('매출 금액 입력 줄', () => {
  it('회색 상자를 누르면 그 칸의 입력으로 옮겨 간다', () => {
    const focus = jest.spyOn(TextInput.prototype, 'focus').mockImplementation(() => {});
    render(<AmountField label="현금" value="340000" onChange={jest.fn()} editable />);
    fireEvent.press(screen.getByTestId('amount-box-현금'));
    expect(focus).toHaveBeenCalledTimes(1);
    focus.mockRestore();
  });

  it('입력칸은 상자 높이를 다 채운다(가장자리를 눌러도 입력칸이 눌리게)', () => {
    render(<AmountField label="카드" value="" onChange={jest.fn()} editable />);
    expect(screen.getByLabelText('카드 금액, 원')).toHaveStyle({ alignSelf: 'stretch' });
  });

  it('저장 중(입력 막힘)에는 상자를 눌러도 칸으로 옮기지 않는다', () => {
    const focus = jest.spyOn(TextInput.prototype, 'focus').mockImplementation(() => {});
    render(<AmountField label="할인" value="" onChange={jest.fn()} editable={false} />);
    fireEvent.press(screen.getByTestId('amount-box-할인'));
    expect(focus).not.toHaveBeenCalled();
    focus.mockRestore();
  });

  it('상자는 읽기 도구에 따로 잡히지 않고 입력칸 하나로 읽힌다', () => {
    render(<AmountField label="카드" value="" onChange={jest.fn()} editable />);
    expect(screen.getByTestId('amount-box-카드').props.accessible).toBe(false);
    expect(screen.getByTestId('amount-box-카드').props.focusable).toBe(false);
  });
});
