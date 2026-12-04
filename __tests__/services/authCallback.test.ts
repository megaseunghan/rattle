import { completeAuthCallback } from '../../lib/services/authCallback';
import { supabase } from '../../lib/supabase';
jest.mock('../../lib/supabase', () => ({ supabase: { auth: { exchangeCodeForSession: jest.fn(), setSession: jest.fn() } } }));
const exchange = supabase.auth.exchangeCodeForSession as jest.Mock;
const session = supabase.auth.setSession as jest.Mock;
beforeEach(() => { jest.clearAllMocks(); exchange.mockResolvedValue({ error: null }); session.mockResolvedValue({ error: null }); });
it('extracts a PKCE code and deduplicates browser/deep-link completion', async () => {
  const url = 'rattle:///?code=once';
  await Promise.all([completeAuthCallback(url, 'rattle:///'), completeAuthCallback(url, 'rattle:///')]);
  expect(exchange).toHaveBeenCalledTimes(1);
  expect(exchange).toHaveBeenCalledWith('once');
});
it('ignores token links so a shared deep link cannot swap the signed-in account (security #2)', async () => {
  // 보안 검토 재현 주소: 주소 검사는 통과하지만 세션을 바꾸면 안 된다.
  await expect(completeAuthCallback('rattle:///#access_token=attacker-access&refresh_token=attacker-refresh', 'rattle:///')).resolves.toBe(false);
  await expect(completeAuthCallback('rattle:///?access_token=attacker-access&refresh_token=attacker-refresh', 'rattle:///')).resolves.toBe(false);
  await expect(completeAuthCallback('rattle://#access_token=attacker-access&refresh_token=attacker-refresh', 'rattle://')).resolves.toBe(false);
  expect(session).not.toHaveBeenCalled();
  expect(exchange).not.toHaveBeenCalled();
});
it('uses only the PKCE code when a link carries both a code and tokens', async () => {
  await completeAuthCallback('rattle:///?code=mixed#access_token=attacker-access&refresh_token=attacker-refresh', 'rattle:///');
  expect(exchange).toHaveBeenCalledWith('mixed');
  expect(session).not.toHaveBeenCalled();
});
it('ignores unrelated routes and foreign origins', async () => {
  expect(await completeAuthCallback('https://evil.example/?code=x', 'rattle:///')).toBe(false);
  expect(await completeAuthCallback('rattle:///orders?code=x', 'rattle:///')).toBe(false);
  expect(exchange).not.toHaveBeenCalled();
});
it('reports provider denial without attempting a session exchange', async () => {
  await expect(completeAuthCallback('rattle:///?error=access_denied', 'rattle:///')).rejects.toThrow();
  expect(exchange).not.toHaveBeenCalled();
});
it('allows retry after failed exchange', async () => {
  exchange.mockResolvedValueOnce({ error: new Error('network') });
  await expect(completeAuthCallback('rattle:///?code=retry', 'rattle:///')).rejects.toThrow('network');
  await expect(completeAuthCallback('rattle:///?code=retry', 'rattle:///')).resolves.toBe(true);
  expect(exchange).toHaveBeenCalledTimes(2);
});
