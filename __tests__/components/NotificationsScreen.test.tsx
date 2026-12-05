import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import NotificationsScreen from '../../app/notifications';
jest.mock('react-native-gesture-handler', () => ({ Gesture: { Native: () => ({}) }, GestureDetector: ({ children }: any) => children }));
const mockDismiss = jest.fn(), mockRead = jest.fn(), mockAll = jest.fn(), mockMore = jest.fn();
let mockStore = 's', mockState: any, mockRole = 'owner';
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u' }, store: { id: mockStore }, currentRole: 'admin', storeRole: mockRole, devPreviewMode: 'self' }) }));
jest.mock('../../lib/hooks/useNotifications', () => ({ useNotificationList: () => mockState }));
let mockChecks: any;
jest.mock('../../lib/components/notifications/useCheckItems', () => ({ useCheckItems: () => mockChecks }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn(), navigate: jest.fn() } }));
jest.mock('../../lib/components/skeleton', () => ({ Skeleton: () => null, SkeletonGroup: ({ label }: any) => { const { Text } = require('react-native'); return <Text>{label}</Text>; } }));
jest.mock('../../lib/components/NotificationSwipeRow', () => ({ NotificationSwipeRow: ({ item, onPress, onDeleteRequest }: any) => {
 const { Pressable, Text } = require('react-native'); return <><Pressable accessibilityLabel={item.message} onPress={onPress}><Text>{item.message}</Text></Pressable><Pressable accessibilityLabel={`${item.id} 삭제 확인`} onPress={onDeleteRequest}><Text>삭제 확인</Text></Pressable></>;
} }));
jest.mock('../../lib/components/ui', () => ({ AppBar: ({ title, rightSlot }: any) => { const { Text } = require('react-native'); return <><Text>{title}</Text>{rightSlot}</>; }, EmptyState: ({ title }: any) => { const { Text } = require('react-native'); return <Text>{title}</Text>; } }));
const items = [{ id: 'n1', category: 'stock', message: '재고 확인', is_read: false, created_at: new Date().toISOString() }, { id: 'n2', category: 'members', message: '참여 신청', is_read: true, created_at: new Date(Date.now() - 86400000).toISOString() }];
beforeEach(() => { mockChecks = { items: [], loading: false, error: null, refetch: jest.fn() }; });
beforeEach(() => { jest.clearAllMocks(); mockStore='s'; mockRole='owner'; mockState={ notifications: items, loading: false, error: null, unreadCount: 1, refetch: jest.fn(), markRead: mockRead, markAllRead: mockAll, dismiss: mockDismiss, deletingId: null, hasMore: false, loadingMore: false, moreError: null, loadMore: mockMore }; jest.spyOn(Alert,'alert').mockImplementation(() => {}); });
afterEach(() => jest.restoreAllMocks());
it('날짜별 미니멀 목록은 분류칩 없이 표시하고 기존 읽음을 유지한다', () => {
 render(<NotificationsScreen />);expect(screen.getByText('오늘')).toBeTruthy();expect(screen.getByText('어제')).toBeTruthy();expect(screen.queryByText('전체')).toBeNull();
 fireEvent.press(screen.getByLabelText('재고 확인'));expect(mockRead).toHaveBeenCalledWith('n1');
});
it('삭제는 확인창 없이 내 목록 삭제를 요청하며 읽음 처리를 하지 않는다', async () => {
 render(<NotificationsScreen />);
 await act(async () => { fireEvent.press(screen.getByLabelText('n1 삭제 확인')); });
 expect(mockDismiss).toHaveBeenCalledWith('n1');
 expect(Alert.alert).not.toHaveBeenCalled();
 expect(mockRead).not.toHaveBeenCalled();
});
it('삭제 요청 중에는 추가 삭제를 실행하지 않는다', () => {
 mockState.deletingId='n1';render(<NotificationsScreen />);
 fireEvent.press(screen.getByLabelText('n2 삭제 확인'));
 expect(mockDismiss).not.toHaveBeenCalled();
});
it('응답 대기 중 연속 삭제를 차단한다', async () => {
 let finish!: () => void;
 mockDismiss.mockImplementationOnce(() => new Promise<void>(resolve => { finish=resolve; }));
 render(<NotificationsScreen />);
 fireEvent.press(screen.getByLabelText('n1 삭제 확인'));
 fireEvent.press(screen.getByLabelText('n2 삭제 확인'));
 expect(mockDismiss).toHaveBeenCalledTimes(1);
 await act(async () => { finish(); });
});

