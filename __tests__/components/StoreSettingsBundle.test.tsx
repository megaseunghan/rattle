import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import VisibilitySettingsScreen from '../../app/settings/store-visibility';
import StoreManagerScreen from '../../app/settings/store-manager';
import { CategoryManageModal } from '../../lib/components/CategoryManageModal';
import { categorySheetCopy } from '../../lib/components/categoryCopy';
import { closingHourLabel, closingRowLabel, closingTimeValue, hourFrom12, hourTo12, parseClosingHour } from '../../lib/components/store-settings/closingTime';
import { visibilitySheetTitle, visibilitySummary } from '../../lib/components/store-settings/visibilityCopy';

let mockRoles: any;
let mockMembers: any;
const mockSaveRole = jest.fn(), mockRefetch = jest.fn(), mockMembersRefetch = jest.fn();
jest.mock('react-native-safe-area-context', () => { const { View } = require('react-native'); return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }; });
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: { id: 's', owner_id: 'owner' }, user: { id: 'owner' }, devPreviewMode: 'self', refreshStore: jest.fn() }) }));
jest.mock('../../lib/hooks/useRoleSettings', () => ({ useRoleSettings: () => mockRoles }));
jest.mock('../../lib/hooks/useStoreMembers', () => ({ useStoreMembers: () => mockMembers }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ loading: false, error: null, refetch: jest.fn().mockResolvedValue(undefined), employees: [
  { id: 'e1', user_id: 'u1', name: '김직원', is_active: true }, { id: 'e2', user_id: 'u2', name: '이직원', is_active: true },
] }) }));
jest.mock('../../lib/hooks/useConfirmLeave', () => ({ useConfirmLeave: () => jest.fn() }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/utils/layoutAnimation', () => ({ animateListChange: jest.fn() }));
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() } }));
jest.mock('../../lib/components/ui/SheetModal', () => ({ SheetModal: ({ visible, children }: any) => visible ? children : null }));
jest.mock('../../lib/components/ui', () => ({ AppBar: () => null }));

