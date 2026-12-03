import { updateUserProfileField } from '../../lib/services/profile';

const mockUpdateUser = jest.fn(), mockMemberUpdate = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: {
  auth: { updateUser: (...a: unknown[]) => mockUpdateUser(...a) },
  from: () => ({ update: (patch: unknown) => { mockMemberUpdate(patch); return { eq: async () => ({ error: null }) }; } }),
} }));
beforeEach(() => { jest.clearAllMocks(); mockUpdateUser.mockResolvedValue({ data: { user: { id: 'u' } }, error: null }); });

it('이름만 저장하면 휴대폰 번호 키를 보내지 않는다', async () => {
  await updateUserProfileField('name', ' 새 이름 ');
  expect(mockUpdateUser).toHaveBeenCalledWith({ data: { full_name: '새 이름' } });
  expect(mockMemberUpdate).toHaveBeenCalledWith({ applicant_name: '새 이름' });
});
it('휴대폰 번호만 저장하면 이름 키를 보내지 않고 숫자만 저장한다', async () => {
  await updateUserProfileField('phone', '010-9876-5432');
  expect(mockUpdateUser).toHaveBeenCalledWith({ data: { phone: '01098765432' } });
  expect(mockMemberUpdate).toHaveBeenCalledWith({ phone: '01098765432' });
});
it('빈 번호는 지우기(null)로 저장한다', async () => {
  await updateUserProfileField('phone', '');
  expect(mockUpdateUser).toHaveBeenCalledWith({ data: { phone: null } });
});
it('빈 이름은 서버에 보내지 않는다', async () => {
  await expect(updateUserProfileField('name', '  ')).rejects.toThrow('이름을 적어 주세요.');
  expect(mockUpdateUser).not.toHaveBeenCalled();
});
