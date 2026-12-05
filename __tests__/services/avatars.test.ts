import { AVATAR_BUCKET, avatarPath, getAvatarSources, removeMyAvatar, uploadMyAvatar } from '../../lib/services/avatars';

const mockRpc = jest.fn();
const mockSign = jest.fn();
const mockUpload = jest.fn();
const mockRemove = jest.fn();
const mockFromBucket = jest.fn((_bucket: string) => ({ createSignedUrls: mockSign, upload: mockUpload, remove: mockRemove }));
jest.mock('../../lib/supabase', () => ({ supabase: {
  rpc: (...args: unknown[]) => mockRpc(...args),
  storage: { from: (bucket: string) => mockFromBucket(bucket) },
} }));

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';
const signedFor = (paths: string[]) => ({ data: paths.map(path => ({ path, signedUrl: `https://signed/${path}?t=1`, error: null })), error: null });

beforeEach(() => {
  jest.clearAllMocks();
  mockRpc.mockResolvedValue({ data: [], error: null });
  mockSign.mockImplementation((paths: string[]) => Promise.resolve(signedFor(paths)));
  mockUpload.mockResolvedValue({ data: {}, error: null });
  mockRemove.mockResolvedValue({ data: [], error: null });
});

test('경로는 버킷 맨 위 소문자 ID.jpg다', () => {
  expect(AVATAR_BUCKET).toBe('avatars');
  expect(avatarPath('ABCDEF00-1111-4111-8111-111111111111')).toBe('abcdef00-1111-4111-8111-111111111111.jpg');
});

test('사진 있는 사람만 버전을 받아 서명 주소를 한 번에 받고, 버전으로 cacheKey를 만든다', async () => {
  mockRpc.mockResolvedValue({ data: [{ user_id: ID_A, version: 3 }], error: null });
  const sources = await getAvatarSources([ID_A, ID_B, null, undefined, '', ID_A.toUpperCase()]);
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledWith('get_user_avatars', { p_user_ids: [ID_A, ID_B] });
  expect(mockFromBucket).toHaveBeenCalledWith('avatars');
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockSign).toHaveBeenCalledWith([`${ID_A}.jpg`], 3600);
  expect(sources).toEqual({ [ID_A]: { uri: `https://signed/${ID_A}.jpg?t=1`, cacheKey: `avatar:${ID_A}:3` } });
});

test('아무도 없거나 사진 있는 사람이 없으면 서명 주소를 받지 않는다', async () => {
  expect(await getAvatarSources([null, ''])).toEqual({});
  expect(mockRpc).not.toHaveBeenCalled();
  expect(await getAvatarSources([ID_A])).toEqual({});
  expect(mockSign).not.toHaveBeenCalled();
});

test('서명 주소를 못 받은 사람은 빠진다', async () => {
  mockRpc.mockResolvedValue({ data: [{ user_id: ID_A, version: 1 }, { user_id: ID_B, version: 2 }], error: null });
  mockSign.mockResolvedValue({ data: [
    { path: `${ID_A}.jpg`, signedUrl: 'https://signed/a', error: null },
    { path: `${ID_B}.jpg`, signedUrl: null, error: 'Object not found' },
  ], error: null });
  expect(Object.keys(await getAvatarSources([ID_A, ID_B]))).toEqual([ID_A]);
});

test('200명이 넘으면 200명씩 나눠 받는다', async () => {
  const ids = Array.from({ length: 450 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`);
  await getAvatarSources(ids);
  expect(mockRpc).toHaveBeenCalledTimes(3);
  const sizes = mockRpc.mock.calls.map(call => (call[1] as { p_user_ids: string[] }).p_user_ids.length);
  expect(sizes).toEqual([200, 200, 50]);
});

test('조회 오류는 그대로 던진다(사진 없음으로 꾸미지 않는다)', async () => {
  const error = { message: 'AVATAR_INVALID' };
  mockRpc.mockResolvedValue({ data: null, error });
  await expect(getAvatarSources([ID_A])).rejects.toBe(error);
  mockRpc.mockResolvedValue({ data: [{ user_id: ID_A, version: 1 }], error: null });
  const signError = { message: 'offline' };
  mockSign.mockResolvedValue({ data: null, error: signError });
  await expect(getAvatarSources([ID_A])).rejects.toBe(signError);
});

test('올리기는 내 경로에 덮어쓰기로 파일을 올린 뒤 버전을 올리고 새 버전을 돌려준다', async () => {
  const order: string[] = [];
  mockUpload.mockImplementation(() => { order.push('upload'); return Promise.resolve({ data: {}, error: null }); });
  mockRpc.mockImplementation((name: string) => { order.push(name); return Promise.resolve({ data: 4, error: null }); });
  const bytes = new ArrayBuffer(8);
  expect(await uploadMyAvatar(ID_A, bytes)).toBe(4);
  expect(mockUpload).toHaveBeenCalledWith(`${ID_A}.jpg`, bytes, { contentType: 'image/jpeg', upsert: true });
  expect(mockRpc).toHaveBeenCalledWith('set_my_avatar', undefined);
  expect(order).toEqual(['upload', 'set_my_avatar']);
});

test('버전 올리기가 한 번 실패하면 다시 해 본다(파일은 이미 바뀌었다)', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } }).mockResolvedValueOnce({ data: 9, error: null });
  expect(await uploadMyAvatar(ID_A, new ArrayBuffer(1))).toBe(9);
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledTimes(2);
});

test('버전 올리기가 두 번 다 실패하면 던진다', async () => {
  const error = { message: 'offline' };
  mockRpc.mockResolvedValue({ data: null, error });
  await expect(uploadMyAvatar(ID_A, new ArrayBuffer(1))).rejects.toBe(error);
  expect(mockRpc).toHaveBeenCalledTimes(2);
});

test('파일을 못 올리면 버전을 올리지 않는다', async () => {
  const error = { message: 'new row violates row-level security policy' };
  mockUpload.mockResolvedValue({ data: null, error });
  await expect(uploadMyAvatar(ID_A, new ArrayBuffer(1))).rejects.toBe(error);
  expect(mockRpc).not.toHaveBeenCalled();
});

test('지우기는 파일을 먼저 지우고 기록을 지운다', async () => {
  const order: string[] = [];
  mockRemove.mockImplementation(() => { order.push('remove'); return Promise.resolve({ data: [], error: null }); });
  mockRpc.mockImplementation((name: string) => { order.push(name); return Promise.resolve({ data: null, error: null }); });
  await removeMyAvatar(ID_A);
  expect(mockRemove).toHaveBeenCalledWith([`${ID_A}.jpg`]);
  expect(order).toEqual(['remove', 'clear_my_avatar']);
});

test('파일을 못 지우면 기록을 지우지 않고 던진다', async () => {
  const error = { message: 'offline' };
  mockRemove.mockResolvedValue({ data: null, error });
  await expect(removeMyAvatar(ID_A)).rejects.toBe(error);
  expect(mockRpc).not.toHaveBeenCalled();
});
