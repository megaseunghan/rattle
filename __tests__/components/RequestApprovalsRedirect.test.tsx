import { render } from '@testing-library/react-native';
import RequestApprovalsRedirect from '../../app/mypage/requests';

const mockRedirect = jest.fn();
jest.mock('expo-router', () => ({ Redirect: (props: { href: unknown }) => { mockRedirect(props.href); return null; } }));

it('S17 요청함은 근무표 편집 신청 목록으로 바로 보낸다', () => {
  render(<RequestApprovalsRedirect />);
  expect(mockRedirect).toHaveBeenCalledWith('/schedule-edit?requests=1');
});