it('관리자 미처리 알림은 인건비 화면으로 이동한다', () => {
 mockState.notifications=[{ ...items[0], type: 'attendance_labor_failed', message: '인건비 확인' }];
 render(<NotificationsScreen />); fireEvent.press(screen.getByLabelText('인건비 확인'));
 expect(require('expo-router').router.push).toHaveBeenCalledWith({ pathname: '/payroll', params: {} });
});
it('직원 퇴근 누락 알림은 해당 원본 정정으로 이동한다', () => {
 mockRole='employee'; mockState.notifications=[{ ...items[0], type: 'attendance_missing_checkout', attendance_punch_id: 'old-in', message: '퇴근 기록 확인' }];
 render(<NotificationsScreen />); fireEvent.press(screen.getByLabelText('퇴근 기록 확인'));
 expect(require('expo-router').router.push).toHaveBeenCalledWith({ pathname: '/attendance/correction', params: { punchId: 'old-in' } });
});

it.each([
 ['cover_requested', true], ['cover_accepted', true], ['pay_change_requested', true], ['cover_filled', false], ['pay_change_declined', false],
])('근무 알림 %s: 직원 본인 알림은 내 근무 탭으로, 사장·점장 알림은 이 화면에서 읽음만(이동 %s)', (type, toWork) => {
 mockState.notifications=[{ ...items[0], category: 'schedule', type, message: '근무 알림' }];
 render(<NotificationsScreen />); fireEvent.press(screen.getByLabelText('근무 알림'));
 const { router } = require('expo-router');
 expect(mockRead).toHaveBeenCalledWith('n1');
 if (toWork) expect(router.navigate).toHaveBeenCalledWith({ pathname: '/(tabs)', params: { targetTab: 'work', homeScope: 'store' } });
 else expect(router.navigate).not.toHaveBeenCalled();
 expect(router.push).not.toHaveBeenCalled();
});

it('확인할 일과 소식을 두 칸으로 나누고 홈에서 숨긴 일도 표시한다', () => {
 const press = jest.fn();
 mockChecks.items = [{ key: 'a', title: '우유 · 2팩 남았어요', description: '재고 · 재고 확인', actionHint: '', hidden: true, onPress: press },
  { key: 'b', title: '스케줄 변경 신청 2건이 왔어요', description: '근무표 · 확인하기', actionHint: '', hidden: false, onPress: jest.fn() }];
 render(<NotificationsScreen />);
 expect(screen.getByText('확인할 일')).toBeTruthy(); expect(screen.getByText('소식')).toBeTruthy();
 expect(screen.getByText('2')).toBeTruthy();
 expect(screen.getAllByText('홈에서 숨김')).toHaveLength(1);
 fireEvent.press(screen.getByLabelText('우유 · 2팩 남았어요, 재고 · 재고 확인, 홈에서 숨김'));
 expect(press).toHaveBeenCalledTimes(1);
});
it('확인할 일도 소식도 없으면 빈 화면, 불러오는 중은 따로 보인다', () => {
 mockState.notifications = []; mockState.unreadCount = 0;
 render(<NotificationsScreen />);
 expect(screen.getByText('새 알림이 없어요')).toBeTruthy(); expect(screen.queryByText('모두 읽음')).toBeNull();
 mockState.loading = true; mockChecks.loading = true;
 render(<NotificationsScreen />);
 expect(screen.getByText('알림 불러오는 중')).toBeTruthy();
});
it('소식을 못 불러와도 확인할 일은 보이고 다시 시도를 준다', () => {
 mockState.notifications = []; mockState.error = '알림을 불러오지 못했어요. 다시 시도해주세요.';
 mockChecks.items = [{ key: 'a', title: '12월 고정비가 아직 등록되지 않았어요', description: '고정비 · 등록하기', actionHint: '', hidden: false, onPress: jest.fn() }];
 render(<NotificationsScreen />);
 expect(screen.getByText('12월 고정비가 아직 등록되지 않았어요')).toBeTruthy();
 fireEvent.press(screen.getByText('다시 시도'));
 expect(mockState.refetch).toHaveBeenCalledTimes(1);
 expect(screen.queryByText('새 알림이 없어요')).toBeNull();
});

it('지난 소식이 더 있으면 더 보기로 이어 받고, 실패하면 다시 시도 안내를 보인다', () => {
 mockState.hasMore = true;
 const view = render(<NotificationsScreen />);
 fireEvent.press(screen.getByLabelText('지난 소식 더 보기'));
 expect(mockMore).toHaveBeenCalledTimes(1);
 mockState = { ...mockState, loadingMore: true }; view.rerender(<NotificationsScreen />);
 expect(screen.getByText('불러오는 중…')).toBeTruthy();
 mockState = { ...mockState, loadingMore: false, moreError: '알림을 더 불러오지 못했어요.' }; view.rerender(<NotificationsScreen />);
 expect(screen.queryByLabelText('지난 소식 더 보기')).toBeNull();
 expect(screen.getByText('알림을 더 불러오지 못했어요.')).toBeTruthy();
});
it('지난 소식이 없으면 더 보기를 보이지 않는다', () => {
 render(<NotificationsScreen />);
 expect(screen.queryByLabelText('지난 소식 더 보기')).toBeNull();
});
