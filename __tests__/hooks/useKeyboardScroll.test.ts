import { act, renderHook } from '@testing-library/react-native';
import { Keyboard } from 'react-native';
import { useKeyboardScroll } from '../../lib/hooks/useKeyboardScroll';

/** 입력칸: 화면 아래(키보드에 가린 자리)에 있다고 잰다 */
const input = () => ({ measureInWindow: jest.fn((cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 700, 300, 40)) });

function setup() {
  let onShow: (() => void) | undefined;
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, cb: () => void) => {
    if (event === 'keyboardDidShow') onShow = cb;
    return { remove: jest.fn() };
  }) as never);
  const hook = renderHook(() => useKeyboardScroll());
  const scrollTo = jest.fn();
  // 보이는 영역: 위 0, 높이 500 → 입력칸(700~740)은 가려 있다
  (hook.result.current.scrollRef as { current: unknown }).current = {
    getNativeScrollRef: () => ({ measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 0, 300, 500) }),
    scrollTo,
  };
  return { hook, scrollTo, showKeyboard: () => onShow?.() };
}

describe('useKeyboardScroll', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

  it('누른 칸이 가리면 키보드가 다 올라온 뒤 가린 만큼만 올린다', () => {
    const { hook, scrollTo } = setup();
    act(() => { hook.result.current.focusInput(input()); });
    act(() => { jest.advanceTimersByTime(300); });
    expect(scrollTo).toHaveBeenCalledWith({ y: 256, animated: true });
  });

  it('칸에서 나간 뒤(blurInput) 키보드가 다시 떠도 옛 칸 쪽으로 스크롤하지 않는다', () => {
    const { hook, scrollTo, showKeyboard } = setup();
    act(() => { hook.result.current.focusInput(input()); });
    act(() => { hook.result.current.blurInput(); });
    act(() => { showKeyboard(); jest.advanceTimersByTime(300); });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
