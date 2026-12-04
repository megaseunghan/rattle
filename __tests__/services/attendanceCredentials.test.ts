jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), deleteItemAsync: jest.fn(), setItemAsync: jest.fn(), WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' }));
import * as SecureStore from 'expo-secure-store';
import { claimAttendanceDeviceCredentials, clearAttendanceDeviceCredentials, forgetAttendanceDeviceCredentials, releaseAttendanceDeviceCredentials } from '../../lib/services/attendanceCredentials';
beforeEach(() => jest.resetAllMocks());
it('포인터와 연결된 시크릿만 지우고 매장폰 토큰은 유지한다', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(JSON.stringify({ device_id: 'device' }));
  await clearAttendanceDeviceCredentials('user');
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('attendance.device.user.device');
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('attendance.device.user');
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledTimes(2);
});
it('시크릿 삭제 실패는 로그에 코드만 남기고, 다시 지울 수 있게 포인터를 남긴다', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('{"device_id":"device"}');
  (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('private'));
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(clearAttendanceDeviceCredentials('user')).resolves.toBe(false);
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalledWith('attendance.device.user');
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private');
  warn.mockRestore();
});
it('깨진 포인터도 로그아웃을 막지 않고 제거한다', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('broken');
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(clearAttendanceDeviceCredentials('user')).resolves.toBe(false);
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('attendance.device.user');
  warn.mockRestore();
});

// ── 같은 계정 다시 로그인은 등록 유지, 다른 계정 로그인·탈퇴는 지움(2026-12-04 사용자 결정) ──
describe('휴대폰 하나를 여러 계정이 쓸 때', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => store.get(key) ?? null);
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => { store.set(key, value); });
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => { store.delete(key); });
  });
  const saveDevice = (userId: string, deviceId: string) => {
    store.set(`attendance.device.${userId}`, JSON.stringify({ device_id: deviceId, status: 'active' }));
    store.set(`attendance.device.${userId}.${deviceId}`, `secret-${userId}`);
  };

  it('로그아웃은 쓸 수 있는 등록을 남기고, 같은 계정이 다시 로그인하면 그대로 쓴다', async () => {
    await claimAttendanceDeviceCredentials('staff-a');
    saveDevice('staff-a', 'device-a');
    await releaseAttendanceDeviceCredentials('staff-a');
    await claimAttendanceDeviceCredentials('staff-a');
    expect(store.get('attendance.device.staff-a.device-a')).toBe('secret-staff-a');
    expect(store.get('attendance.device.staff-a')).toContain('device-a');
  });

  it('공용 휴대폰에 다른 직원이 로그인하면 앞 직원의 비밀값을 지운다', async () => {
    await claimAttendanceDeviceCredentials('staff-a');
    saveDevice('staff-a', 'device-a');
    await releaseAttendanceDeviceCredentials('staff-a');
    await claimAttendanceDeviceCredentials('staff-b');
    expect(store.has('attendance.device.staff-a')).toBe(false);
    expect(store.has('attendance.device.staff-a.device-a')).toBe(false);
    expect(JSON.parse(store.get('attendance.deviceOwners')!)).toEqual(['staff-b']);
    // 앞 직원이 다시 로그인해도 지워진 등록은 되살아나지 않는다(새로 등록 → 관리자 승인).
    await claimAttendanceDeviceCredentials('staff-a');
    expect(store.has('attendance.device.staff-a.device-a')).toBe(false);
  });

  it('지우지 못한 계정은 기록에 남겨 다음 로그인 때 다시 지운다', async () => {
    await claimAttendanceDeviceCredentials('staff-a');
    saveDevice('staff-a', 'device-a');
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(claimAttendanceDeviceCredentials('staff-b')).resolves.toBe(false);
    expect(JSON.parse(store.get('attendance.deviceOwners')!)).toEqual(['staff-a', 'staff-b']);
    await expect(claimAttendanceDeviceCredentials('staff-b')).resolves.toBe(true);
    expect(store.has('attendance.device.staff-a.device-a')).toBe(false);
    expect(JSON.parse(store.get('attendance.deviceOwners')!)).toEqual(['staff-b']);
    warn.mockRestore();
  });

  it('로그아웃은 등록 결과를 모르는 기록만 지워 다시 로그인해 새로 시작할 수 있게 한다', async () => {
    store.set('attendance.device.staff-a', JSON.stringify({ registration_unknown: true }));
    await releaseAttendanceDeviceCredentials('staff-a');
    expect(store.has('attendance.device.staff-a')).toBe(false);
  });

  it('탈퇴는 그 계정의 비밀값을 지우고 주인 기록에서도 뺀다', async () => {
    await claimAttendanceDeviceCredentials('staff-a');
    saveDevice('staff-a', 'device-a');
    await forgetAttendanceDeviceCredentials('staff-a');
    expect(store.has('attendance.device.staff-a.device-a')).toBe(false);
    expect(JSON.parse(store.get('attendance.deviceOwners')!)).toEqual([]);
  });

  it('주인 기록을 읽지 못하면 덮어쓰지 않는다(앞 계정을 잃지 않게)', async () => {
    await claimAttendanceDeviceCredentials('staff-a');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));
    await expect(claimAttendanceDeviceCredentials('staff-b')).resolves.toBe(false);
    expect(JSON.parse(store.get('attendance.deviceOwners')!)).toEqual(['staff-a']);
    warn.mockRestore();
  });

  it('등록 결과 불명 기록은 지운 것으로 보고 다음 계정 로그인 때 목록에 남기지 않는다', async () => {
    await claimAttendanceDeviceCredentials('staff-a');
    store.set('attendance.device.staff-a', JSON.stringify({ registration_unknown: true }));
    const warn = jest.spyOn(console, 'warn');
    await expect(claimAttendanceDeviceCredentials('staff-b')).resolves.toBe(true);
    expect(store.has('attendance.device.staff-a')).toBe(false);
    expect(JSON.parse(store.get('attendance.deviceOwners')!)).toEqual(['staff-b']);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('주인 기록이 깨져 있어도 로그인은 막지 않고 새로 기록한다', async () => {
    store.set('attendance.deviceOwners', 'broken');
    await expect(claimAttendanceDeviceCredentials('staff-a')).resolves.toBe(true);
    expect(JSON.parse(store.get('attendance.deviceOwners')!)).toEqual(['staff-a']);
  });
});
