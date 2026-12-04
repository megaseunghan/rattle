import * as SecureStore from 'expo-secure-store';

/**
 * 직원 출퇴근 휴대폰 비밀값(SecureStore, 사용자별 키 `attendance.device.<userId>`)의 수명.
 * - 로그아웃: 같은 계정이 다시 로그인하면 그대로 쓰도록 남긴다(2026-12-04 사용자 결정). 비밀값 없는 기록(등록 결과 불명·깨진 기록)만 지운다.
 * - 다른 계정 로그인: 이 휴대폰에 남은 다른 계정의 비밀값을 지운다(남의 등록을 쓰지 않게).
 * - 탈퇴: 지운다.
 * 서버도 QR 발급 때 기기 주인과 로그인한 사람이 같은지 본다(issue_attendance_qr). 매장폰 토큰은 별도 수명이며 여기서 지우지 않는다.
 */
const OWNERS_KEY = 'attendance.deviceOwners';
const SAFE_ID = /^[a-zA-Z0-9-]+$/;
const keyFor = (userId: string) => `attendance.device.${userId}`;
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/**
 * 이 사용자 비밀값과 가리키는 기록을 지운다. 비밀값을 지우지 못하면 가리키는 기록을 남겨 다음에 다시 지울 수 있게 한다
 * (기록부터 지우면 비밀값 위치를 잃는다). 깨진 기록은 지운다.
 */
export async function clearAttendanceDeviceCredentials(userId: string): Promise<boolean> {
  if (!userId) return true;
  const key = keyFor(userId);
  let cleared = true;
  try {
    const raw = await SecureStore.getItemAsync(key);
    let deviceId: unknown;
    try { deviceId = raw ? (JSON.parse(raw) as { device_id?: unknown } | null)?.device_id : undefined; } catch { deviceId = undefined; }
    if (typeof deviceId === 'string' && SAFE_ID.test(deviceId)) {
      try { await SecureStore.deleteItemAsync(`${key}.${deviceId}`); }
      catch { console.warn('[Attendance] DEVICE_CREDENTIAL_CLEANUP_FAILED'); return false; }
    } else if (raw && !isRegistrationUnknown(raw)) cleared = false;
  } catch { cleared = false; }
  try { await SecureStore.deleteItemAsync(key); }
  catch { cleared = false; }
  if (!cleared) console.warn('[Attendance] DEVICE_CREDENTIAL_CLEANUP_FAILED');
  return cleared;
}

/** 로그아웃: 쓸 수 있는 등록(기기 ID가 있는 기록)은 남기고, 등록 결과 불명·깨진 기록만 지운다(다시 로그인해 새로 시작할 수 있게). */
export async function releaseAttendanceDeviceCredentials(userId: string): Promise<boolean> {
  if (!userId) return true;
  try {
    const raw = await SecureStore.getItemAsync(keyFor(userId));
    if (!raw) return true;
    let deviceId: unknown;
    try { deviceId = (JSON.parse(raw) as { device_id?: unknown } | null)?.device_id; } catch { deviceId = undefined; }
    if (typeof deviceId === 'string' && SAFE_ID.test(deviceId)) return true;
    await SecureStore.deleteItemAsync(keyFor(userId));
    return true;
  } catch {
    console.warn('[Attendance] DEVICE_CREDENTIAL_RELEASE_FAILED');
    return false;
  }
}

function isRegistrationUnknown(raw: string): boolean {
  try { return (JSON.parse(raw) as { registration_unknown?: unknown } | null)?.registration_unknown === true; } catch { return false; }
}

/** 이 휴대폰을 쓴 계정 목록. 읽기 자체가 실패하면 null(덮어쓰면 앞 계정을 잃으므로), 깨진 값은 빈 목록. */
async function readOwners(): Promise<string[] | null> {
  let raw: string | null;
  try { raw = await SecureStore.getItemAsync(OWNERS_KEY); } catch { return null; }
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && SAFE_ID.test(id)) : [];
  } catch { return []; }
}

// 기록 읽기·쓰기가 겹치지 않게 한 줄로 세운다(로그인 이벤트가 연달아 와도 앞의 정리가 끝난 뒤 다음을 본다).
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

/**
 * 로그인한 계정을 이 휴대폰 비밀값의 주인으로 기록하고, 남아 있던 다른 계정의 비밀값을 지운다.
 * 지우지 못한 계정은 기록에 남겨 다음 로그인 때 다시 지운다. 실패해도 로그인은 막지 않는다(키가 사용자별이라 다른 계정이 읽지 못한다).
 */
export function claimAttendanceDeviceCredentials(userId: string): Promise<boolean> {
  return serial(async () => {
    if (!userId || !SAFE_ID.test(userId)) return false;
    const owners = await readOwners();
    if (!owners) { console.warn('[Attendance] DEVICE_OWNER_RECORD_FAILED'); return false; }
    const remaining: string[] = [];
    for (const other of owners) {
      if (other === userId || remaining.includes(other)) continue;
      if (!await clearAttendanceDeviceCredentials(other)) remaining.push(other);
    }
    const next = [...remaining, userId];
    if (JSON.stringify(next) === JSON.stringify(owners)) return true;
    try { await SecureStore.setItemAsync(OWNERS_KEY, JSON.stringify(next), secureOptions); }
    catch { console.warn('[Attendance] DEVICE_OWNER_RECORD_FAILED'); return false; }
    return remaining.length === 0;
  });
}

/** 탈퇴: 이 계정의 비밀값을 지우고 주인 기록에서도 뺀다. */
export function forgetAttendanceDeviceCredentials(userId: string): Promise<boolean> {
  return serial(async () => {
    if (!userId) return true;
    const cleared = await clearAttendanceDeviceCredentials(userId);
    if (!cleared) return false;
    const owners = await readOwners();
    if (!owners || !owners.includes(userId)) return !!owners;
    try { await SecureStore.setItemAsync(OWNERS_KEY, JSON.stringify(owners.filter(id => id !== userId)), secureOptions); }
    catch { console.warn('[Attendance] DEVICE_OWNER_RECORD_FAILED'); return false; }
    return true;
  });
}
