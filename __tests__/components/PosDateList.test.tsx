import { fireEvent, render } from '@testing-library/react-native';
import PosDateScreen from '../../app/pos/[date]';
const mockItems = [
  { itemId: '국밥', itemName: '국밥', categoryName: '식사', quantity: 1, totalAmount: 100 },
  { itemId: '', itemName: '국밥', categoryName: '음료', quantity: 1, totalAmount: 10 },
];
const mockCategories = ['전체', '식사', '음료'];
let mockParams: Record<string, string> = {};
const mockFetchItems = jest.fn();
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]), router: { back: jest.fn() },
  Redirect: ({ href }: { href: string }) => { const { Text } = require('react-native'); return <Text>{`이동:${href}`}</Text>; } }));
jest.mock('../../lib/hooks/usePosAnalytics', () => ({ usePosAnalytics: () => {
  const [activeCategory, setActiveCategory] = require('react').useState('전체');
  return { allItems: mockItems, items: activeCategory === '전체' ? mockItems : mockItems.filter(item => item.categoryName === activeCategory),
    categories: mockCategories, activeCategory, setActiveCategory, loadingItems: false, error: null, fetchItems: mockFetchItems };
} }));
beforeEach(() => { mockFetchItems.mockClear(); mockParams = { date: '2026-10-01', from: '2026-09-30T14:00:00Z', to: '2026-10-01T14:00:00Z' }; });
it('분류 data 참조가 같아도 선택 변경을 반영하고 동명 상품을 구분한다', () => {
  const view = render(<PosDateScreen />);
  expect(view.getAllByText('국밥')).toHaveLength(2);
  fireEvent.press(view.getAllByText('음료')[0]);
  expect(view.getAllByText('국밥')).toHaveLength(1);
  expect(view.getByText('10원')).toBeTruthy();
  fireEvent.press(view.getByText('전체'));
  expect(view.getAllByText('국밥')).toHaveLength(2);
});
it('예전 /pos/new처럼 날짜가 아닌 주소나 조회 범위가 없는 주소는 매출 화면으로 돌려보낸다', () => {
  mockParams = { date: 'new' };
  expect(render(<PosDateScreen />).getByText('이동:/pos')).toBeTruthy();
  mockParams = { date: '2026-10-01' };
  expect(render(<PosDateScreen />).getByText('이동:/pos')).toBeTruthy();
});
it('S24 B안: 금액 큰 순으로 보이고 줄마다 그날 매출 중 몫(%)을 붙인다', () => {
  const view = render(<PosDateScreen />);
  expect(view.getByText('10월 1일(목) 품목별 매출')).toBeTruthy();
  expect(view.getByLabelText('이날 매출 110원, 팔린 개수 2개')).toBeTruthy();
  expect(view.getByLabelText('국밥, 식사 · 1개, 100원, 이날 매출의 91%')).toBeTruthy();
  expect(view.getByLabelText('국밥, 음료 · 1개, 10원, 이날 매출의 9%')).toBeTruthy();
  expect(view.getByLabelText('전체 2개')).toBeTruthy();
});

it("주소 해석에서 '+' 시간대가 공백으로 바뀌어 와도 같은 영업일 범위로 조회한다(2026-12-04 S24 '+' 오류)", () => {
  mockParams = { date: '2026-11-01', from: '2026-10-31T15:00:00 00:00', to: '2026-11-01T15:00:00 00:00' };
  render(<PosDateScreen />);
  expect(mockFetchItems).toHaveBeenCalledWith('2026-10-31T15:00:00.000Z', '2026-11-01T15:00:00.000Z');
});
it('읽을 수 없거나 끝이 시작보다 앞선 범위는 매출 화면으로 돌려보낸다', () => {
  mockParams = { date: '2026-11-01', from: 'hello', to: '2026-11-01T15:00:00Z' };
  expect(render(<PosDateScreen />).getByText('이동:/pos')).toBeTruthy();
  mockParams = { date: '2026-11-01', from: '2026-11-01T15:00:00Z', to: '2026-10-31T15:00:00Z' };
  expect(render(<PosDateScreen />).getByText('이동:/pos')).toBeTruthy();
  expect(mockFetchItems).not.toHaveBeenCalled();
});
