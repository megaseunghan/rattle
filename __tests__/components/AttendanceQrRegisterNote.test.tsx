import { render } from '@testing-library/react-native';
import MyAttendanceQrScreen from '../../app/attendance/my-qr';
let mockRole = 'employee';
const mockRefetch = jest.fn().mockResolvedValue(undefined), mockRefresh = jest.fn();
const mockQr = { state: 'unregistered', qr: '', expiresAt: 0, retryAt: 45000, retrySeconds: 32, refresh: mockRefresh, register: jest.fn() };
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() }, useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]) }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { name: '가상 매장' }, user: { id: 'person' }, devPreviewMode: 'self', storeRole: mockRole }) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: [], refetch: mockRefetch }) }));
jest.mock('../../lib/utils/resolveSelfEmployee', () => ({ resolveSelfEmployee: () => ({ id: 'employee', employment_type: 'regular' }) }));
jest.mock('../../lib/hooks/useAttendanceToday', () => ({ useAttendanceToday: () => ({ scope: 'scope', loading: false, error: '', refetch: mockRefetch }) }));
jest.mock('../../lib/hooks/useAttendanceQr', () => ({ useAttendanceQr: () => mockQr }));
jest.mock('../../lib/components/AttendanceRecordCard', () => ({ AttendanceRecordCard: () => null }));
jest.mock('../../lib/components/AttendanceQrCode', () => ({ AttendanceQrCode: () => null }));
jest.mock('../../lib/components/GlassBackdrop', () => ({ GlassBackdrop: () => null }));
jest.mock('../../lib/components/ui', () => ({ AppBar: () => null }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));

afterEach(() => { mockRole = 'employee'; });

it('직원이 휴대폰을 등록하기 전에 다시 등록이면 승인이 필요할 수 있다고 알린다(질문함 #48)', () => {
  const view = render(<MyAttendanceQrScreen />);
  expect(view.getByText('이 휴대폰으로 출퇴근할까요?')).toBeTruthy();
  expect(view.getByText(/사장님이나 점장님이 승인한 뒤에 쓸 수 있어요/)).toBeTruthy();
});

it('사장은 승인 없이 바로 쓰므로 승인 안내를 보이지 않는다', () => {
  mockRole = 'owner';
  const view = render(<MyAttendanceQrScreen />);
  expect(view.queryByText(/승인한 뒤에 쓸 수 있어요/)).toBeNull();
});
