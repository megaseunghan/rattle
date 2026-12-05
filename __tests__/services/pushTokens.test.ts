jest.mock('../../lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
import { supabase } from '../../lib/supabase';
import { registerPushToken, unregisterPushToken } from '../../lib/services/pushTokens';

const rpc = supabase.rpc as jest.Mock;
const TOKEN = 'ExponentPushToken[abc]';
beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: null, error: null }); });

it('토큰 등록은 토큰과 플랫폼을 register_push_token에 넘긴다', async () => {
  await registerPushToken(TOKEN, 'android');
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith('register_push_token', { p_token: TOKEN, p_platform: 'android' });
});

it('토큰 해제는 토큰만 unregister_push_token에 넘긴다', async () => {
  await unregisterPushToken(TOKEN);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith('unregister_push_token', { p_token: TOKEN });
});

it('서버가 거절하면 등록과 해제 모두 오류를 던진다', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'PUSH_TOKEN_INVALID' } });
  await expect(registerPushToken('bad', 'ios')).rejects.toThrow('PUSH_TOKEN_INVALID');
  rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'PUSH_AUTH_REQUIRED' } });
  await expect(unregisterPushToken(TOKEN)).rejects.toThrow('PUSH_AUTH_REQUIRED');
});
