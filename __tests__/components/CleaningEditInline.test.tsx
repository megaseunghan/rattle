import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import CleaningEditScreen from '../../app/cleaning/edit';
const mockAdd = jest.fn(), mockEdit = jest.fn(), mockRemove = jest.fn(), mockReorder = jest.fn(), mockRefetch = jest.fn();
let mockAppStateChange: (state: string) => void;
let mockStore = 's', mockScope = 'user', mockRole = 'employee', mockManage = false, mockReady = true;
let mockDragBegin: () => void, mockDragEnd: (args: any) => void;
const items = [
  { id: 'one', store_id: 's', segment: 'open', title: '홀 정돈', weekday: null, sort_order: 0 },
  { id: 'two', store_id: 's', segment: 'open', title: '기기 확인', weekday: null, sort_order: 1 },
  { id: 'wed', store_id: 's', segment: 'weekday', title: '후드 필터 세척', weekday: 3, sort_order: 0 },
];
jest.mock('expo-router', () => ({ router: { back: jest.fn() }, useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../../lib/query', () => ({ useQueryScope: () => mockScope }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: mockStore }, user: { id: 'u' }, permissionsReady: mockReady, canManageStore: mockManage, storeRole: mockRole }) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/ui', () => ({ AppBar: ({ title }: any) => { const { Text } = require('react-native'); return <Text>{title}</Text>; } }));
jest.mock('../../lib/components/ui/TitledSheet', () => ({ TitledSheet: ({ visible, title, children }: any) => {
  const { Text, View } = require('react-native'); return visible ? <View testID="sheet"><Text>{title}</Text>{children}</View> : null;
} }));
jest.mock('../../lib/hooks/useCleaningChecklist', () => ({ useCleaningChecklist: () => ({ items, itemsReady: true, error: null, refetch: mockRefetch, addItem: mockAdd, editItem: mockEdit, removeItem: mockRemove, reorder: mockReorder }) }));
jest.mock('react-native-draggable-flatlist', () => {
  const React = require('react'), { View } = require('react-native');
  return { __esModule: true, ScaleDecorator: ({ children }: any) => children,
    default: React.forwardRef(({ data, renderItem, ListHeaderComponent, ListFooterComponent, ListEmptyComponent, onDragBegin, onDragEnd }: any, ref: any) => {
      mockDragBegin = onDragBegin; mockDragEnd = onDragEnd;
      React.useImperativeHandle(ref, () => ({ scrollToIndex: jest.fn(), scrollToOffset: jest.fn() }));
      return <View>{ListHeaderComponent}<View testID="rows">{data.map((item: any, index: number) => <React.Fragment key={item.id}>{renderItem({ item, drag: jest.fn(), isActive: false, getIndex: () => index })}</React.Fragment>)}</View>{data.length ? ListFooterComponent : ListEmptyComponent}</View>;
    }) };
});
beforeEach(() => {
  jest.clearAllMocks(); mockStore = 's'; mockScope = 'user'; mockRole = 'employee'; mockManage = false; mockReady = true;
  mockAdd.mockImplementation(async (segment, title, weekday) => ({ id: `added-${title}`, store_id: mockStore, segment, title, weekday, sort_order: 2 }));
  mockEdit.mockResolvedValue(undefined); mockRemove.mockResolvedValue(undefined); mockReorder.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler: any) => { mockAppStateChange = handler; return { remove: jest.fn() } as any; });
});
afterEach(() => jest.restoreAllMocks());
const typeAndSubmit = async (text: string) => {
  fireEvent.changeText(screen.getByLabelText('새 항목'), text);
  await act(async () => { fireEvent(screen.getByLabelText('새 항목'), 'submitEditing'); });
};

