import { render, screen } from '@testing-library/react-native';
import { MyWorkPanel } from '../../lib/components/work/MyWorkPanel';

let mockRealRole = 'admin', mockMode = 'self', mockPreviewEmployee: string | null = null, mockUser = 'user', mockCanManage = true;
let mockEmployees: any[] = [];
let mockLoading = false, mockError: string | null = null;
const mockStaff = jest.fn(), mockStore = jest.fn();
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  user: { id: mockUser }, store: { id: 'store' }, realRole: mockRealRole, canManageStore: mockCanManage,
  devPreviewMode: mockMode, devPreviewEmployeeId: mockPreviewEmployee,
}) }));
jest.mock('../../lib/hooks/useEmployees', () => ({ useEmployees: () => ({ employees: mockEmployees, loading: mockLoading, error: mockError, refetch: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/work/staff/StaffWork', () => ({ StaffWork: (props: any) => {
  mockStaff(props); const { Text } = require('react-native'); return <Text>직원 화면 {props.employee.name}</Text>;
} }));
jest.mock('../../lib/components/work/store/NoRecordWork', () => ({ NoRecordWork: (props: any) => {
  mockStore(props); const { Text } = require('react-native'); return <Text>등록된 내 근무가 없어요</Text>;
} }));

beforeEach(() => {
  jest.clearAllMocks();
  mockRealRole = 'admin'; mockMode = 'self'; mockPreviewEmployee = null; mockUser = 'user'; mockCanManage = true; mockLoading = false; mockError = null;
  mockEmployees = [{ id: 'employee', user_id: 'staff', name: '홍길동', employment_type: 'regular' }, { id: 'pt', user_id: 'part', name: '파트', employment_type: 'part_time' }];
});

it('직원 기록이 없는 사장·점장은 안내와 근무 관리 바로가기를 본다(매장 전체판은 홈으로 옮김)', () => {
  render(<MyWorkPanel active />);
  expect(screen.getByText('등록된 내 근무가 없어요')).toBeTruthy();
  expect(mockStore).toHaveBeenCalledWith(expect.objectContaining({ active: true }));
  expect(mockStaff).not.toHaveBeenCalled();
});

it('직원 기록이 있는 점장·사장은 직원과 같은 본인 근무 화면을 본다', () => {
  mockUser = 'staff';
  render(<MyWorkPanel active />);
  expect(screen.getByText('직원 화면 홍길동')).toBeTruthy();
  expect(mockStaff).toHaveBeenCalledWith(expect.objectContaining({ previewing: false }));
  expect(mockStore).not.toHaveBeenCalled();
});

it('사장·점장이어도 직원 목록을 불러오지 못하면 안내 대신 실패를 알린다', () => {
  mockEmployees = []; mockError = 'x';
  render(<MyWorkPanel active />);
  expect(screen.getByText('내 근무를 불러오지 못했어요')).toBeTruthy();
  expect(mockStore).not.toHaveBeenCalled();
});

it('직원은 본인 기록으로 한 장 내려보기를 본다', () => {
  mockUser = 'staff'; mockRealRole = 'member'; mockCanManage = false;
  render(<MyWorkPanel active />);
  expect(screen.getByText('직원 화면 홍길동')).toBeTruthy();
  expect(mockStaff).toHaveBeenCalledWith(expect.objectContaining({ previewing: false, active: true }));
});

it('숨은 탭이면 active=false를 넘겨 자료를 받지 않게 한다', () => {
  mockUser = 'part'; mockRealRole = 'member'; mockCanManage = false;
  render(<MyWorkPanel active={false} />);
  expect(mockStaff).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
});

it('관리자 미리보기는 고른 직원 화면을 미리보기로 보인다(관리 화면이 아니다)', () => {
  mockMode = 'part_time'; mockPreviewEmployee = 'pt'; mockCanManage = false;
  render(<MyWorkPanel active />);
  expect(screen.getByText('파트님 화면을 미리 보는 중이에요')).toBeTruthy();
  expect(mockStaff).toHaveBeenCalledWith(expect.objectContaining({ previewing: true }));
});

it('직원 연결도 관리 권한도 없으면 안내를 보인다', () => {
  mockUser = 'unlinked'; mockRealRole = 'member'; mockCanManage = false;
  render(<MyWorkPanel active />);
  expect(screen.getByText('아직 직원 정보가 연결되지 않았어요')).toBeTruthy();
  expect(mockStaff).not.toHaveBeenCalled();
});

it('직원 목록을 불러오지 못하면 빈 안내 대신 실패를 알린다', () => {
  mockUser = 'staff'; mockRealRole = 'member'; mockCanManage = false; mockEmployees = []; mockError = 'x';
  render(<MyWorkPanel active />);
  expect(screen.getByText('내 근무를 불러오지 못했어요')).toBeTruthy();
});
