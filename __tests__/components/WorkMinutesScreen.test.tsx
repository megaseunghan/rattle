import { render } from '@testing-library/react-native';
import WorkMinutesRedirect from '../../app/mypage/work-minutes';

const mockRedirect = jest.fn();
jest.mock('expo-router', () => ({ Redirect: (props: { href: unknown }) => { mockRedirect(props.href); return null; } }));

it('S19 근무시간 안내는 내 근무 탭으로 바로 보낸다', () => {
  render(<WorkMinutesRedirect />);
  expect(mockRedirect).toHaveBeenCalledWith({ pathname: '/(tabs)', params: { targetTab: 'work', homeScope: 'store' } });
});
