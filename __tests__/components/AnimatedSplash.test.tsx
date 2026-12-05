import { act, fireEvent, render } from '@testing-library/react-native';
import { AnimatedSplash, SPLASH_TIMELINE_MS } from '../../lib/components/brand/AnimatedSplash';

const mockHide = jest.fn(() => Promise.resolve());
let mockReduced = false;
let mockFadeCallbacks: Array<(finished: boolean) => void> = [];
let mockFadeConfigs: Array<{ duration?: number }> = [];
const mockDelay = jest.fn((_delay: number, value: number) => value);
jest.mock('expo-router', () => ({ SplashScreen: { hideAsync: () => mockHide() } }));
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const { View, Easing } = require('react-native');
  return {
    __esModule: true, default: { View, createAnimatedComponent: (component: unknown) => component }, Easing,
    ReduceMotion: { Never: 'never', System: 'system' }, cancelAnimation: jest.fn(),
    useReducedMotion: () => mockReduced,
    useSharedValue: (initial: number) => React.useRef({
      current: initial, get() { return this.current; }, set(value: number) { this.current = value; },
    }).current,
    useAnimatedProps: () => ({}), useAnimatedStyle: () => ({}),
    // Only the overlay fade passes a completion callback; timeline steps never do.
    withTiming: (value: number, config: { duration?: number }, callback?: (finished: boolean) => void) => {
      if (callback) { mockFadeCallbacks.push(callback); mockFadeConfigs.push(config); }
      return value;
    },
    withSequence: (...values: number[]) => values[values.length - 1],
    withDelay: (delay: number, value: number) => mockDelay(delay, value),
  };
});
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (fn: () => void) => fn() }));

const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } };

beforeEach(() => {
  jest.useFakeTimers();
  mockReduced = false;
  mockFadeCallbacks = [];
  mockFadeConfigs = [];
  mockHide.mockClear();
  mockDelay.mockClear();
});
afterEach(() => jest.useRealTimers());

it('첫 장면이 깔리면 네이티브 스플래시를 한 번만 숨기고, 타임라인과 준비가 끝나야 걷힌다', () => {
  const finish = jest.fn();
  const view = render(<AnimatedSplash ready onFinish={finish} />);
  expect(mockHide).not.toHaveBeenCalled();
  const overlay = view.getByTestId('animated-splash');
  fireEvent(overlay, 'layout', layout);
  fireEvent(overlay, 'layout', layout); // 회전 등으로 다시 와도 다시 숨기거나 다시 재생하지 않는다
  expect(mockHide).toHaveBeenCalledTimes(1);
  expect(mockDelay).toHaveBeenCalledTimes(7); // X3 타임라인 7갈래가 한 번만 시작된다

  act(() => { jest.advanceTimersByTime(SPLASH_TIMELINE_MS - 1); });
  expect(mockFadeCallbacks).toHaveLength(0);
  act(() => { jest.advanceTimersByTime(1); });
  expect(mockFadeCallbacks).toHaveLength(1);
  expect(mockFadeConfigs[0].duration).toBe(350);
  expect(finish).not.toHaveBeenCalled();
  const fade = mockFadeCallbacks[0];
  act(() => { fade(true); fade(true); });
  expect(finish).toHaveBeenCalledTimes(1);
});

it('앱 준비가 늦으면 타임라인이 끝나도 마지막 장면에 머물다 준비되면 걷힌다', () => {
  const finish = jest.fn();
  const view = render(<AnimatedSplash ready={false} onFinish={finish} />);
  fireEvent(view.getByTestId('animated-splash'), 'layout', layout);
  act(() => { jest.advanceTimersByTime(SPLASH_TIMELINE_MS * 3); });
  expect(mockFadeCallbacks).toHaveLength(0);

  view.rerender(<AnimatedSplash ready onFinish={finish} />);
  expect(mockFadeCallbacks).toHaveLength(1);
  act(() => mockFadeCallbacks[0](true));
  expect(finish).toHaveBeenCalledTimes(1);
  expect(mockHide).toHaveBeenCalledTimes(1);
});

it('동작 줄이기면 타임라인을 기다리지 않고 준비되는 즉시 걷힌다', () => {
  mockReduced = true;
  const finish = jest.fn();
  const view = render(<AnimatedSplash ready onFinish={finish} />);
  fireEvent(view.getByTestId('animated-splash'), 'layout', layout);
  expect(mockDelay).not.toHaveBeenCalled(); // 타임라인 애니메이션 없음
  expect(mockHide).toHaveBeenCalledTimes(1);
  expect(mockFadeCallbacks).toHaveLength(1);
  expect(mockFadeConfigs[0].duration).toBe(200);
  act(() => mockFadeCallbacks[0](true));
  expect(finish).toHaveBeenCalledTimes(1);
});

it('페이드가 중간에 끊기면(finished=false) 끝내지 않는다', () => {
  const finish = jest.fn();
  const view = render(<AnimatedSplash ready onFinish={finish} />);
  fireEvent(view.getByTestId('animated-splash'), 'layout', layout);
  act(() => { jest.advanceTimersByTime(SPLASH_TIMELINE_MS); });
  act(() => mockFadeCallbacks[0](false));
  expect(finish).not.toHaveBeenCalled();
});

it('네이티브 스플래시 숨기기가 실패해도 타임라인은 계속된다', async () => {
  mockHide.mockImplementationOnce(() => Promise.reject(new Error('no splash')));
  const finish = jest.fn();
  const view = render(<AnimatedSplash ready onFinish={finish} />);
  fireEvent(view.getByTestId('animated-splash'), 'layout', layout);
  await act(async () => { jest.advanceTimersByTime(SPLASH_TIMELINE_MS); });
  act(() => mockFadeCallbacks[0](true));
  expect(finish).toHaveBeenCalledTimes(1);
});

it('준비 전에 사라지면 타이머를 정리해 경고 없이 끝난다', () => {
  const finish = jest.fn();
  const view = render(<AnimatedSplash ready onFinish={finish} />);
  fireEvent(view.getByTestId('animated-splash'), 'layout', layout);
  view.unmount();
  act(() => { jest.advanceTimersByTime(SPLASH_TIMELINE_MS); });
  expect(mockFadeCallbacks).toHaveLength(0);
  expect(finish).not.toHaveBeenCalled();
});
