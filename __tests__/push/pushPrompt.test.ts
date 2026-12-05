const mockPermission = jest.fn();
let mockStoreFails = false;
const mockStored = new Map<string, string>();
jest.mock('../../lib/push/pushNotifications', () => ({ getPushPermission: () => mockPermission() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => { if (mockStoreFails) throw new Error('keychain'); return mockStored.get(key) ?? null; },
  setItemAsync: async (key: string, value: string) => { if (mockStoreFails) throw new Error('keychain'); mockStored.set(key, value); },
}));
import { dismissPushPrompt, shouldShowPushPrompt } from '../../lib/push/pushPrompt';

const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
beforeEach(() => { mockStored.clear(); mockStoreFails = false; mockPermission.mockReset().mockResolvedValue('undetermined'); });

it('권한이 아직 정해지지 않았을 때만 안내 카드를 보여 준다', async () => {
  expect(await shouldShowPushPrompt(USER_A)).toBe(true);
  for (const permission of ['granted', 'denied', 'unavailable']) {
    mockPermission.mockResolvedValue(permission);
    expect(await shouldShowPushPrompt(USER_A)).toBe(false);
  }
});

it("'나중에'를 누른 계정에는 다시 띄우지 않고, 다른 계정에는 따로 보여 준다", async () => {
  await dismissPushPrompt(USER_A);
  expect(await shouldShowPushPrompt(USER_A)).toBe(false);
  expect(await shouldShowPushPrompt(USER_B)).toBe(true);
  expect([...mockStored.keys()]).toEqual([`push.prompt.later.${USER_A}`]);
});

it('기기 저장소 키로 쓸 수 없는 계정 값이면 띄우지 않고 저장하지도 않는다', async () => {
  expect(await shouldShowPushPrompt('')).toBe(false);
  expect(await shouldShowPushPrompt('a/b')).toBe(false);
  await dismissPushPrompt('a/b');
  expect(mockStored.size).toBe(0);
});

it('권한 조회나 기기 저장소가 실패해도 던지지 않고 띄우지 않는다', async () => {
  mockStoreFails = true;
  await expect(shouldShowPushPrompt(USER_A)).resolves.toBe(false);
  await expect(dismissPushPrompt(USER_A)).resolves.toBeUndefined();
  mockStoreFails = false;
  mockPermission.mockRejectedValue(new Error('native'));
  await expect(shouldShowPushPrompt(USER_A)).resolves.toBe(false);
});
