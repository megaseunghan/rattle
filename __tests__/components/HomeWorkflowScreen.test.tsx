import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, AppState, StyleSheet, type AppStateStatus } from 'react-native';
import { Colors } from '../../constants/colors';
import { router } from 'expo-router';
import HomeWorkflowScreen from '../../app/settings/home-workflow';
import { HomeWorkflowEditor } from '../../lib/components/HomeWorkflowEditor';
import { DEFAULT_HOME_WORKFLOW } from '../../lib/utils/homeWorkflow';
import { saveHomeWorkflow } from '../../lib/services/homeWorkflow';
let mockRole = 'admin', mockStore = 'store1', mockUser = 'u', mockPreview = 'self';
let mockQuery: any;
let mockListProps: any;
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }: any) => children }));
jest.mock('react-native-draggable-flatlist', () => {
 const React = require('react'), { View } = require('react-native');
 return { __esModule: true, default: (props: any) => {
  mockListProps = props;
  return <View testID={props.testID} onTouchCancel={props.onTouchCancel}>{props.ListHeaderComponent}{props.data.length ? props.data.map((item: any, index: number) => <React.Fragment key={item}>{props.renderItem({ item, getIndex: () => index, drag: jest.fn(), isActive: false })}</React.Fragment>) : props.ListEmptyComponent}{props.ListFooterComponent}</View>;
 } };
});
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: () => jest.fn() }));
jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: mockUser }, store: { id: mockStore }, currentRole: mockRole, devPreviewMode: mockPreview }) }));
jest.mock('../../lib/hooks/useHomeWorkflow', () => ({ useHomeWorkflow: () => mockQuery }));
jest.mock('../../lib/services/homeWorkflow', () => ({ saveHomeWorkflow: jest.fn(), homeWorkflowLoadMessage: () => '설정 조회 실패' }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/ui/SheetModal', () => ({ SheetModal: ({ visible, children }: any) => visible ? children : null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
beforeEach(() => {
 jest.clearAllMocks(); mockRole = 'admin'; mockStore = 'store1'; mockUser = 'u'; mockPreview = 'self';
 mockQuery = { isSuccess: true, isError: false, data: null, refetch: jest.fn() };
 (saveHomeWorkflow as jest.Mock).mockResolvedValue(undefined);
 jest.spyOn(Alert, 'alert').mockImplementation(() => {});
 jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());
const editor = (onClose = jest.fn()) => render(<HomeWorkflowEditor visible initialPhase="open" onClose={onClose} />);
const SAVE = '할 일 목록 저장', CLOSE = '할 일 목록 편집 닫기', UNDO = '되돌리기';
const add = (label: string) => fireEvent.press(screen.getByLabelText(`${label} 넣기`));
const drop = (label: string) => fireEvent.press(screen.getByLabelText(`${label} 빼기`));
const saveButton = () => screen.getByLabelText(SAVE);
it('기존 설정 URL도 같은 편집기를 쓰고, 넣고·빼고·옮긴 이 구간 순서를 저장한다', async () => {
 render(<HomeWorkflowScreen />);
 expect(screen.getByText('홈에 이 순서로 보여요')).toBeTruthy();
 expect(screen.getByText('더 넣을 수 있어요')).toBeTruthy();
 expect(screen.getAllByLabelText(/ 빼기$/)).toHaveLength(3);
 expect(screen.getAllByLabelText(/ 넣기$/)).toHaveLength(7);
 expect(saveButton().props.accessibilityState.disabled).toBe(true);
 add('매출 확인');
 expect(screen.getByLabelText('매출 확인 빼기')).toBeTruthy();
 fireEvent(screen.getByLabelText('재고 확인 순서 이동'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
 drop('오픈 체크리스트');
 expect(saveHomeWorkflow).not.toHaveBeenCalled();
 fireEvent.press(saveButton());
 await waitFor(() => expect(saveHomeWorkflow).toHaveBeenCalledWith('store1', { ...DEFAULT_HOME_WORKFLOW, open: ['stock', 'schedule', 'sales'] }));
 expect((saveHomeWorkflow as jest.Mock).mock.calls[0][1].close).toEqual(DEFAULT_HOME_WORKFLOW.close);
 await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
});
it('구간을 바꿔도 저장 전 선택을 유지하고, 다른 구간에도 있으면 알려 준다', () => {
 editor(); add('매출 확인');
 fireEvent.press(screen.getByLabelText('마감 할 일'));
 expect(screen.getByLabelText('마감 할 일').props.accessibilityState.selected).toBe(true);
 expect(screen.getByLabelText('매출 확인 빼기')).toBeTruthy();
 expect(screen.getAllByText('오픈에도 있어요').length).toBeGreaterThan(0);
 fireEvent.press(screen.getByLabelText('오픈 할 일'));
 expect(screen.getByLabelText('매출 확인 빼기')).toBeTruthy();
 expect(screen.getAllByText('마감에도 있어요').length).toBeGreaterThan(0);
});
it('처음 연 구간을 보여 주고, 첫/마지막 순서 이동은 순서를 바꾸지 않아 저장할 게 없다', () => {
 render(<HomeWorkflowEditor visible initialPhase="business" onClose={jest.fn()} />);
 expect(screen.getByText('할 일 목록 편집')).toBeTruthy();
 expect(screen.getByLabelText('영업 중 할 일').props.accessibilityState.selected).toBe(true);
 fireEvent(screen.getByLabelText('재고 수량 수정 순서 이동'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
 fireEvent(screen.getByLabelText('요일별 체크 순서 이동'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
 expect(saveButton().props.accessibilityState.disabled).toBe(true);
 fireEvent.press(saveButton()); expect(saveHomeWorkflow).not.toHaveBeenCalled();
});
it('바꾼 채 닫으면 확인 후 나가고 저장하지 않는다', () => {
 const close = jest.fn(); editor(close);
 add('매출 확인'); fireEvent.press(screen.getByLabelText(CLOSE));
 expect(close).not.toHaveBeenCalled();
 const [title, , buttons] = (Alert.alert as jest.Mock).mock.calls[0];
 expect(title).toBe('저장하지 않고 나갈까요?');
 expect(buttons.map((b: any) => b.text)).toEqual(['계속 편집하기', '나가기']);
 buttons.find((b: any) => b.text === '나가기').onPress();
 expect(close).toHaveBeenCalledTimes(1); expect(saveHomeWorkflow).not.toHaveBeenCalled();
});
it('바꾼 게 없으면 확인 없이 바로 닫는다', () => {
 const close = jest.fn(); editor(close);
 fireEvent.press(screen.getByLabelText(CLOSE));
 expect(Alert.alert).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledTimes(1);
});
it('저장 실패는 바꾼 목록을 그대로 두고 다시 저장할 수 있다', async () => {
 (saveHomeWorkflow as jest.Mock).mockRejectedValueOnce(new Error('일시 실패'));
 editor(); add('매출 확인'); fireEvent.press(saveButton());
 await waitFor(() => expect(screen.getByText('저장하지 못했어요. 바꾼 목록은 그대로 두었어요.')).toBeTruthy());
 expect(screen.getByLabelText('매출 확인 빼기')).toBeTruthy();
 fireEvent.press(saveButton()); await waitFor(() => expect(saveHomeWorkflow).toHaveBeenCalledTimes(2));
});
it('저장 대기 중 닫기·편집·중복 저장을 막는다', async () => {
 let finish!: () => void; (saveHomeWorkflow as jest.Mock).mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
 const close = jest.fn(); editor(close); add('매출 확인'); fireEvent.press(saveButton());
 fireEvent.press(saveButton()); fireEvent.press(screen.getByLabelText(CLOSE));
 expect(saveHomeWorkflow).toHaveBeenCalledTimes(1); expect(close).not.toHaveBeenCalled();
 expect(screen.getByLabelText('매출 확인 빼기').props.accessibilityState.disabled).toBe(true);
 expect(screen.getByLabelText('비용 기록 넣기').props.accessibilityState.disabled).toBe(true);
 await act(async () => finish()); expect(close).toHaveBeenCalledTimes(1);
});
it('다른 계정/매장으로 바뀌면 초안을 비우고 이전 응답으로 닫지 않는다', async () => {
 let finish!: () => void; (saveHomeWorkflow as jest.Mock).mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
 const close = jest.fn(); const view = editor(close); add('매출 확인'); fireEvent.press(saveButton());
 mockUser = 'other'; mockStore = 'store2'; view.rerender(<HomeWorkflowEditor visible initialPhase="open" onClose={close} />);
 expect(screen.getByLabelText('매출 확인 넣기')).toBeTruthy();
 await act(async () => finish()); expect(close).not.toHaveBeenCalled();
});
it('조회 실패는 기본 구성으로 저장하지 않고 다시 불러오기만 준다', () => {
 mockQuery = { isError: true, isSuccess: false, data: undefined, refetch: jest.fn() }; editor();
 expect(screen.queryAllByLabelText(/ (빼기|넣기)$/)).toHaveLength(0);
 fireEvent.press(saveButton()); expect(saveHomeWorkflow).not.toHaveBeenCalled();
 fireEvent.press(screen.getByLabelText('할 일 목록 다시 불러오기')); expect(mockQuery.refetch).toHaveBeenCalledTimes(1);
});
it.each(['member', 'preview'])('직원 또는 미리보기(%s)는 할 일 목록을 바꿀 수 없다', (role) => {
 if (role === 'preview') mockPreview = 'regular'; else mockRole = role;
 render(<HomeWorkflowScreen />); expect(screen.getByText('할 일 목록은 사장님·점장님만 바꿀 수 있어요.')).toBeTruthy(); expect(screen.queryByLabelText(SAVE)).toBeNull();
});
it('배경 재조회는 편집 중인 선택을 덮어쓰지 않는다', () => {
 const close = jest.fn(); const view = editor(close);
 add('매출 확인');
 mockQuery = { ...mockQuery, data: { open: [], business: [], close: [] } };
 view.rerender(<HomeWorkflowEditor visible initialPhase="open" onClose={close} />);
 expect(screen.getByLabelText('매출 확인 빼기')).toBeTruthy();
 expect(screen.getByLabelText('오픈 체크리스트 빼기')).toBeTruthy();
});
it('언마운트 이후 늦은 저장 완료는 이전 화면 닫기를 실행하지 않는다', async () => {
 let finish!: () => void; (saveHomeWorkflow as jest.Mock).mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
 const close = jest.fn(); const view = editor(close); add('매출 확인'); fireEvent.press(saveButton());
 view.unmount(); await act(async () => finish()); expect(close).not.toHaveBeenCalled();
});
it('뺀 항목은 아래 목록으로 가고, 되돌리기는 원래 구간·자리로 되돌린다', () => {
 editor();
 drop('재고 확인');
 expect(screen.queryByLabelText('재고 확인 순서 이동')).toBeNull();
 expect(screen.getByLabelText('재고 확인 넣기')).toBeTruthy();
 expect(screen.getByText('‘재고 확인’을 뺐어요')).toBeTruthy();
 expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('재고 확인을 뺐어요. 되돌릴 수 있어요.');
 fireEvent.press(screen.getByLabelText('영업 중 할 일'));
 fireEvent.press(screen.getByLabelText(UNDO));
 expect(screen.queryByText('‘재고 확인’을 뺐어요')).toBeNull();
 expect(saveButton().props.accessibilityState.disabled).toBe(true);
 fireEvent.press(screen.getByLabelText('오픈 할 일'));
 expect(screen.getAllByLabelText(/ 순서 이동$/).map(node => node.props.accessibilityLabel)).toEqual(['오픈 체크리스트 순서 이동', '재고 확인 순서 이동', '내 스케줄 순서 이동']);
});
it('받침 없는 이름도 조사를 맞춰 알린다', () => {
 mockQuery.data = { open: ['weekday_check'], business: [], close: [] };
 editor(); drop('요일별 체크');
 expect(screen.getByText('‘요일별 체크’를 뺐어요')).toBeTruthy();
});
it('다시 넣은 뒤 되돌려도 같은 항목을 두 번 넣지 않는다', async () => {
 editor();
 drop('재고 확인'); add('재고 확인');
 fireEvent.press(screen.getByLabelText(UNDO));
 fireEvent.press(saveButton());
 await waitFor(() => expect(saveHomeWorkflow).toHaveBeenCalledWith('store1', { ...DEFAULT_HOME_WORKFLOW, open: ['open_check', 'schedule', 'stock'] }));
});
it('새로 빼면 앞의 되돌리기를 대신하고, 저장하면 되돌리기를 정리한다', async () => {
 (saveHomeWorkflow as jest.Mock).mockRejectedValueOnce(new Error('fail'));
 editor();
 drop('재고 확인'); drop('내 스케줄');
 expect(screen.getByLabelText(UNDO).props.accessibilityHint).toContain('내 스케줄');
 fireEvent.press(screen.getByLabelText(UNDO));
 drop('내 스케줄');
 fireEvent.press(saveButton());
 await waitFor(() => expect(screen.getByText('저장하지 못했어요. 바꾼 목록은 그대로 두었어요.')).toBeTruthy());
 expect(screen.queryByLabelText(UNDO)).toBeNull();
 expect(saveHomeWorkflow).toHaveBeenCalledWith('store1', { ...DEFAULT_HOME_WORKFLOW, open: ['open_check'] });
});
it('되돌리기 알림은 잠시 뒤 사라진다', () => {
 jest.useFakeTimers();
 try {
  editor(); drop('재고 확인');
  expect(screen.getByLabelText(UNDO)).toBeTruthy();
  act(() => { jest.advanceTimersByTime(3300); });
  expect(screen.queryByLabelText(UNDO)).toBeNull();
  expect(screen.getByLabelText('재고 확인 넣기')).toBeTruthy();
 } finally { jest.useRealTimers(); }
});
it('넣은 줄은 잠깐 연파랑으로 반짝인다', () => {
 jest.useFakeTimers();
 try {
  editor(); add('매출 확인');
  const row = () => screen.getByTestId('할 일 줄 sales');
  const tinted = () => StyleSheet.flatten(row().props.style)?.backgroundColor === Colors.bg;
  expect(tinted()).toBe(true);
  act(() => { jest.advanceTimersByTime(1000); });
  expect(tinted()).toBe(false);
 } finally { jest.useRealTimers(); }
});
it('끌기 중 구간·넣고 빼기·닫기·저장을 잠그고 완료 순서만 반영한다', async () => {
 const close = jest.fn(), state = jest.fn();
 render(<HomeWorkflowEditor visible initialPhase="open" onClose={close} onStateChange={state} />);
 add('매출 확인'); drop('매출 확인');
 fireEvent(screen.getByLabelText('재고 확인 순서 이동'), 'pressIn');
 expect(state).toHaveBeenLastCalledWith({ dirty: false, busy: true });
 for (const label of ['마감 할 일', CLOSE, UNDO, SAVE, '내 스케줄 빼기', '비용 기록 넣기']) expect(screen.getByLabelText(label).props.accessibilityState.disabled).toBe(true);
 fireEvent.press(saveButton());
 fireEvent.press(screen.getByLabelText(CLOSE));
 expect(saveHomeWorkflow).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
 act(() => mockListProps.onDragEnd({ data: ['stock', 'open_check', 'schedule'], from: 1, to: 0 }));
 expect(saveButton().props.accessibilityState.disabled).toBe(false);
 fireEvent.press(saveButton());
 await waitFor(() => expect(saveHomeWorkflow).toHaveBeenCalledWith('store1', { ...DEFAULT_HOME_WORKFLOW, open: ['stock', 'open_check', 'schedule'] }));
});
it.each([
 ['누락', ['stock', 'open_check']],
 ['중복', ['stock', 'stock', 'open_check']],
 ['새 항목', ['stock', 'open_check', 'sales']],
])('끌기 완료의 %s 결과는 순서를 잃거나 더하지 않는다', (_name, order) => {
 editor(); fireEvent(screen.getByLabelText('재고 확인 순서 이동'), 'pressIn');
 act(() => mockListProps.onDragEnd({ data: order, from: 1, to: 0 }));
 expect(saveButton().props.accessibilityState.disabled).toBe(true);
 expect(screen.getAllByLabelText(/ 순서 이동$/)).toHaveLength(3);
});
it('네이티브가 RN 터치를 가져가도 일반 touchCancel로 끌기를 초기화하지 않는다', async () => {
 editor(); fireEvent(screen.getByLabelText('재고 확인 순서 이동'), 'pressIn');
 expect(mockListProps.onTouchCancel).toBeUndefined();
 expect(saveButton().props.accessibilityState.disabled).toBe(true);
 act(() => mockListProps.onDragEnd({ data: ['stock', 'open_check', 'schedule'], from: 1, to: 0 }));
 fireEvent.press(saveButton());
 await waitFor(() => expect(saveHomeWorkflow).toHaveBeenCalledWith('store1', { ...DEFAULT_HOME_WORKFLOW, open: ['stock', 'open_check', 'schedule'] }));
});
it('앱이 비활성화되어 끌기가 취소되면 늦은 완료는 무시한다', () => {
 let notify!: (state: AppStateStatus) => void;
 jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => { notify = handler; return { remove: jest.fn() }; });
 editor(); fireEvent(screen.getByLabelText('재고 확인 순서 이동'), 'pressIn');
 const oldEnd = mockListProps.onDragEnd;
 act(() => notify('inactive'));
 act(() => oldEnd({ data: ['stock', 'open_check', 'schedule'], from: 1, to: 0 }));
 expect(saveButton().props.accessibilityState.disabled).toBe(true);
 expect(screen.getAllByLabelText(/ 순서 이동$/)[0].props.accessibilityLabel).toBe('오픈 체크리스트 순서 이동');
});
it('계정 전환 뒤 이전 끌기 완료는 새 초안과 잠금을 건드리지 않는다', async () => {
 const close = jest.fn(), view = editor(close);
 fireEvent(screen.getByLabelText('재고 확인 순서 이동'), 'pressIn');
 const oldEnd = mockListProps.onDragEnd;
 mockUser = 'other'; mockStore = 'store2'; view.rerender(<HomeWorkflowEditor visible initialPhase="open" onClose={close} />);
 fireEvent(screen.getByLabelText('재고 확인 순서 이동'), 'pressIn');
 act(() => oldEnd({ data: ['stock', 'open_check', 'schedule'], from: 1, to: 0 }));
 expect(saveButton().props.accessibilityState.disabled).toBe(true);
 act(() => mockListProps.onDragEnd({ data: ['schedule', 'stock', 'open_check'], from: 2, to: 0 }));
 fireEvent.press(saveButton());
 await waitFor(() => expect(saveHomeWorkflow).toHaveBeenCalledWith('store2', { ...DEFAULT_HOME_WORKFLOW, open: ['schedule', 'stock', 'open_check'] }));
});
it('시트를 다시 열면 되돌리기와 이전 끌기 완료는 초기화된다', () => {
 const close = jest.fn(), view = editor(close);
 add('매출 확인'); drop('매출 확인');
 fireEvent(screen.getByLabelText('재고 확인 순서 이동'), 'pressIn');
 const oldEnd = mockListProps.onDragEnd;
 view.rerender(<HomeWorkflowEditor visible={false} initialPhase="open" onClose={close} />);
 view.rerender(<HomeWorkflowEditor visible initialPhase="open" onClose={close} />);
 expect(screen.queryByLabelText(UNDO)).toBeNull();
 act(() => oldEnd({ data: ['stock', 'open_check', 'schedule'], from: 1, to: 0 }));
 expect(saveButton().props.accessibilityState.disabled).toBe(true);
});
it('세 구간에 모두 있는 항목은 이 구간에서 빼도 다른 구간 배치를 유지한다', () => {
 mockQuery.data = { open: ['stock'], business: ['stock'], close: ['stock'] };
 editor();
 expect(screen.getByText('영업 중·마감에도 있어요')).toBeTruthy();
 drop('재고 확인');
 expect(screen.getByLabelText('재고 확인 넣기')).toBeTruthy();
 expect(screen.getByText('영업 중·마감에도 있어요')).toBeTruthy();
 fireEvent.press(screen.getByLabelText(UNDO));
 expect(screen.getByLabelText('재고 확인 빼기')).toBeTruthy();
});
it('편집기 색은 공통 색 토큰만 쓴다(직접 넣은 색 없음)', () => {
 const source: string = require('fs').readFileSync(require('path').join(__dirname, '../../lib/components/HomeWorkflowEditor.tsx'), 'utf8');
 expect(source).not.toMatch(/#[0-9A-Fa-f]{3,8}\b/);
});
it('DB가 키 순서를 바꿔 돌려줘도 바꾼 게 없으면 저장 단추를 끄고 확인 없이 닫는다', () => {
 mockQuery.data = { close: [...DEFAULT_HOME_WORKFLOW.close], open: [...DEFAULT_HOME_WORKFLOW.open], business: [...DEFAULT_HOME_WORKFLOW.business] };
 const close = jest.fn(); editor(close);
 expect(saveButton().props.accessibilityState.disabled).toBe(true);
 fireEvent.press(screen.getByLabelText(CLOSE));
 expect(Alert.alert).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledTimes(1);
});