it('파트타이머는 편집을 열 수 없고 안내만 본다', () => {
  mockRole = 'part_timer'; render(<CleaningEditScreen />);
  expect(screen.getByText('파트타이머는 체크만 할 수 있어요. 항목은 사장님·점장님·직원이 고쳐요.')).toBeTruthy();
  expect(screen.queryByLabelText('새 항목')).toBeNull();
});
it('역할을 아직 모르면 편집 칸을 열지 않는다', () => {
  mockReady = false; render(<CleaningEditScreen />);
  expect(screen.queryByLabelText('새 항목')).toBeNull();
  expect(screen.queryByText(/파트타이머는/)).toBeNull();
});
it('맨 아래 입력줄: 엔터로 추가하고 칸을 비운 채 계속 적을 수 있다', async () => {
  render(<CleaningEditScreen />);
  expect(screen.queryByText('＋ 항목 추가')).toBeNull();
  await typeAndSubmit('행주 삶기');
  expect(mockAdd).toHaveBeenCalledWith('open', '행주 삶기', null);
  expect(screen.getByLabelText('새 항목').props.value).toBe('');
  expect(screen.getByLabelText('새 항목').props.submitBehavior).toBe('submit');
  await typeAndSubmit('컵 정리');
  expect(mockAdd).toHaveBeenCalledTimes(2);
  expect(screen.getByText('행주 삶기')).toBeTruthy(); expect(screen.getByText('컵 정리')).toBeTruthy();
  expect(Alert.alert).not.toHaveBeenCalled();
});
it('빈 칸은 추가하지 않는다', async () => {
  render(<CleaningEditScreen />);
  await typeAndSubmit('   ');
  expect(mockAdd).not.toHaveBeenCalled();
  expect(screen.getByLabelText('항목 추가').props.accessibilityState.disabled).toBe(true);
});
it('적던 글과 요일은 탭마다 따로 남는다', () => {
  render(<CleaningEditScreen />);
  fireEvent.changeText(screen.getByLabelText('새 항목'), '오픈 초안');
  fireEvent.press(screen.getByLabelText('요일별')); fireEvent.changeText(screen.getByLabelText('새 항목'), '요일 초안'); fireEvent.press(screen.getByLabelText('수요일'));
  fireEvent.press(screen.getByLabelText('오픈')); expect(screen.getByLabelText('새 항목').props.value).toBe('오픈 초안');
  expect(screen.queryByLabelText('수요일')).toBeNull();
  fireEvent.press(screen.getByLabelText('요일별')); expect(screen.getByLabelText('새 항목').props.value).toBe('요일 초안');
  expect(screen.getByLabelText('수요일').props.accessibilityState.checked).toBe(true);
});
it('요일별 추가는 입력줄 위에서 고른 요일을 보낸다', async () => {
  render(<CleaningEditScreen />);
  fireEvent.press(screen.getByLabelText('요일별')); fireEvent.press(screen.getByLabelText('금요일'));
  fireEvent.changeText(screen.getByLabelText('새 항목'), '주간 청소');
  await act(async () => fireEvent.press(screen.getByLabelText('항목 추가')));
  expect(mockAdd).toHaveBeenCalledWith('weekday', '주간 청소', 5);
});
it('추가 중 연속 저장·탭 전환을 막고 실패하면 적은 글을 남긴다', async () => {
  let reject!: (e: Error) => void; mockAdd.mockImplementationOnce(() => new Promise((_resolve, no) => { reject = no; }));
  render(<CleaningEditScreen />);
  fireEvent.changeText(screen.getByLabelText('새 항목'), '유지할 입력');
  fireEvent.press(screen.getByLabelText('항목 추가')); fireEvent.press(screen.getByLabelText('항목 추가')); fireEvent.press(screen.getByLabelText('마감'));
  expect(mockAdd).toHaveBeenCalledTimes(1); expect(screen.getByLabelText('오픈').props.accessibilityState.selected).toBe(true);
  await act(async () => reject(new Error('저장 실패')));
  expect(screen.getByLabelText('새 항목').props.value).toBe('유지할 입력');
  expect(screen.getByText('항목을 추가하지 못했어요. 적은 내용은 그대로 두었어요.')).toBeTruthy();
});
it('항목을 누르면 시트에서 이름을 고치고 저장한다', async () => {
  render(<CleaningEditScreen />);
  fireEvent.press(screen.getByLabelText('홀 정돈 고치기'));
  expect(screen.getByText('항목 고치기')).toBeTruthy();
  expect(screen.getByLabelText('항목 저장하기').props.accessibilityState.disabled).toBe(true);
  fireEvent.changeText(screen.getByLabelText('항목 이름'), '홀 정리');
  await act(async () => fireEvent.press(screen.getByLabelText('항목 저장하기')));
  expect(mockEdit).toHaveBeenCalledWith('one', '홀 정리', undefined);
  expect(screen.queryByTestId('sheet')).toBeNull(); expect(screen.getByText('홀 정리')).toBeTruthy();
});
it('요일별 항목은 시트에서 요일도 고친다', async () => {
  render(<CleaningEditScreen />);
  fireEvent.press(screen.getByLabelText('요일별'));
  fireEvent.press(screen.getByLabelText('후드 필터 세척 고치기'));
  fireEvent.press(screen.getAllByLabelText('금요일').at(-1)!);
  await act(async () => fireEvent.press(screen.getByLabelText('항목 저장하기')));
  expect(mockEdit).toHaveBeenCalledWith('wed', '후드 필터 세척', 5);
});
it('저장 실패는 시트 안에 알리고 적은 이름을 남긴다', async () => {
  mockEdit.mockRejectedValueOnce(new Error('수정 실패'));
  render(<CleaningEditScreen />);
  fireEvent.press(screen.getByLabelText('홀 정돈 고치기'));
  fireEvent.changeText(screen.getByLabelText('항목 이름'), '수정 초안');
  await act(async () => fireEvent.press(screen.getByLabelText('항목 저장하기')));
  expect(screen.getByLabelText('항목 이름').props.value).toBe('수정 초안');
  expect(screen.getByText('저장하지 못했어요. 적은 내용은 그대로 두었어요.')).toBeTruthy();
});
it('지우기는 시트 안에서 한 번 더 확인한 뒤 지운다(창 없음)', async () => {
  render(<CleaningEditScreen />);
  fireEvent.press(screen.getByLabelText('홀 정돈 고치기'));
  fireEvent.press(screen.getByText('이 항목 지우기'));
  expect(mockRemove).not.toHaveBeenCalled();
  expect(screen.getByText('지우면 이 항목의 체크 기록도 모두 지워져요.')).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByLabelText('이 항목 지우기 확인')));
  expect(mockRemove).toHaveBeenCalledWith('one');
  expect(screen.queryByText('홀 정돈')).toBeNull(); expect(Alert.alert).not.toHaveBeenCalled();
});
it('순서 저장 실패에는 이전 순서로 돌린다', async () => {
  mockReorder.mockRejectedValueOnce(new Error('순서 저장 실패'));
  render(<CleaningEditScreen />);
  await act(async () => fireEvent(screen.getByLabelText('홀 정돈 순서 바꾸기'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } }));
  expect(mockReorder).toHaveBeenCalledWith([items[1], items[0]]);
  const labels = screen.getByTestId('rows').findAllByType(require('react-native').Text).map((x: any) => x.props.children).filter((x: unknown) => typeof x === 'string');
  expect(labels.indexOf('홀 정돈')).toBeLessThan(labels.indexOf('기기 확인'));
  expect(screen.getByText('순서를 저장하지 못했어요. 이전 순서로 돌렸어요.')).toBeTruthy();
});
it('끌기 중에는 탭을 잠그고 손잡이는 그대로 두며 끝나면 새 순서를 저장한다', async () => {
  render(<CleaningEditScreen />);
  act(() => mockDragBegin());
  expect(screen.getByLabelText('마감').props.accessibilityState.disabled).toBe(true);
  expect(screen.getByLabelText('홀 정돈 순서 바꾸기').props.accessibilityState.disabled).toBe(false);
  await act(async () => mockDragEnd({ data: [items[1], items[0]] }));
  expect(mockReorder).toHaveBeenCalledWith([items[1], items[0]]);
});
it('순서가 그대로면 저장하지 않는다', async () => {
  render(<CleaningEditScreen />);
  act(() => mockDragBegin());
  await act(async () => mockDragEnd({ data: [items[0], items[1]] }));
  expect(mockReorder).not.toHaveBeenCalled();
});
it('매장 전환 후 이전 추가 응답은 새 매장의 입력을 지우지 않는다', async () => {
  let resolve!: (x: any) => void; mockAdd.mockImplementationOnce(() => new Promise(yes => { resolve = yes; }));
  const v = render(<CleaningEditScreen />);
  fireEvent.changeText(screen.getByLabelText('새 항목'), '이전 초안'); fireEvent.press(screen.getByLabelText('항목 추가'));
  mockStore = 'other'; v.rerender(<CleaningEditScreen />);
  fireEvent.changeText(screen.getByLabelText('새 항목'), '현재 초안');
  await act(async () => resolve({ ...items[0], id: 'old-added', title: '이전 초안' }));
  expect(screen.getByLabelText('새 항목').props.value).toBe('현재 초안'); expect(screen.queryByText('이전 초안')).toBeNull();
});
it('백그라운드로 끊긴 끌기와 늦은 종료 콜백은 저장하지 않는다', () => {
  render(<CleaningEditScreen />); act(() => mockDragBegin()); const end = mockDragEnd;
  act(() => mockAppStateChange('background')); act(() => end({ data: [items[1], items[0]] }));
  expect(mockReorder).not.toHaveBeenCalled(); expect(screen.getByLabelText('마감').props.accessibilityState.disabled).toBe(false);
});
it('언마운트 뒤 도착한 끌기 종료는 저장하지 않는다', () => {
  const v = render(<CleaningEditScreen />); act(() => mockDragBegin()); const end = mockDragEnd; v.unmount();
  act(() => end({ data: [items[1], items[0]] })); expect(mockReorder).not.toHaveBeenCalled();
});
it('끊긴 이전 끌기 종료는 새 끌기가 시작된 뒤에도 무시한다', async () => {
  render(<CleaningEditScreen />); act(() => mockDragBegin()); const oldEnd = mockDragEnd;
  act(() => mockAppStateChange('background')); act(() => mockAppStateChange('active')); act(() => mockDragBegin());
  act(() => oldEnd({ data: [items[1], items[0]] })); expect(mockReorder).not.toHaveBeenCalled();
  await act(async () => mockDragEnd({ data: [items[1], items[0]] })); expect(mockReorder).toHaveBeenCalledTimes(1);
});
it('추가하는 동안에도 입력칸을 잠그지 않고, 그 사이 적은 글은 지우지 않는다', async () => {
  let resolve!: (x: any) => void; mockAdd.mockImplementationOnce(() => new Promise(yes => { resolve = yes; }));
  render(<CleaningEditScreen />);
  fireEvent.changeText(screen.getByLabelText('새 항목'), '첫 항목');
  fireEvent(screen.getByLabelText('새 항목'), 'submitEditing');
  expect(screen.getByLabelText('새 항목').props.editable).toBe(true);
  fireEvent.changeText(screen.getByLabelText('새 항목'), '두 번째 적는 중');
  await act(async () => resolve({ ...items[0], id: 'first', title: '첫 항목', sort_order: 2 }));
  expect(screen.getByLabelText('새 항목').props.value).toBe('두 번째 적는 중');
  expect(screen.getByText('첫 항목')).toBeTruthy();
});
it('역할이 파트타이머가 아닌 편집 불가 멤버에게는 파트타이머 문구를 쓰지 않는다', () => {
  mockRole = 'none'; render(<CleaningEditScreen />);
  expect(screen.getByText('항목을 고칠 권한이 없어요. 사장님·점장님에게 물어봐 주세요.')).toBeTruthy();
});
it('저장이 서버에서 거절되면 최신 목록으로 다시 맞춘다(이미 지운 항목이 줄로 남지 않음)', async () => {
  mockRemove.mockRejectedValueOnce(new Error('이 항목을 지울 수 없어요. 목록을 다시 불러왔어요.'));
  render(<CleaningEditScreen />);
  fireEvent.press(screen.getByLabelText('홀 정돈 고치기'));
  fireEvent.press(screen.getByText('이 항목 지우기'));
  await act(async () => fireEvent.press(screen.getByLabelText('이 항목 지우기 확인')));
  expect(screen.getAllByText('홀 정돈').length).toBeGreaterThan(0);
  expect(screen.getByText('기기 확인')).toBeTruthy();
});
