import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import Account from '../../app/settings/account';
import Password from '../../app/settings/password';
const mockProfile = jest.fn(), mockPassword = jest.fn();
let mockMode = 'self', mockProvider = 'email';
jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../../lib/icons/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../lib/components/ui', () => ({ AppBar: ({ title }: any) => { const { Text } = require('react-native'); return <Text>{title}</Text>; } }));
jest.mock('../../lib/components/ui/TitledSheet', () => ({ TitledSheet: ({ visible, title, children }: any) => {
  const { Text, View } = require('react-native'); return visible ? <View testID="sheet"><Text>{title}</Text>{children}</View> : null;
} }));
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({
  user: { id: 'u', email: 'qa@example.com', user_metadata: { full_name: '가상 이름', phone: '01012345678' }, app_metadata: { provider: mockProvider } },
  devPreviewMode: mockMode,
}) }));
jest.mock('../../lib/services/profile', () => ({ updateUserProfileField: (...a: unknown[]) => mockProfile(...a), updateUserPassword: (...a: unknown[]) => mockPassword(...a) }));
beforeEach(() => {
  jest.clearAllMocks(); mockMode = 'self'; mockProvider = 'email';
  mockProfile.mockResolvedValue(undefined); mockPassword.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());
const fillPassword = (a: string, b: string) => {
  fireEvent.changeText(screen.getByLabelText('새 비밀번호'), a); fireEvent(screen.getByLabelText('새 비밀번호'), 'blur');
  fireEvent.changeText(screen.getByLabelText('한 번 더'), b); fireEvent(screen.getByLabelText('한 번 더'), 'blur');
};

describe('S33 내 정보', () => {
  it('계정 카드와 이름·휴대폰 번호 줄을 보이고, 이름만 고쳐도 그 항목만 바꿔 저장한다', async () => {
    render(<Account />);
    expect(screen.getByText('이메일로 로그인했어요')).toBeTruthy();
    expect(screen.getByText('010-1234-5678')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('이름, 가상 이름'));
    expect(screen.getByText('내 계정에 쓰는 이름이에요.')).toBeTruthy();
    expect(screen.getByLabelText('이름 저장하기').props.accessibilityState.disabled).toBe(true);
    fireEvent.changeText(screen.getByLabelText('이름'), '새 이름');
    await act(async () => fireEvent.press(screen.getByLabelText('이름 저장하기')));
    // 그 항목만 보낸다(휴대폰 번호는 건드리지 않는다).
    expect(mockProfile).toHaveBeenCalledWith('name', '새 이름');
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(screen.getByText('이름을 저장했어요')).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
  it('휴대폰 번호는 숫자만 적어도 - 를 넣어 보이고 저장한다', async () => {
    render(<Account />);
    fireEvent.press(screen.getByLabelText('휴대폰 번호, 010-1234-5678'));
    fireEvent.changeText(screen.getByLabelText('휴대폰 번호'), '01098765432');
    expect(screen.getByLabelText('휴대폰 번호').props.value).toBe('010-9876-5432');
    await act(async () => fireEvent.press(screen.getByLabelText('휴대폰 번호 저장하기')));
    expect(mockProfile).toHaveBeenCalledWith('phone', '01098765432');
  });
  it('이름을 비우면 저장할 수 없고 칸 아래에 알린다', () => {
    render(<Account />);
    fireEvent.press(screen.getByLabelText('이름, 가상 이름'));
    fireEvent.changeText(screen.getByLabelText('이름'), '  ');
    expect(screen.getByText('이름을 적어 주세요')).toBeTruthy();
    expect(screen.getByLabelText('이름 저장하기').props.accessibilityState.disabled).toBe(true);
  });
  it('저장 실패는 시트 안에 알리고 적은 값을 남긴다', async () => {
    mockProfile.mockRejectedValueOnce(new Error('offline'));
    render(<Account />);
    fireEvent.press(screen.getByLabelText('이름, 가상 이름'));
    fireEvent.changeText(screen.getByLabelText('이름'), '새 이름');
    await act(async () => fireEvent.press(screen.getByLabelText('이름 저장하기')));
    expect(screen.getByText('저장하지 못했어요. 적은 내용은 그대로 두었어요.')).toBeTruthy();
    expect(screen.getByLabelText('이름').props.value).toBe('새 이름');
  });
  it.each(['regular', 'part_time'])('%s 미리보기에서는 프로필을 저장하지 않는다', async mode => {
    mockMode = mode; render(<Account />);
    fireEvent.press(screen.getByLabelText('이름, 가상 이름'));
    fireEvent.changeText(screen.getByLabelText('이름'), '수정 이름');
    await act(async () => fireEvent.press(screen.getByLabelText('이름 저장하기')));
    expect(mockProfile).not.toHaveBeenCalled();
    expect(screen.getByText('역할 미리보기 중에는 저장할 수 없어요.')).toBeTruthy();
  });
});

describe('S33 휴대폰 번호 확인', () => {
  it('끝까지 적지 않은 번호는 저장할 수 없고 칸 아래에 알린다', () => {
    render(<Account />);
    fireEvent.press(screen.getByLabelText('휴대폰 번호, 010-1234-5678'));
    fireEvent.changeText(screen.getByLabelText('휴대폰 번호'), '01012');
    expect(screen.getByText('휴대폰 번호를 끝까지 적어 주세요')).toBeTruthy();
    expect(screen.getByLabelText('휴대폰 번호 저장하기').props.accessibilityState.disabled).toBe(true);
  });
  it('번호를 비우면 지우기로 저장한다', async () => {
    render(<Account />);
    fireEvent.press(screen.getByLabelText('휴대폰 번호, 010-1234-5678'));
    fireEvent.changeText(screen.getByLabelText('휴대폰 번호'), '');
    await act(async () => fireEvent.press(screen.getByLabelText('휴대폰 번호 저장하기')));
    expect(mockProfile).toHaveBeenCalledWith('phone', '');
  });
});

describe('S36 비밀번호 바꾸기', () => {
  it('다시 해도 안 되는 서버 거절은 다음 행동을 알려 준다', async () => {
    mockPassword.mockRejectedValueOnce(Object.assign(new Error('same'), { code: 'same_password' }));
    render(<Password />);
    fillPassword('rattle2026', 'rattle2026');
    await act(async () => fireEvent.press(screen.getAllByText('비밀번호 바꾸기').at(-1)!));
    expect(screen.getByText('지금 비밀번호와 다르게 적어 주세요.')).toBeTruthy();
  });
  it('짧으면 칸 아래 오류, 6자 이상이면 확인 표시를 보인다(창 없음)', () => {
    render(<Password />);
    expect(screen.getAllByText('비밀번호 바꾸기')).toHaveLength(2);
    fillPassword('abc12', '');
    expect(screen.getByText('6자 이상으로 적어 주세요')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('새 비밀번호'), 'rattle2026');
    expect(screen.queryByText('6자 이상으로 적어 주세요')).toBeNull();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
  it('두 칸이 다르면 저장하지 않고 칸 아래에 알린다', async () => {
    render(<Password />);
    fillPassword('rattle2026', 'rattle2025');
    expect(screen.getByText('위에 적은 비밀번호와 달라요')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getAllByText('비밀번호 바꾸기').at(-1)!));
    expect(mockPassword).not.toHaveBeenCalled();
  });
  it('같으면 바꾸고 칸을 비운 뒤 바꿨다고 알린다', async () => {
    render(<Password />);
    fillPassword('rattle2026', 'rattle2026');
    await act(async () => fireEvent.press(screen.getAllByText('비밀번호 바꾸기').at(-1)!));
    expect(mockPassword).toHaveBeenCalledWith('rattle2026');
    expect(screen.getByText('비밀번호를 바꿨어요')).toBeTruthy();
    expect(screen.getByLabelText('새 비밀번호').props.value).toBe('');
  });
  it('보기 버튼으로 가린 글자를 보였다 가린다', () => {
    render(<Password />);
    expect(screen.getByLabelText('새 비밀번호').props.secureTextEntry).toBe(true);
    fireEvent.press(screen.getByLabelText('새 비밀번호 보기'));
    expect(screen.getByLabelText('새 비밀번호').props.secureTextEntry).toBe(false);
  });
  it('서버 실패는 화면 안 회색 안내로 알린다', async () => {
    mockPassword.mockRejectedValueOnce(new Error('weak'));
    render(<Password />);
    fillPassword('rattle2026', 'rattle2026');
    await act(async () => fireEvent.press(screen.getAllByText('비밀번호 바꾸기').at(-1)!));
    expect(screen.getByText('비밀번호를 바꾸지 못했어요. 잠시 뒤 다시 시도해 주세요.')).toBeTruthy();
  });
  it('소셜 계정은 입력칸 없이 회색 안내만 보인다', () => {
    mockProvider = 'kakao'; render(<Password />);
    expect(screen.getByText('카카오로 로그인한 계정은 비밀번호가 없어요. 카카오 계정에서 관리해요.')).toBeTruthy();
    expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
  });
  it.each(['regular', 'part_time'])('%s 미리보기에서는 비밀번호를 바꾸지 않는다', async mode => {
    mockMode = mode; render(<Password />);
    fillPassword('test-only-password', 'test-only-password');
    await act(async () => fireEvent.press(screen.getAllByText('비밀번호 바꾸기').at(-1)!));
    expect(mockPassword).not.toHaveBeenCalled();
    expect(screen.getByText('역할 미리보기 중에는 비밀번호를 바꿀 수 없어요.')).toBeTruthy();
  });
});
