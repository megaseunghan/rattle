import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';
import { MoreTab } from '../../lib/components/more/MoreTab';

const mockPush = jest.fn(), mockReplace = jest.fn(), mockSignOut = jest.fn(), mockOpenSection = jest.fn(), mockMembersRefetch = jest.fn();
let mockRole: 'owner' | 'manager' | 'employee' | 'part_timer' = 'owner', mockFinancial = true, mockCanWrite = true, mockMembers: any[] = [], mockPreview = 'self';
jest.mock('expo-router', () => ({ router: { push: (...a: any[]) => mockPush(...a), replace: (...a: any[]) => mockReplace(...a) } }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/navigation/sections', () => ({ ...jest.requireActual('../../lib/navigation/sections'), openSection: (...a: unknown[]) => mockOpenSection(...a) }));
jest.mock('../../lib/hooks/useScopedWriteGuard', () => ({ useScopedWriteGuard: () => () => mockCanWrite }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: [{ id: 'e', user_id: 'u', name: '최유진' }] }) }));
jest.mock('../../lib/hooks/useStoreMembers', () => ({ useStoreMembers: () => ({ members: mockMembers, loading: false, error: null, refetch: mockMembersRefetch }) }));
jest.mock('../../lib/services/account', () => ({ deleteAccount: jest.fn() }));
let mockBoardSummary: { unread_count: number; must_confirm: unknown[] } | null = null;
const mockBoardActive = jest.fn();
jest.mock('../../lib/hooks/useBoard', () => ({ useBoardSummary: (active: boolean) => { mockBoardActive(active); return { summary: mockBoardSummary, refetch: jest.fn() }; } }));
jest.mock('../../lib/services/socialAuth', () => ({ isAuthCancelled: () => false }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  user: { id: 'u', email: 'u@example.test', app_metadata: { provider: 'email' }, user_metadata: {} }, store: { id: 's', name: '래틀 연남점' },
  storeRole: mockRole, canManageStore: mockRole === 'owner' || mockRole === 'manager', canReadFinancials: mockFinancial,
  realRole: mockRole === 'owner' || mockRole === 'manager' ? 'admin' : 'member', devPreviewMode: mockPreview, devPreviewEmployeeId: null, signOut: mockSignOut,
}) }));

beforeEach(() => {
  jest.clearAllMocks(); mockRole = 'owner'; mockFinancial = true; mockCanWrite = true; mockPreview = 'self'; mockBoardSummary = null;
  mockMembers = [{ id: 'a', status: 'pending' }, { id: 'b', status: 'pending' }, { id: 'c', status: 'approved' }];
  mockSignOut.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

it('사장: 프로필 카드, 바로가기 6개, 매장 관리·계정·도움을 한 화면에 다 펼친다', () => {
  render(<MoreTab active />);
  expect(screen.getByText('최유진')).toBeTruthy();
  expect(screen.getByText('사장 · 래틀 연남점')).toBeTruthy();
  for (const name of ['매출', '매입', '비용', '재고', '레시피', '인건비']) expect(screen.getByRole('button', { name })).toBeTruthy();
  for (const caption of ['매장 관리', '계정', '도움']) expect(screen.getByText(caption)).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '인건비' }));
  expect(mockOpenSection).toHaveBeenCalledWith('payroll');
});

it('자주 묻는 질문 입구는 게시판 아래에 모든 역할에게 보이고 숫자가 없다', () => {
  mockRole = 'part_timer'; mockFinancial = false;
  render(<MoreTab active />);
  fireEvent.press(screen.getByRole('button', { name: '자주 묻는 질문' }));
  expect(mockPush).toHaveBeenCalledWith('/faq');
  expect(screen.getByTestId('more-faq')).toBeTruthy();
});

it('게시판 입구는 모든 역할에게 보이고, 안 읽은 새 글이 있을 때만 수를 붙인다', () => {
  mockRole = 'part_timer'; mockFinancial = false;
  const view = render(<MoreTab active />);
  expect(screen.queryByText(/새 글/)).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '게시판' }));
  expect(mockPush).toHaveBeenCalledWith('/board');
  mockBoardSummary = { unread_count: 3, must_confirm: [] };
  view.rerender(<MoreTab active />);
  expect(screen.getByRole('button', { name: '게시판, 새 글 3개' })).toBeTruthy();
  expect(screen.getByText('새 글 3')).toBeTruthy();
});
it('더보기 탭이 보이지 않는 동안에는 새 글 수를 받지 않는다', () => {
  render(<MoreTab active={false} />);
  expect(mockBoardActive).toHaveBeenLastCalledWith(false);
});

it('합류 승인 대기 수를 멤버 관리 줄에 보이고 탭이 보일 때 다시 불러온다', () => {
  const view = render(<MoreTab active={false} />);
  expect(mockMembersRefetch).not.toHaveBeenCalled();
  view.rerender(<MoreTab active />);
  expect(mockMembersRefetch).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByRole('button', { name: '멤버 관리, 2명 기다려요' }));
  expect(mockPush).toHaveBeenCalledWith('/settings/members');
});

