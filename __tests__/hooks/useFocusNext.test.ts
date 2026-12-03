import { act, renderHook } from '@testing-library/react-native';
import { useFocusNext } from '../../lib/hooks/useFocusNext';

const input = () => ({ focus: jest.fn() });

describe('useFocusNext', () => {
  it('이미 그려진 칸은 바로 커서를 옮긴다', () => {
    const { result } = renderHook(() => useFocusNext());
    const qty = input();
    act(() => { result.current.register('a')(qty); });
    act(() => { result.current.focusNext('a'); });
    expect(qty.focus).toHaveBeenCalledTimes(1);
  });

  it('아직 없는 칸은 그려지는 순간 한 번만 커서를 옮긴다', () => {
    const { result } = renderHook(() => useFocusNext());
    act(() => { result.current.focusNext('new'); });
    const qty = input();
    act(() => { result.current.register('new')(qty); });
    expect(qty.focus).toHaveBeenCalledTimes(1);
    // 다시 붙어도(다시 그려져도) 또 옮기지 않는다.
    act(() => { result.current.register('new')(null); result.current.register('new')(qty); });
    expect(qty.focus).toHaveBeenCalledTimes(1);
  });

  it('같은 이름에는 같은 ref 함수를 돌려주고, 취소하면 옮기지 않는다', () => {
    const { result } = renderHook(() => useFocusNext());
    expect(result.current.register('x')).toBe(result.current.register('x'));
    act(() => { result.current.focusNext('later'); result.current.cancel(); });
    const qty = input();
    act(() => { result.current.register('later')(qty); });
    expect(qty.focus).not.toHaveBeenCalled();
  });
});
