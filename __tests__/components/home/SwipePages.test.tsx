import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, ScrollView, Text } from 'react-native';
import { SwipePages } from '../../../lib/components/home/SwipePages';
import { TabPagerContext } from '../../../lib/contexts/TabPagerContext';

const PAGES = ['a', 'b', 'c'] as const;
const mockLock = jest.fn();
const pager: any = { setPagerGestureActive: mockLock };

function renderPages(selected: 'a' | 'b' | 'c', onChange = jest.fn()) {
  const view = render(<TabPagerContext.Provider value={pager}>
    <SwipePages pages={PAGES} selected={selected} onChange={onChange} renderPage={id => <Text>쪽 {id}</Text>} accessibilityLabel="밀기" testID="pages" />
  </TabPagerContext.Provider>);
  return { ...view, onChange };
}
const layout = (width: number) => fireEvent(screen.getByTestId('pages'), 'layout', { nativeEvent: { layout: { width, height: 100, x: 0, y: 0 } } });
const scroll = (x: number) => fireEvent.scroll(screen.getByTestId('pages'), { nativeEvent: { contentOffset: { x, y: 0 }, contentSize: { width: 900, height: 100 }, layoutMeasurement: { width: 300, height: 100 } } });

beforeEach(() => { jest.clearAllMocks(); jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false); });

it('절반을 넘게 밀면 다음 쪽으로 바꾸고, 절반 전에는 그대로 둔다', () => {
  const { onChange } = renderPages('a');
  layout(300);
  scroll(140);
  expect(onChange).not.toHaveBeenCalled();
  scroll(160);
  expect(onChange).toHaveBeenCalledWith('b');
});

it('미는 동안 하단 탭 넘김을 잠그고 손을 떼면 푼다', () => {
  renderPages('a');
  fireEvent(screen.getByTestId('pages'), 'scrollBeginDrag');
  expect(mockLock).toHaveBeenLastCalledWith(expect.any(String), true);
  fireEvent(screen.getByTestId('pages'), 'momentumScrollEnd');
  expect(mockLock).toHaveBeenLastCalledWith(expect.any(String), false, true);
});

it('탭을 눌러 옮기는 중에는 지나가는 쪽으로 바꾸지 않는다', () => {
  const view = renderPages('a');
  layout(300);
  view.rerender(<TabPagerContext.Provider value={pager}>
    <SwipePages pages={PAGES} selected="c" onChange={view.onChange} renderPage={id => <Text>쪽 {id}</Text>} accessibilityLabel="밀기" testID="pages" />
  </TabPagerContext.Provider>);
  scroll(300); // b를 지나가는 중
  expect(view.onChange).not.toHaveBeenCalled();
  scroll(600);
  scroll(300); // 도착한 뒤 사용자가 되돌려 밀면 바뀐다
  expect(view.onChange).toHaveBeenCalledWith('b');
});

it('보이지 않는 쪽은 화면 읽기에서 숨긴다', () => {
  renderPages('b');
  expect(screen.getByText('쪽 b')).toBeTruthy();
  expect(screen.queryByText('쪽 a')).toBeNull();
  expect(screen.getByText('쪽 a', { includeHiddenElements: true })).toBeTruthy();
});

function rerenderTo(view: ReturnType<typeof renderPages>, selected: 'a' | 'b' | 'c') {
  view.rerender(<TabPagerContext.Provider value={pager}>
    <SwipePages pages={PAGES} selected={selected} onChange={view.onChange} renderPage={id => <Text>쪽 {id}</Text>} accessibilityLabel="밀기" testID="pages" />
  </TabPagerContext.Provider>);
}

it('탭을 누르면 그 쪽으로 미끄러져 간다', async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype as any, 'scrollTo').mockImplementation(() => undefined);
  const view = renderPages('a');
  await act(async () => {});
  layout(300);
  rerenderTo(view, 'c');
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 600, animated: true });
  scrollTo.mockRestore();
});

it('동작 줄이기가 켜져 있으면 탭을 눌렀을 때 미끄러지지 않고 바로 옮긴다', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const scrollTo = jest.spyOn(ScrollView.prototype as any, 'scrollTo').mockImplementation(() => undefined);
  const view = renderPages('a');
  await act(async () => {});
  layout(300);
  rerenderTo(view, 'b');
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 300, animated: false });
  // 바로 옮긴 뒤에는 지나가는 쪽 보호가 남지 않아 사용자가 미는 대로 바뀐다
  scroll(0);
  expect(view.onChange).toHaveBeenCalledWith('a');
  scrollTo.mockRestore();
});

it('탭으로 옮기는 중 손으로 잡아 되돌리면 멈춘 자리로 탭을 맞춘다', () => {
  const view = renderPages('a');
  layout(300);
  rerenderTo(view, 'c');
  fireEvent(screen.getByTestId('pages'), 'scrollBeginDrag');
  scroll(140);
  fireEvent(screen.getByTestId('pages'), 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
  expect(view.onChange).toHaveBeenLastCalledWith('a');
});