it('손익을 공유받은 파트타이머는 매출·매입·비용(보기만)·재고·레시피를 보고 인건비는 없다(권한 표 ③ 2026-12-03)', () => {
  mockRole = 'part_timer';
  render(<MoreTab active />);
  expect(screen.queryByRole('button', { name: '인건비' })).toBeNull();
  for (const name of ['매출', '매입', '비용']) expect(screen.getByRole('button', { name })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '매입' }));
  expect(mockOpenSection).toHaveBeenCalledWith('purchases');
});

it('파트타이머는 손익 공유가 없으면 재고·레시피 바로가기와 내 매장(청소)·알림 설정을 보고 멤버 목록을 부르지 않는다', () => {
  mockRole = 'part_timer'; mockFinancial = false;
  render(<MoreTab active />);
  expect(screen.queryByRole('button', { name: '매출' })).toBeNull();
  expect(screen.queryByRole('button', { name: '인건비' })).toBeNull();
  expect(screen.getByRole('button', { name: '재고' })).toBeTruthy();
  expect(screen.getByText('내 매장')).toBeTruthy();
  expect(screen.queryByText('매장 관리')).toBeNull();
  // 권한 표 ④: 알림 설정은 사람마다 본인 것이라 파트타이머도 연다.
  expect(screen.getByText('알림 설정')).toBeTruthy();
  expect(mockMembersRefetch).not.toHaveBeenCalled();
});

it('맨 아래 작은 글자로 약관·개인정보처리방침·회원 탈퇴를 두고 미리보기에선 탈퇴를 숨긴다', () => {
  const view = render(<MoreTab active />);
  fireEvent.press(screen.getByText('이용약관'));
  expect(mockPush).toHaveBeenCalledWith('/legal/terms');
  fireEvent.press(screen.getByText('회원 탈퇴'));
  expect((Alert.alert as jest.Mock).mock.calls.at(-1)[0]).toBe('회원 탈퇴');
  mockCanWrite = false;
  view.rerender(<MoreTab active />);
  expect(screen.queryByText('회원 탈퇴')).toBeNull();
  expect(screen.queryByText('비밀번호 바꾸기')).toBeNull();
});

it('로그아웃은 아래 시트에서 확인한 뒤에만 실행한다', async () => {
  render(<MoreTab active />);
  fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  expect(mockSignOut).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(screen.getByText('로그아웃할까요?')).toBeTruthy();
  expect(screen.getByText('다시 들어오려면 로그인해야 해요.')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  expect(screen.queryByText('로그아웃할까요?')).toBeNull();
  expect(mockSignOut).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  await act(async () => { fireEvent.press(screen.getByTestId('logout-confirm')); });
  expect(mockSignOut).toHaveBeenCalledTimes(1);
  expect(mockReplace).toHaveBeenCalledWith('/(auth)/login');
});

it('로그아웃에 실패하면 시트 안에 안내하고 다시 누를 수 있다', async () => {
  mockSignOut.mockRejectedValueOnce(new Error('network'));
  render(<MoreTab active />);
  fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  await act(async () => { fireEvent.press(screen.getByTestId('logout-confirm')); });
  expect(screen.getByText('로그아웃하지 못했어요. 다시 시도해 주세요.')).toBeTruthy();
  expect(mockReplace).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByTestId('logout-confirm')); });
  expect(mockSignOut).toHaveBeenCalledTimes(2);
  expect(mockReplace).toHaveBeenCalledWith('/(auth)/login');
});

it('고객센터는 메일 앱을 열고, 열지 못하면 주소를 안내한다', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no mail'));
  render(<MoreTab active />);
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: '고객센터' })); });
  expect(open).toHaveBeenCalledWith('mailto:rattle.support@gmail.com');
  expect(Alert.alert).toHaveBeenCalledWith('고객센터', 'rattle.support@gmail.com 으로 메일을 보내 주세요.');
});

it('프로필 카드를 누르면 내 정보로 가고, 계정 묶음엔 내 계정 줄이 없다(2026-12-04)', () => {
  render(<MoreTab active />);
  expect(screen.queryByText('내 계정')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '최유진, 사장, 래틀 연남점' }));
  expect(mockPush).toHaveBeenCalledWith('/settings/account');
});

it('쓰기가 막혀 있으면 프로필 카드를 눌러도 내 정보로 가지 않는다', () => {
  mockCanWrite = false;
  render(<MoreTab active />);
  fireEvent.press(screen.getByRole('button', { name: '최유진, 사장, 래틀 연남점' }));
  expect(mockPush).not.toHaveBeenCalled();
});

it('역할 미리보기 중에는 프로필 카드가 버튼이 아니다', () => {
  mockPreview = 'regular';
  render(<MoreTab active />);
  expect(screen.queryByTestId('more-profile')).toBeNull();
  expect(screen.getByLabelText('최유진, 사장, 래틀 연남점')).toBeTruthy();
});

it.each(['owner', 'part_timer'] as const)('%s: 매장 묶음 맨 위 매장 변경은 매장 목록을 연다', role => {
  mockRole = role; mockFinancial = role === 'owner';
  render(<MoreTab active />);
  fireEvent.press(screen.getByRole('button', { name: '매장 변경' }));
  expect(mockPush).toHaveBeenCalledWith('/(auth)/select-store');
});
