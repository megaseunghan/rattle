import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockHide = jest.fn(() => Promise.resolve());
const mockPrevent = jest.fn();
const mockLoad = jest.fn();
let mockAppReadyOnMount = true;
const mockGeneralModule = jest.fn();
jest.mock('expo-router', () => ({
  Navigator: ({ children }: any) => children, router: { replace: jest.fn() }, usePathname: () => '/',
  SplashScreen: { preventAutoHideAsync: () => mockPrevent(), hideAsync: () => mockHide() },
}));
jest.mock('../../lib/components/ApplicationRoot', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ onReady }: { onReady?: () => void }) => {
      mockGeneralModule();
      React.useEffect(() => { if (mockAppReadyOnMount) onReady?.(); }, [onReady]);
      return React.createElement(Text, null, '일반 앱');
    },
  };
});
jest.mock('../../lib/services/attendanceScannerEnrollment', () => ({ loadStoredAttendanceScannerRegistration: () => mockLoad() }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }: any) => children }));
jest.mock('../../lib/utils/applyGlobalFont', () => ({ applyGlobalFont: jest.fn() }));
jest.mock('../../app/attendance/scanner', () => () => require('react').createElement(require('react-native').Text, null, '매장폰 화면'));

const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } };

beforeEach(() => { mockHide.mockClear(); mockGeneralModule.mockClear(); mockLoad.mockResolvedValue(null); mockAppReadyOnMount = true; });

it('일반 앱은 세션 확인이 끝나고 시작 화면 타임라인이 지나면 시작 화면을 걷는다(네이티브 스플래시 숨기기는 한 번)', async () => {
  jest.useFakeTimers();
  try {
    const Root = require('../../app/_layout').default;
    const view = render(<Root />);
    expect(mockPrevent).toHaveBeenCalledTimes(1);
    fireEvent(view.getByTestId('animated-splash'), 'layout', layout);
    await waitFor(() => expect(view.getByText('일반 앱', { includeHiddenElements: true })).toBeTruthy());
    expect(view.getByTestId('animated-splash')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(2150); });
    expect(view.queryByTestId('animated-splash')).toBeNull();
    expect(mockHide).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

it('세션 확인이 끝나지 않으면 시작 화면이 남아 있다', async () => {
  jest.useFakeTimers();
  try {
    mockAppReadyOnMount = false;
    const Root = require('../../app/_layout').default;
    const view = render(<Root />);
    fireEvent(view.getByTestId('animated-splash'), 'layout', layout);
    await waitFor(() => expect(view.getByText('일반 앱', { includeHiddenElements: true })).toBeTruthy());
    await act(async () => { jest.advanceTimersByTime(10_000); });
    expect(view.getByTestId('animated-splash')).toBeTruthy();
  } finally { jest.useRealTimers(); }
});

it('매장폰은 판별이 끝나면 일반 앱을 열지 않고 시작 화면을 걷는다', async () => {
  jest.useFakeTimers();
  try {
    mockLoad.mockResolvedValue({ scannerId: 'scanner', storeId: 'store', storeName: '가상 매장', label: '매장폰' });
    const Root = require('../../app/_layout').default;
    const view = render(<Root />);
    fireEvent(view.getByTestId('animated-splash'), 'layout', layout);
    await waitFor(() => expect(view.getByText('매장폰 화면', { includeHiddenElements: true })).toBeTruthy());
    await act(async () => { jest.advanceTimersByTime(2150); });
    expect(view.queryByTestId('animated-splash')).toBeNull();
    expect(mockGeneralModule).not.toHaveBeenCalled();
    expect(mockHide).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

it('매장폰 판별이 실패해도 오류 안내가 보이게 시작 화면을 걷는다', async () => {
  jest.useFakeTimers();
  try {
    mockLoad.mockRejectedValue(new Error('storage'));
    const Root = require('../../app/_layout').default;
    const view = render(<Root />);
    fireEvent(view.getByTestId('animated-splash'), 'layout', layout);
    await waitFor(() => expect(view.getByText(/매장폰 등록 상태를 확인하지 못했어요/, { includeHiddenElements: true })).toBeTruthy());
    await act(async () => { jest.advanceTimersByTime(2150); });
    expect(view.queryByTestId('animated-splash')).toBeNull();
    expect(mockGeneralModule).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});
