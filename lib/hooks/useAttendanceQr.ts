import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from '../contexts/AuthContext';
import { issueAttendanceQr, registerAttendanceDevice } from '../services/attendance';
import { getMyAttendanceDeviceState } from '../services/attendanceDeviceApproval';
import { createAttendanceQr } from '../utils/attendanceQr';
import { defaultAttendanceHmacSha256 } from '../utils/attendanceHmac';
import { useScopedWriteGuard } from './useScopedWriteGuard';

type Credential = { device_id: string; secret: string; status: 'active' | 'pending' };
/** replaced: 이 휴대폰의 기기가 더 이상 쓰이지 않음(다른 휴대폰으로 바뀜·해제). 이 휴대폰으로 다시 등록할 수 있다.
 * pending: 휴대폰 바꾸기가 관리자 승인을 기다림. declined: 관리자가 승인하지 않음(다시 요청할 수 있다). 질문함 #48
 * superseded: 이 휴대폰의 승인 요청을 다른 휴대폰의 새 요청이 대신함(다시 요청할 수 있다). */
type QrState = 'loading' | 'ready' | 'unregistered' | 'replaced' | 'pending' | 'declined' | 'superseded' | 'error' | 'denied' | 'unknown' | 'rate_limited';
// One short-lived, memory-only QR across S43 remounts; never a credential/query cache.
let recent: { scope: string; qr: string; expiresAt: number; retryAt: number } | null = null;
let issuance: { scope: string; deviceId: string; promise: ReturnType<typeof issueAttendanceQr> } | null = null;
const RATE_LIMIT_WAIT_MS = 45_000; // Current server nonce lifetime; no retry-after field.
/** No credentials in query caches, route params, logs, or AsyncStorage. */
export function useAttendanceQr(employeeId?: string, focused = true) {
  const auth = useAuth();
  const canWrite = useScopedWriteGuard([employeeId]);
  const scope = `${auth.user?.id}:${auth.store?.id}:${employeeId}:${auth.permissionRevision}:${auth.devPreviewMode}`;
  const [now, setNow] = useState(Date.now);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const visible = focused && foreground;
  const visibility = useRef(visible); visibility.current = visible;
  const identity = useRef(scope); identity.current = scope;
  const sequence = useRef(0); const busy = useRef(false); const credential = useRef<Credential | null>(null);
  const [value, setValue] = useState({ scope, state: 'loading' as QrState, qr: '', expiresAt: 0, retryAt: 0 });
  const key = auth.user ? `attendance.device.${auth.user.id}` : '';
  const allowed = !!employeeId && !!auth.user && !!auth.store && auth.devPreviewMode === 'self';
  /** 이 기기 기록만 지운다. 가리키는 값을 먼저 지워, 중간에 실패해도 '비밀값 없는 기록'이 남아 등록이 막히지 않게 한다. */
  const forgetDevice = useCallback(async (deviceId: string) => {
    const pointer = await SecureStore.getItemAsync(key);
    if (pointer && JSON.parse(pointer).device_id === deviceId) await SecureStore.deleteItemAsync(key);
    await SecureStore.deleteItemAsync(`${key}.${deviceId}`);
  }, [key]);
  const refresh = useCallback(async (register = false, replacePending = false) => {
    if (!visibility.current || !allowed || !canWrite() || identity.current !== scope || busy.current) return;
    setNow(Date.now());
    if (recent?.scope === scope) {
      if (recent.retryAt > Date.now()) { setValue({ ...recent, state: 'rate_limited' }); return; }
      if (recent.qr && recent.expiresAt > Date.now() + 15_000) { setValue({ ...recent, state: 'ready' }); return; }
    }
    busy.current = true; const version = ++sequence.current;
    const sameIdentity = () => canWrite() && identity.current === scope && sequence.current === version;
    const current = () => visibility.current && sameIdentity();
    setValue({ scope, state: 'loading', qr: '', expiresAt: 0, retryAt: 0 });
    try {
      if (!credential.current) {
        const stored = await SecureStore.getItemAsync(key);
        if (!current()) return;
        const parsed = stored ? JSON.parse(stored) : null;
        if (parsed?.registration_unknown) { setValue({ scope, state: 'unknown', qr: '', expiresAt: 0, retryAt: 0 }); return; }
        credential.current = parsed as Credential | null;
      }
      if (replacePending && credential.current?.status === 'pending') {
        // 사용자가 직접 누를 때만: 승인 대기·거절로 남은 예전 등록을 버리고 이 휴대폰으로 다시 승인 요청한다(서버가 앞선 대기 요청을 대체, 2026-12-04).
        await forgetDevice(credential.current.device_id);
        if (!sameIdentity()) return;
        credential.current = null;
      }
      if (!credential.current && register) {
        const result = await registerAttendanceDevice({ p_label: '내 휴대폰' });
        // Blur stops QR issuance, but must not lose an already submitted registration.
        if (!sameIdentity()) return;
        if (result.status !== 'success') {
          if (result.status === 'unknown') await SecureStore.setItemAsync(key, JSON.stringify({ registration_unknown: true }), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
          if (current()) setValue({ scope, state: result.status === 'unknown' ? 'unknown' : 'error', qr: '', expiresAt: 0, retryAt: 0 }); return;
        }
        const device = result.data;
        await SecureStore.setItemAsync(`${key}.${device.device_id}`, device.secret, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
        if (!sameIdentity()) { await SecureStore.deleteItemAsync(`${key}.${device.device_id}`); return; }
        await SecureStore.setItemAsync(key, JSON.stringify({ device_id: device.device_id, status: device.status }), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
        if (!sameIdentity()) {
          // Sign-out can race the two keychain writes; remove only this registration.
          const pointer = await SecureStore.getItemAsync(key);
          if (pointer && JSON.parse(pointer).device_id === device.device_id) await SecureStore.deleteItemAsync(key);
          await SecureStore.deleteItemAsync(`${key}.${device.device_id}`);
          return;
        }
        credential.current = device;
      }
      const device = credential.current;
      if (!device) { setValue({ scope, state: 'unregistered', qr: '', expiresAt: 0, retryAt: 0 }); return; }
      const secret = device.secret || await SecureStore.getItemAsync(`${key}.${device.device_id}`);
      if (!current()) return;
      if (!secret) { setValue({ scope, state: 'unregistered', qr: '', expiresAt: 0, retryAt: 0 }); return; }
      // Share only an in-flight issuance for this exact identity, including blur/refocus.
      if (!issuance || issuance.scope !== scope || issuance.deviceId !== device.device_id) {
        issuance = { scope, deviceId: device.device_id, promise: issueAttendanceQr({ p_device_id: device.device_id }) };
      }
      const flight = issuance;
      const result = await Promise.resolve(flight.promise).finally(() => { if (issuance === flight) issuance = null; });
      if (identity.current !== scope || !canWrite()) return;
      if (result.status !== 'success' && result.error.code === 'ATTENDANCE_QR_RATE_LIMIT') {
        recent = { scope, qr: '', expiresAt: 0, retryAt: Date.now() + RATE_LIMIT_WAIT_MS };
        if (current()) setValue({ ...recent, state: 'rate_limited' });
        return;
      }
      if (result.status === 'success') {
        if (device.status === 'pending') {
          // 승인된 뒤 첫 발급: 저장된 상태를 '사용 중'으로 바꿔, 나중에 풀리면 '다른 휴대폰' 안내로 가게 한다.
          await SecureStore.setItemAsync(key, JSON.stringify({ device_id: device.device_id, status: 'active' }), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
          if (identity.current !== scope || !canWrite()) return;
          credential.current = { ...device, status: 'active' };
        }
        const qr = createAttendanceQr({ deviceId: device.device_id, secret, nonce: result.data.nonce }, defaultAttendanceHmacSha256);
        recent = { scope, qr, expiresAt: Date.parse(result.data.expires_at), retryAt: 0 };
        if (current()) setValue({ ...recent, state: 'ready' });
        return;
      }
      if (result.status === 'server_rejected' && result.error.code === 'ATTENDANCE_DEVICE_INACTIVE' && device.status === 'active') {
        // 기기 바꾸기는 승인 없이 바로 쓰므로(2026-12-03) 쓰던 휴대폰은 풀린다. 이 기기 자격정보만 지우고 다시 등록을 안내한다.
        // 승인 대기('pending')로 저장된 등록은 지우지 않는다(SQL 적용 전 서버에서 지우고 다시 등록하는 일이 반복되지 않게).
        await forgetDevice(device.device_id);
        if (!sameIdentity()) return;
        credential.current = null; recent = null;
        if (current()) setValue({ scope, state: 'replaced', qr: '', expiresAt: 0, retryAt: 0 });
        return;
      }
      if (result.status === 'server_rejected' && result.error.code === 'ATTENDANCE_DEVICE_INACTIVE' && device.status === 'pending') {
        // 승인 대기인지, 왜 풀렸는지 서버에 묻는다. 확인하지 못하면 대기로 둔다.
        const mine = await getMyAttendanceDeviceState(device.device_id).catch(() => null);
        if (!current()) return;
        const known = mine?.status === 'success' ? mine.data : 'pending';
        if (known === 'replaced') {
          // 승인 뒤 첫 QR을 받기 전에 다른 휴대폰이 켜졌다: 사용 중이던 기기가 풀린 것과 같게 이 기기 기록만 지운다.
          await forgetDevice(device.device_id);
          if (!sameIdentity()) return;
          credential.current = null; recent = null;
        }
        const next: QrState = known === 'replaced' ? 'replaced' : known === 'superseded' ? 'superseded'
          : known === 'pending' || known === 'active' ? 'pending' : 'declined';
        if (current()) setValue({ scope, state: next, qr: '', expiresAt: 0, retryAt: 0 });
        return;
      }
      if (!current()) return;
      setValue({ scope, state: device.status === 'pending' ? 'pending' : 'error', qr: '', expiresAt: 0, retryAt: 0 });
    } catch { if (current()) setValue({ scope, state: 'error', qr: '', expiresAt: 0, retryAt: 0 }); }
    finally { if (sequence.current === version) busy.current = false; }
  }, [allowed, scope, key, canWrite, forgetDevice]);
  useEffect(() => {
    credential.current = null; busy.current = false;
    if (!allowed || recent?.scope !== scope) recent = null;
    if (!allowed) setValue({ scope, state: 'denied', qr: '', expiresAt: 0, retryAt: 0 });
    return () => { sequence.current++; credential.current = null; busy.current = false; };
  }, [scope, allowed]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', next => {
      visibility.current = focused && next === 'active';
      setForeground(next === 'active');
    });
    return () => listener.remove();
  }, [focused]);
  useEffect(() => {
    if (!visible || !allowed) return;
    void refresh();
  }, [visible, allowed, refresh]);
  useEffect(() => {
    if (!visible || !allowed) return;
    // Exactly one timer for the focused foreground screen, removed on blur/background.
    const timer = setInterval(() => {
      if (!visibility.current) return;
      setNow(Date.now());
      if (value.state === 'rate_limited' && Date.now() >= value.retryAt
        || value.state === 'ready' && Date.now() >= value.expiresAt - 15000) void refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [visible, allowed, refresh, value.state, value.expiresAt, value.retryAt]);
  return { ...(value.scope === scope && allowed && visible ? value : { state: 'denied' as QrState, qr: '', expiresAt: 0, retryAt: 0 }), retrySeconds: Math.max(0, Math.ceil((value.retryAt - now) / 1000)), refresh: () => refresh(), register: () => refresh(true), reRegister: () => refresh(true, true) };
}
