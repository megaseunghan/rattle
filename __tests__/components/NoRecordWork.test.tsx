import { fireEvent, render, screen } from '@testing-library/react-native';
import { NoRecordWork } from '../../lib/components/work/store/NoRecordWork';
import { correctionFailureCards, correctionNames, correctionRequestCards } from '../../lib/components/work/store/correctionCards';

const mockGoToTab = jest.fn(), mockPush = jest.fn(), mockOpenSection = jest.fn(), mockOpenCorrections = jest.fn();
let mockRequests: number | null = 1, mockCorrections: number | null = 2, mockFailed = false;
const mockRefetchCorrections = jest.fn().mockResolvedValue(undefined);
jest.mock('expo-router', () => ({ router: { push: (...args: any[]) => mockPush(...args) }, useFocusEffect: jest.fn() }));
jest.mock('../../lib/contexts/TabPagerContext', () => ({ useTabPager: () => ({ goToTab: mockGoToTab }) }));
jest.mock('../../lib/hooks/usePendingScheduleRequestCount', () => ({ usePendingScheduleRequestCount: () => ({ count: mockRequests, refetch: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('../../lib/navigation/sections', () => ({ openSection: (...args: any[]) => mockOpenSection(...args) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/work/store/CorrectionInbox', () => ({
  useCorrectionInbox: () => ({ count: mockCorrections, failed: mockFailed, cards: [], open: mockOpenCorrections, sheet: null, refetch: mockRefetchCorrections }),
}));

beforeEach(() => { jest.clearAllMocks(); mockRequests = 1; mockCorrections = 2; mockFailed = false; });

it('안내와 홈 근무표 보기, 근무 관리 바로가기(신청·정정 요청 수)를 보인다', () => {
  render(<NoRecordWork active />);
  expect(screen.getByText('등록된 내 근무가 없어요')).toBeTruthy();
  fireEvent.press(screen.getByText('홈 근무표 보기'));
  expect(mockGoToTab).toHaveBeenCalledWith('home');
  fireEvent.press(screen.getByRole('button', { name: '근무표 편집, 신청 1건' }));
  expect(mockPush).toHaveBeenCalledWith('/schedule-edit');
  fireEvent.press(screen.getByRole('button', { name: '출퇴근 정정 요청, 2건' }));
  expect(mockOpenCorrections).toHaveBeenCalled();
  fireEvent.press(screen.getByRole('button', { name: '인건비' }));
  expect(mockOpenSection).toHaveBeenCalledWith('payroll');
  fireEvent.press(screen.getByRole('button', { name: '매장폰' }));
  expect(mockPush).toHaveBeenCalledWith('/settings/scanner-pairing');
});

it('수를 모르거나 0이면 숫자를 붙이지 않는다', () => {
  mockRequests = null; mockCorrections = 0;
  render(<NoRecordWork active />);
  expect(screen.getByRole('button', { name: '근무표 편집' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '출퇴근 정정 요청' })).toBeTruthy();
});

it('정정 요청 카드는 요청이 있을 때만, 이름은 세 명까지 보인다', () => {
  const open = jest.fn();
  expect(correctionRequestCards(0, [], open)).toEqual([]);
  const [card] = correctionRequestCards(4, ['가', '나', '다', '라'], open);
  expect(card.title).toBe('출퇴근 정정 요청 4건이 왔어요');
  expect(card.description).toBe('가, 나, 다 외 1명 · 확인하기');
  expect(card.onDismiss).toBeUndefined();
  card.onPress();
  expect(open).toHaveBeenCalled();
  expect(correctionNames(['가'])).toBe('가');
});

it('정정 요청을 불러오지 못하면 없음으로 두지 않고 불러오지 못했다고 보이며 누르면 다시 불러온다', () => {
  mockFailed = true; mockCorrections = null;
  render(<NoRecordWork active />);
  fireEvent.press(screen.getByRole('button', { name: '출퇴근 정정 요청, 불러오지 못했어요' }));
  expect(mockRefetchCorrections).toHaveBeenCalled();
  expect(mockOpenCorrections).not.toHaveBeenCalled();
});

it('정정 요청 조회 실패 카드는 다시 불러오기를 부른다', () => {
  const retry = jest.fn();
  const [card] = correctionFailureCards(retry);
  expect(card.title).toBe('출퇴근 정정 요청을 불러오지 못했어요');
  expect(card.onDismiss).toBeUndefined();
  card.onPress();
  expect(retry).toHaveBeenCalled();
});