const visibility = { financial_share_scope: 'none', attendance_share_scope: 'all_staff', payroll_share_scope: 'regular_only' };
beforeEach(() => {
  jest.clearAllMocks();
  mockRoles = { allowed: true, loading: false, error: null, outcome: 'idle', visibility, access: { manager_member_id: null, manager_employee_id: null }, save: mockSaveRole, refetch: mockRefetch };
  mockMembers = { loading: false, error: null, refetch: mockMembersRefetch, members: [
    { id: 'm-owner', user_id: 'owner', status: 'approved' }, { id: 'm1', user_id: 'u1', status: 'approved' }, { id: 'm2', user_id: 'u2', status: 'pending' },
  ] };
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('문구 도우미', () => {
  it('마감 시각을 12시간제로 나누고 다시 합친다', () => {
    expect(parseClosingHour('23:00:00')).toBe(23);
    expect(parseClosingHour(null)).toBe(23);
    expect(parseClosingHour('7:00')).toBe(23);
    expect(hourTo12(0)).toEqual({ meridiem: '오전', hour12: 12 });
    expect(hourTo12(12)).toEqual({ meridiem: '오후', hour12: 12 });
    expect(hourFrom12('오전', 12)).toBe(0);
    expect(hourFrom12('오후', 12)).toBe(12);
    expect(hourFrom12('오후', 4)).toBe(16);
    expect(closingTimeValue(6)).toBe('06:00');
    expect([0, 12, 3, 23].map(closingHourLabel)).toEqual(['자정(오전 12시)', '낮 12시', '오전 3시', '오후 11시']);
    expect(closingRowLabel(true)).toBe('하루 나누는 시각');
    expect(closingRowLabel(null)).toBe('마감 시간');
  });
  it('열람 설정 시트 제목은 받침에 맞춰 조사를 붙이고, 요약은 손익을 앞에 둔다', () => {
    expect(visibilitySheetTitle('손익')).toBe('손익은 누가 볼까요?');
    expect(visibilitySheetTitle('급여')).toBe('급여는 누가 볼까요?');
    expect(visibilitySummary(visibility as any)).toEqual({ value: '손익 공유 안 함', detail: '근태 직원과 파트타이머 · 급여 직원만' });
  });
  it('카테고리 시트 제목·확인 문구를 "카테고리"로 맞춘다', () => {
    expect(categorySheetCopy('재고 분류 고치기', "이 분류의 품목은 '기타'로 옮겨져요.")).toEqual({ title: '재고 카테고리', removeHint: "이 카테고리의 품목은 '기타'로 옮겨져요." });
    expect(categorySheetCopy('매입 카테고리 관리', '이 분류의 기존 매입은 기타로 이동해요.').title).toBe('매입 카테고리');
  });
});

describe('S48 열람 설정', () => {
  it('세 줄을 보여 주고, 줄을 눌러 고른 범위를 그 줄만 바꿔 저장한다', () => {
    render(<VisibilitySettingsScreen />);
    fireEvent.press(screen.getByLabelText(/^손익,/));
    expect(screen.getByText('손익은 누가 볼까요?')).toBeTruthy();
    expect(screen.getByRole('button', { name: '저장하기' }).props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByRole('radio', { name: /^직원만/ }));
    fireEvent.press(screen.getByText('저장하기'));
    expect(mockSaveRole).toHaveBeenCalledWith('visibility', { ...visibility, financial_share_scope: 'regular_only' });
  });
  it('저장이 끝나면 시트를 닫고 알린 뒤 다시 불러온다', async () => {
    const view = render(<VisibilitySettingsScreen />);
    fireEvent.press(screen.getByLabelText(/^손익,/));
    mockRoles = { ...mockRoles, outcome: 'saved' }; view.rerender(<VisibilitySettingsScreen />);
    expect(screen.queryByText('손익은 누가 볼까요?')).toBeNull();
    await waitFor(() => expect(screen.getByText('저장했어요')).toBeTruthy());
    expect(mockRefetch).toHaveBeenCalledWith(true);
  });
  it('저장 결과를 모르면 줄을 잠그고 확인만 하게 한다', async () => {
    mockRoles = { ...mockRoles, outcome: 'unknown' };
    render(<VisibilitySettingsScreen />);
    expect(screen.getByText('저장됐는지 확인하지 못했어요. 다시 저장하지 말고 확인해 주세요.')).toBeTruthy();
    expect(screen.getByLabelText(/^손익,/).props.accessibilityState.disabled).toBe(true);
    await act(async () => { fireEvent.press(screen.getByText('확인하기')); });
    expect(mockRefetch).toHaveBeenCalledWith(true); expect(mockSaveRole).not.toHaveBeenCalled();
  });
  it('저장 직후 다시 불러오기가 끝날 때까지 줄을 잠근다', () => {
    mockRoles = { ...mockRoles, outcome: 'saved' };
    render(<VisibilitySettingsScreen />);
    expect(screen.getByLabelText(/^다른 직원 근태,/).props.accessibilityState.disabled).toBe(true);
  });
  it('사장이 아니면 바꿀 수 없다는 안내만 보여 준다', () => {
    mockRoles = { ...mockRoles, allowed: false };
    render(<VisibilitySettingsScreen />);
    expect(screen.getByText('열람 설정은 사장님만 바꿀 수 있어요.')).toBeTruthy();
    expect(screen.queryByLabelText(/^손익,/)).toBeNull();
  });
});

describe('S47 점장 지정', () => {
  it('승인된 직원만 후보로 보이고, 확인 후 점장으로 정한다', () => {
    render(<StoreManagerScreen />);
    expect(screen.getByText('아직 없어요')).toBeTruthy();
    expect(screen.queryByLabelText('이직원님')).toBeNull();
    fireEvent.press(screen.getByLabelText('김직원님'));
    fireEvent.press(screen.getByText('점장으로 정하기'));
    expect(mockSaveRole).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('정하기'));
    expect(mockSaveRole).toHaveBeenCalledWith('manager', 'm1');
  });
  it('지금 점장은 해제할 수 있다', () => {
    mockRoles = { ...mockRoles, access: { manager_member_id: 'm1', manager_employee_id: 'e1' } };
    render(<StoreManagerScreen />);
    expect(screen.getByText('김직원님')).toBeTruthy();
    fireEvent.press(screen.getAllByText('해제하기')[0]);
    fireEvent.press(screen.getAllByText('해제하기')[1]);
    expect(mockSaveRole).toHaveBeenCalledWith('manager', null);
  });
  it('후보가 없으면 멤버 관리로 안내한다', () => {
    mockMembers = { ...mockMembers, members: [{ id: 'm-owner', user_id: 'owner', status: 'approved' }] };
    render(<StoreManagerScreen />);
    expect(screen.getByText('맡길 직원이 아직 없어요. 합류를 승인하면 여기에 보여요.')).toBeTruthy();
    fireEvent.press(screen.getByText('멤버 관리'));
    expect(require('expo-router').router.push).toHaveBeenCalledWith('/settings/members');
  });
});

describe('M07 카테고리', () => {
  const setup = (overrides: Partial<React.ComponentProps<typeof CategoryManageModal>> = {}) => {
    const props = { visible: true, onClose: jest.fn(), title: '재고 분류 고치기', removeConfirmHint: "이 분류의 품목은 '기타'로 옮겨져요.", categories: ['채소', '기타'], loading: false,
      add: jest.fn().mockResolvedValue(undefined), rename: jest.fn().mockResolvedValue(undefined), remove: jest.fn().mockResolvedValue(undefined), ...overrides };
    render(<CategoryManageModal {...props} />);
    return props;
  };
  it('맨 아래 칸에 적고 +를 누르면 넣고 칸을 비운다', async () => {
    const props = setup();
    expect(screen.getByText('재고 카테고리')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('새 카테고리 이름'), ' 육류 ');
    await act(async () => { fireEvent.press(screen.getByLabelText('카테고리 넣기')); });
    expect(props.add).toHaveBeenCalledWith('육류');
    expect(screen.getByLabelText('새 카테고리 이름').props.value).toBe('');
  });
  it('넣는 동안 다음 이름을 적었으면 그 글은 지우지 않는다', async () => {
    let finish!: () => void;
    const props = setup({ add: jest.fn(() => new Promise<void>(resolve => { finish = resolve; })) });
    fireEvent.changeText(screen.getByLabelText('새 카테고리 이름'), '육류');
    fireEvent.press(screen.getByLabelText('카테고리 넣기'));
    fireEvent.changeText(screen.getByLabelText('새 카테고리 이름'), '과일');
    await act(async () => { finish(); });
    expect(props.add).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('새 카테고리 이름').props.value).toBe('과일');
  });
  it('이미 있는 이름은 넣지 않고 알려 준다', () => {
    const props = setup();
    fireEvent.changeText(screen.getByLabelText('새 카테고리 이름'), '채소');
    fireEvent.press(screen.getByLabelText('카테고리 넣기'));
    expect(screen.getByText('이미 있는 이름이에요')).toBeTruthy(); expect(props.add).not.toHaveBeenCalled();
  });
  it('줄을 누르면 이름 바꾸기로 가고, 지우기는 확인창을 거친다', async () => {
    const props = setup();
    fireEvent.press(screen.getByLabelText('채소, 이름 바꾸기'));
    fireEvent.changeText(screen.getByLabelText('카테고리 이름'), '야채');
    await act(async () => { fireEvent.press(screen.getByText('저장하기')); });
    expect(props.rename).toHaveBeenCalledWith('채소', '야채');
    fireEvent.press(screen.getByLabelText('채소, 이름 바꾸기'));
    fireEvent.press(screen.getByText('이 카테고리 지우기'));
    const [title, hint] = (Alert.alert as jest.Mock).mock.calls[0];
    expect(title).toBe("'채소' 카테고리를 지울까요?");
    expect(hint).toBe("이 카테고리의 품목은 '기타'로 옮겨져요.");
    expect(props.remove).not.toHaveBeenCalled();
  });
  it('기타는 지울 수 없다', () => {
    setup();
    fireEvent.press(screen.getByLabelText('기타, 이름 바꾸기'));
    expect(screen.queryByText('이 카테고리 지우기')).toBeNull();
  });
});
