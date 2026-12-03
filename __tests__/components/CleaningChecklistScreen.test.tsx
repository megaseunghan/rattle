import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import CleaningScreen from '../../app/cleaning';
const mockToggle = jest.fn(), mockRefetch = jest.fn(), mockEmployeeRefetch = jest.fn();
let mockState: any, mockSegment = 'open', mockRole = 'employee', mockManage = false;
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() }, useFocusEffect: jest.fn(), useLocalSearchParams: () => ({ segment: mockSegment }) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 'store' }, user: { id: 'user', email: 'qa@example.invalid' }, devPreviewEmployeeId: null,
  permissionsReady: true, canManageStore: mockManage, storeRole: mockRole }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: [{ id: 'employee', user_id: 'user', name: '직원 A' }], refetch: mockEmployeeRefetch }) }));
jest.mock('../../lib/hooks/useCleaningChecklist', () => ({ useCleaningChecklist: () => mockState }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/skeleton', () => ({ Skeleton: () => null, SkeletonGroup: ({ label }: any) => { const { Text } = require('react-native'); return <Text>{label}</Text>; } }));
jest.mock('../../lib/components/ui', () => ({
  AppBar: ({ title, rightSlot }: any) => { const { Text } = require('react-native'); return <><Text>{title}</Text>{rightSlot}</>; },
}));
const open = { id: 'open1', store_id: 'store', title: '냉장고와 제빙기 전원 상태 확인', segment: 'open', weekday: null, sort_order: 0 };
const second = { ...open, id: 'open2', title: '테이블 정리', sort_order: 1 };
const close = { ...open, id: 'close1', title: '마감 소등', segment: 'close' };
const log = { item_id: 'open1', checked_by_name: '김민지', checked_at: '2026-11-07T00:12:00.000Z' };
const progress = () => screen.getByRole('progressbar').props.accessibilityValue;
beforeEach(() => {
  jest.clearAllMocks(); mockSegment = 'open'; mockRole = 'employee'; mockManage = false; mockToggle.mockResolvedValue(undefined);
  mockState = { items: [open, second, close], logs: [], loading: false, error: null, itemsReady: true, checkingId: null, refetch: mockRefetch, toggle: mockToggle };
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

it('진행 n / m 완료는 현재 탭의 저장된 기록만 세고 글자 탭으로 바꾼다', () => {
  mockState.logs = [log]; render(<CleaningScreen />);
  expect(progress()).toMatchObject({ now: 1, max: 2 });
  expect(screen.getByText('오픈 준비')).toBeTruthy();
  fireEvent.press(screen.getByRole('tab', { name: '마감' }));
  expect(screen.getByText('마감 소등')).toBeTruthy(); expect(screen.queryByText(open.title)).toBeNull();
  expect(progress()).toMatchObject({ now: 0, max: 1 });
});

it('체크한 줄은 체크한 사람·시각을 함께 보인다', () => {
  mockState.logs = [log]; render(<CleaningScreen />);
  expect(screen.getByRole('checkbox', { name: /김민지 · \d\d:\d\d 체크/ }).props.accessibilityState.checked).toBe(true);
  expect(screen.getByRole('checkbox', { name: second.title }).props.accessibilityState.checked).toBe(false);
});

it('체크 요청만으로 완료를 꾸미지 않고 저장된 기록이 바뀐 뒤 반영한다', async () => {
  const view = render(<CleaningScreen />);
  await act(async () => { fireEvent.press(screen.getByRole('checkbox', { name: open.title })); });
  expect(mockToggle).toHaveBeenCalledWith(open, '직원 A');
  expect(progress().now).toBe(0);
  mockState.logs = [log]; view.rerender(<CleaningScreen />);
  expect(progress().now).toBe(1);
});

it('체크 실패는 창 대신 회색 안내와 다시 불러오기로 알린다', async () => {
  mockToggle.mockRejectedValueOnce(new Error('offline'));
  render(<CleaningScreen />);
  await act(async () => { fireEvent.press(screen.getByRole('checkbox', { name: open.title })); });
  expect(Alert.alert).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('다시 불러오기'));
  expect(mockRefetch).toHaveBeenCalledTimes(1);
});

it('저장 중에는 다른 체크도 잠그고 해당 줄 busy를 유지한다', () => {
  mockState.checkingId = 'open1'; render(<CleaningScreen />);
  expect(screen.getByTestId('cleaning-row-open1').props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  fireEvent.press(screen.getByRole('checkbox', { name: second.title }));
  expect(mockToggle).not.toHaveBeenCalled();
});

it.each([['owner', true], ['manager', true], ['employee', false]])('%s는 편집을 볼 수 있다', (role, manage) => {
  mockRole = role as string; mockManage = manage as boolean; render(<CleaningScreen />);
  fireEvent.press(screen.getByRole('button', { name: '체크리스트 편집' }));
  expect(require('expo-router').router.push).toHaveBeenCalledWith({ pathname: '/cleaning/edit', params: { segment: 'open' } });
});

it('파트타이머는 체크만: 편집 버튼과 빈 화면의 항목 넣기 버튼이 없다', () => {
  mockRole = 'part_timer'; render(<CleaningScreen />);
  expect(screen.queryByRole('button', { name: '체크리스트 편집' })).toBeNull();
  mockState.items = []; render(<CleaningScreen />);
  expect(screen.getByText('관리자나 직원이 항목을 넣으면 여기서 체크해요.')).toBeTruthy();
  expect(screen.queryByText('항목 넣으러 가기')).toBeNull();
});

it.each([{ loading: true }, { error: '조회 실패', itemsReady: false }, { items: [] }, { itemsReady: false }])('미확정·실패·빈 상태에는 진행을 보이지 않는다: %j', state => {
  mockState = { ...mockState, ...state }; render(<CleaningScreen />);
  expect(screen.queryAllByRole('progressbar')).toHaveLength(0);
});
