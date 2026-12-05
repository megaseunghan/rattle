import { fireEvent, render, screen } from '@testing-library/react-native';
import NotificationSettingsScreen from '../../app/notifications/settings';
import { NOTIFICATION_PREFERENCE_DEFS } from '../../lib/services/notifications';
const mockRefetch = jest.fn(), mockToggle = jest.fn();
let mockState: any;
jest.mock('../../lib/hooks/useNotificationSettings', () => ({ useNotificationSettings: () => mockState }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 's', name: '래틀 행궁점' } }) }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('../../lib/components/ui', () => {
 const { Text } = require('react-native'); return { AppBar: ({ title }: any) => <Text>{title}</Text> };
});
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
const mockEnablePush = jest.fn();
let mockPushPermission: string | null = 'granted';
jest.mock('../../lib/push/usePushPermission', () => ({ usePushPermission: () => ({ permission: mockPushPermission, enable: mockEnablePush }) }));
const all = { stock_low: true, attendance: false, member_requests: true, board_notice: true, board_suggest: true, board_change: true, board_comment: true, shift_cover: true };
beforeEach(() => { jest.clearAllMocks(); mockPushPermission = 'granted'; mockState = { defs: NOTIFICATION_PREFERENCE_DEFS, preferences: all, loading: false, error: null, rows: {}, canSave: true, refetch: mockRefetch, toggle: mockToggle }; });

it('실제로 오는 알림만 보이고 켜도 오지 않던 스위치는 없다', () => {
 render(<NotificationSettingsScreen />);
 expect(screen.getAllByRole('switch')).toHaveLength(8);
 for (const label of ['공지', '건의', '매장 변경', '댓글', '대타']) expect(screen.getByRole('switch', { name: label })).toBeTruthy();
 expect(screen.queryByText(/휴대폰 알림이 꺼져 있어요/)).toBeNull();
 for (const gone of ['품절 보고', '일일 마감 리포트', '마진율 급락']) expect(screen.queryByText(gone)).toBeNull();
 expect(screen.getByRole('switch', { name: '출퇴근 확인' }).props.value).toBe(false);
 expect(screen.getByText('이 설정은 나에게만 적용돼요 · 래틀 행궁점')).toBeTruthy();
});
it('직원·파트는 건의·출퇴근 확인·매장 참여 요청 없이 다섯 가지만 본다(대타 포함)', () => {
 mockState = { ...mockState, defs: NOTIFICATION_PREFERENCE_DEFS.filter(def => !def.managersOnly) };
 render(<NotificationSettingsScreen />);
 expect(screen.getAllByRole('switch')).toHaveLength(5);
 expect(screen.getByRole('switch', { name: '대타' })).toBeTruthy();
 expect(screen.queryByText('매장 참여 요청')).toBeNull();
 expect(screen.queryByRole('switch', { name: '건의' })).toBeNull();
});
it.each(['undetermined', 'denied'])('휴대폰 알림이 꺼져 있으면(%s) 켜는 길을 알린다', permission => {
 mockPushPermission = permission;
 render(<NotificationSettingsScreen />);
 expect(screen.getByText('휴대폰 알림이 꺼져 있어요. 켜면 앱을 닫아도 소식을 받아요.')).toBeTruthy();
 fireEvent.press(screen.getByRole('button', { name: '켜기' }));
 expect(mockEnablePush).toHaveBeenCalledTimes(1);
});
it('이 기기에서 휴대폰 알림을 쓸 수 없으면(예전 설치본) 안내를 보이지 않는다', () => {
 mockPushPermission = 'unavailable';
 render(<NotificationSettingsScreen />);
 expect(screen.queryByText(/휴대폰 알림이 꺼져 있어요/)).toBeNull();
});
it('스위치를 바꾸면 그 항목만 저장한다', () => {
 render(<NotificationSettingsScreen />);
 fireEvent(screen.getByRole('switch', { name: '품절 임박' }), 'valueChange', false);
 expect(mockToggle).toHaveBeenCalledWith('stock_low', false);
});
it('저장 중·실패는 그 줄에만 보이고 실패 줄은 같은 값으로 다시 저장한다', () => {
 mockState = { ...mockState, rows: { stock_low: { status: 'saving' }, attendance: { status: 'failed', enabled: true } } };
 render(<NotificationSettingsScreen />);
 expect(screen.getByText('저장 중이에요')).toBeTruthy();
 expect(screen.getByRole('switch', { name: '품절 임박' }).props.disabled).toBe(true);
 expect(screen.getByRole('switch', { name: '매장 참여 요청' }).props.disabled).toBe(false);
 fireEvent.press(screen.getByLabelText('출퇴근 확인 다시 저장'));
 expect(mockToggle).toHaveBeenCalledWith('attendance', true);
});
it('조회 오류 때는 스위치를 숨기고 다시 읽기만 제공한다', () => {
 mockState = { ...mockState, preferences: null, error: '알림 설정을 불러오지 못했어요.' };
 render(<NotificationSettingsScreen />);
 expect(screen.queryByRole('switch')).toBeNull();
 fireEvent.press(screen.getByText('다시 시도'));
 expect(mockRefetch).toHaveBeenCalledTimes(1); expect(mockToggle).not.toHaveBeenCalled();
});
