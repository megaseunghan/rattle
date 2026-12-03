import { fireEvent, render, screen } from '@testing-library/react-native';
import ScannerPhonesScreen from '../../app/settings/scanner-pairing';

const mockRevoke = jest.fn(), mockIssue = jest.fn(), mockRecheck = jest.fn(), mockRefetch = jest.fn();
let mockList: any;
let mockPairing: any;
jest.mock('expo-router', () => ({ router: { back: jest.fn() }, useFocusEffect: jest.fn() }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/ui', () => ({ AppBar: ({ title }: { title: string }) => { const { Text } = require('react-native'); return <Text>{title}</Text>; } }));
jest.mock('../../lib/components/ui/TitledSheet', () => ({ TitledSheet: ({ visible, title, children }: any) => {
  const { Text, View } = require('react-native');
  return visible ? <View><Text>{title}</Text>{children}</View> : null;
} }));
jest.mock('../../lib/components/AttendanceQrCode', () => ({ AttendanceQrCode: ({ label }: any) => { const { Text } = require('react-native'); return <Text>{label}</Text>; } }));
jest.mock('../../lib/hooks/useAttendanceScanners', () => ({ useAttendanceScanners: () => mockList }));
jest.mock('../../lib/hooks/useScannerPairing', () => ({ useScannerPairing: () => mockPairing }));

const NOW = Date.parse('2026-12-03T03:00:00Z');
const phone = (id: string) => ({ id, store_id: 'store', label: '매장폰', created_by: 'o', created_at: '2026-11-20T01:00:00Z', last_seen_at: new Date(NOW).toISOString(), revoked_at: null, revoked_by: null });
beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  [mockRevoke, mockIssue, mockRecheck, mockRefetch].forEach(fn => fn.mockReset());
  mockList = { allowed: true, loading: false, error: false, rows: [phone('a'), phone('b')], outcome: '', busyId: null, refetch: mockRefetch, revoke: mockRevoke, recheck: mockRecheck };
  mockPairing = { allowed: true, loading: false, error: '', qr: 'pairing-qr', expiresAt: NOW + 125_000, expired: false, issue: mockIssue };
});

it('등록된 매장폰 수와 마지막 사용을 보이고, 해제는 한 번 더 묻는다', () => {
  render(<ScannerPhonesScreen />);
  expect(screen.getAllByText('매장폰')).toHaveLength(3); // 제목 + 두 줄
  expect(screen.getByText('2대')).toBeTruthy();
  expect(screen.getAllByText('11월 20일 등록 · 마지막 사용 오늘')).toHaveLength(2);
  fireEvent.press(screen.getAllByText('해제')[0]);
  expect(mockRevoke).not.toHaveBeenCalled();
  expect(screen.getByText('이 매장폰 등록을 해제할까요?')).toBeTruthy();
  fireEvent.press(screen.getByText('해제하기'));
  expect(mockRevoke).toHaveBeenCalledWith('a');
});

it('새 매장폰 등록하기는 아래 시트에 등록 QR과 남은 시간을 보인다', () => {
  render(<ScannerPhonesScreen />);
  fireEvent.press(screen.getByText('새 매장폰 등록하기'));
  expect(mockIssue).toHaveBeenCalledTimes(1);
  expect(screen.getByText('매장폰으로 이 QR을 찍어 주세요')).toBeTruthy();
  expect(screen.getByText('매장폰 등록 QR')).toBeTruthy();
  expect(screen.getByText('2:05')).toBeTruthy();
});

it('QR 시간이 지나면 새 QR 열기를 보인다', () => {
  mockPairing = { ...mockPairing, qr: '', expired: true };
  render(<ScannerPhonesScreen />);
  fireEvent.press(screen.getByText('새 매장폰 등록하기'));
  fireEvent.press(screen.getByText('새 QR 열기'));
  expect(mockIssue).toHaveBeenCalledTimes(2);
});

it('매장폰이 없으면 빈 안내, 결과를 모르면 다시 불러오기', () => {
  mockList = { ...mockList, rows: [], outcome: 'unknown' };
  render(<ScannerPhonesScreen />);
  expect(screen.getByText('아직 등록한 매장폰이 없어요')).toBeTruthy();
  expect(screen.getByText('해제됐는지 확인하지 못했어요')).toBeTruthy();
  fireEvent.press(screen.getByText('다시 불러오기'));
  expect(mockRecheck).toHaveBeenCalled();
});

it('권한이 없으면 목록과 등록 버튼을 보이지 않는다', () => {
  mockList = { ...mockList, allowed: false };
  render(<ScannerPhonesScreen />);
  expect(screen.queryByText('새 매장폰 등록하기')).toBeNull();
  expect(screen.getByText('사장님이나 점장님에게 매장폰 등록을 요청해 주세요')).toBeTruthy();
});

afterEach(() => { jest.restoreAllMocks(); });

it('목록을 새로 받지 못하면 남은 목록을 보이지 않고 해제도 막는다', () => {
  mockList = { ...mockList, error: true };
  render(<ScannerPhonesScreen />);
  expect(screen.getByText('매장폰 목록을 불러오지 못했어요')).toBeTruthy();
  expect(screen.queryByText('해제')).toBeNull();
});
