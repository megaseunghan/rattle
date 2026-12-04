import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Enrollment from '../services/attendanceScannerEnrollment';
import type { AttendanceScannerEnrollmentService, AttendanceScannerRegistration } from '../services/attendanceScannerEnrollment';
import type { AttendanceResult } from '../services/attendanceTransport';
import { getAttendanceScannerFailureState, isAttendanceScannerRevoked, type AttendancePunchResult } from '../services/attendanceScanner';
import { attendanceTime } from './attendanceTime';

/** The scanner never receives an app session or an employee credential. */
export interface ScannerUiService extends AttendanceScannerEnrollmentService {
  loadStoredAttendanceScannerRegistration(): Promise<AttendanceScannerRegistration | null>;
  leaveScannerMode: typeof Enrollment.leaveScannerMode;
  scannerStatus(): Promise<AttendanceResult<AttendanceScannerRegistration>>;
  scan(qr: string, previousOutcome?: 'unknown'): Promise<AttendancePunchResult>;
}
const defaultService: ScannerUiService = Enrollment;
/**
 * 매장폰 등록 상태 확인 주기(아키텍처 검토 A4, 2026-12-04). 매장폰은 하루 종일 켜 두므로 15초 주기는
 * 매장 수만큼 서버 요청을 쌓는다. 해제된 매장폰은 출퇴근 기록 때 서버가 토큰을 다시 확인해 거절하므로,
 * 주기 확인은 5분으로 늘리고 앱이 앞으로 올 때와 확인이 오래된 채 스캔할 때만 바로 확인한다.
 */
export const SCANNER_STATUS_INTERVAL_MS = 5 * 60_000;
const waiting = () => ({ state: 'waiting', title: '', body: '', time: '' });
const feedbackStates = ['saved', 'registered', 'scanFailed', 'wrongQr', 'repeatQr', 'unknown', 'revoked'];
export function useAttendanceScanner(service: ScannerUiService = defaultService, onRecognized?: () => void) {
  const mounted = useRef(false), busy = useRef(false);
  const setupState = useRef<'unregistered' | 'revokedSetup' | null>(null);
  const registration = useRef<AttendanceScannerRegistration | null>(null);
  /** 마지막으로 서버가 등록 상태에 답한 시각(성공·해제). 실패하면 바꾸지 않아 다음 스캔 전에 다시 확인한다. */
  const statusCheckedAt = useRef(0);
  // Memory only. Resolving B or replacing a revoked scanner must never erase A.
  const unresolved = useRef(new Map<string, number>());
  const uncertainPairings = useRef(new Set<string>());
  const pairingUnknown = useRef(false);
  const [unresolvedCount, setUnresolvedCount] = useState(0);
  const [state, setState] = useState({ state: 'loading', title: '', body: '', time: '' });
  const holdingResult = useRef(false);
  useLayoutEffect(() => {
    holdingResult.current = feedbackStates.includes(state.state);
  }, [state]);
  function present(notice: typeof state) {
    holdingResult.current = feedbackStates.includes(notice.state);
    setState(notice);
  }
  const processed = useRef(new Map<string, 'seen' | 'saved'>());
  const visibleQr = useRef({ qr: '', lastSeen: 0, warned: false, recognized: false });
  const revoked = useCallback(() => {
    setupState.current = 'revokedSetup';
    registration.current = null;
    pairingUnknown.current = false;
    holdingResult.current = true;
    setState({ state: 'revoked', title: '등록이 해제됐어요', body: '사장님이나 점장님 앱의 새 등록 QR을 찍어주세요', time: '' });
  }, []);
  const registered = useCallback((saved: AttendanceScannerRegistration) => {
    setupState.current = null;
    registration.current = saved;
    pairingUnknown.current = false;
    holdingResult.current = true;
    setState({ state: 'registered', title: '매장폰을 등록했어요', body: '이제 직원 QR을 스캔해주세요', time: '' });
  }, []);
  const remember = (qr: string) => {
    if (!unresolved.current.has(qr)) unresolved.current.set(qr, Date.now());
    setUnresolvedCount(unresolved.current.size);
  };
  const showUnknown = () => present({ state: 'unknown', title: '저장됐는지 확인하고 있어요', body: '확인을 누른 뒤 같은 QR로 다시 확인해주세요\n\n다음 직원도 스캔할 수 있어요', time: '' });
  const refresh = useCallback(async () => {
    if (!mounted.current || busy.current) return;
    busy.current = true;
    try {
      const saved = await service.loadStoredAttendanceScannerRegistration();
      if (!mounted.current) return;
      if (!saved) {
        setupState.current = 'unregistered';
        registration.current = null;
        if (holdingResult.current) return;
        setState({ state: pairingUnknown.current ? 'unknownSetup' : 'unregistered', title: pairingUnknown.current ? '등록됐는지 확인하고 있어요' : '매장폰 등록이 필요해요', body: pairingUnknown.current ? '사장님이나 점장님 앱 › 더보기 › 매장폰 목록을 확인해 주세요. 없으면 새 등록 QR을 받아 주세요' : '사장님이나 점장님 앱 › 더보기 › 매장폰에서 등록 QR을 열고, 이 휴대폰 카메라로 찍어 주세요', time: '' });
        return;
      }
      const status = await service.scannerStatus();
      if (!mounted.current) return;
      if (isAttendanceScannerRevoked(status) || status.status === 'success') statusCheckedAt.current = Date.now();
      if (isAttendanceScannerRevoked(status)) revoked();
      else if (status.status === 'success') {
        if (pairingUnknown.current) registered(saved);
        else {
          setupState.current = null;
          registration.current = saved;
          setState(old => feedbackStates.includes(old.state) ? old : waiting());
        }
      } else setState(old => old.state === 'unknownSetup' || feedbackStates.includes(old.state) ? old : { state: 'error', title: '매장폰을 확인하지 못했어요', body: '인터넷 연결을 확인한 뒤 다시 시도해주세요', time: '' });
    } catch { if (mounted.current) setState(old => old.state === 'unknownSetup' || feedbackStates.includes(old.state) ? old : { state: 'error', title: '매장폰을 확인하지 못했어요', body: '인터넷 연결을 확인한 뒤 다시 시도해주세요', time: '' }); }
    finally { busy.current = false; }
  }, [service, revoked, registered]);
  useEffect(() => {
    mounted.current = true; void refresh();
    const listener = AppState.addEventListener('change', next => { if (next === 'active') void refresh(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active' && registration.current) void refresh(); }, SCANNER_STATUS_INTERVAL_MS);
    return () => { mounted.current = false; registration.current = null; unresolved.current.clear(); clearInterval(timer); listener.remove(); };
  }, [refresh]);
  const scan = useCallback(async (qr: string) => {
    const now = Date.now();
    const visible = visibleQr.current;
    // Expo throttles identical detections for 500 ms. Only a new presentation rearms its warning.
    if (visible.qr !== qr || now - visible.lastSeen >= 1200) {
      visible.qr = qr;
      visible.warned = false;
      visible.recognized = false;
    }
    visible.lastSeen = now;
    if (holdingResult.current || !mounted.current || busy.current || pairingUnknown.current || AppState.currentState !== 'active') return;
    const isPunch = !!registration.current;
    // A registration QR can explain its purpose once in each mode, without a second exchange.
    const key = (isPunch ? 'registered:' : 'setup:') + qr;
    const previous = processed.current.get(key);
    const pairingQr = qr.startsWith('rattle-scanner:v1.');
    const recognize = () => {
      if (visible.recognized) return;
      visible.recognized = true;
      onRecognized?.();
    };
    if ((isPunch && pairingQr) || (previous && (isPunch || pairingQr))) {
      if (visible.warned) return;
      recognize();
      visible.warned = true;
      if (!isPunch) {
        present({ state: 'repeatQr', title: '새 등록 QR이 필요해요', body: '사장님이나 점장님 앱에서 새 등록 QR을 열어주세요', time: '' });
        return;
      }
      const title = pairingQr ? '이미 등록된 매장폰이에요'
        : previous === 'saved' ? '이미 기록한 QR이에요' : '새 출퇴근 QR이 필요해요';
      const body = pairingQr ? '직원 휴대폰의 출퇴근 QR을 보여주세요' : '직원 휴대폰에서 새 QR을 보여주세요';
      present({ state: 'repeatQr', title, body, time: '' });
      return;
    }
    if (previous) return;
    // 주기 확인이 밀렸으면(타이머가 멈춘 채 오래 켜 둔 경우 등) 출퇴근 기록 직전에 등록 상태를 먼저 확인한다.
    if (isPunch && Date.now() - statusCheckedAt.current >= SCANNER_STATUS_INTERVAL_MS) {
      await refresh();
      if (!mounted.current || !registration.current || holdingResult.current) return;
    }
    recognize();
    processed.current.set(key, 'seen');
    busy.current = true;
    try {
      if (!isPunch && qr.startsWith('rattle-punch:v1.')) {
        present({ state: 'wrongQr', title: '먼저 매장폰을 등록해주세요', body: '사장님이나 점장님 앱 › 더보기 › 매장폰에서 등록 QR을 열고, 이 휴대폰 카메라로 찍어 주세요', time: '' });
        return;
      }
      if (!isPunch) {
        // Explicit recovery accepts a new QR, never re-exchanges an uncertain one.
        if (uncertainPairings.current.has(qr)) {
          present({ state: 'scanFailed', title: '새 등록 QR을 보여주세요', body: '이전 QR은 다시 사용할 수 없어요. 사장님이나 점장님 앱에서 새 QR을 받아주세요', time: '' }); return;
        }
        present({ state: 'pairing', title: '매장폰 등록을 확인하고 있어요', body: '', time: '' });
        const result = await service.exchangeAndStoreAttendanceScannerPairingQr({ qr });
        if (!mounted.current) return;
        if (result.status === 'success') registered(result.data);
        else {
          pairingUnknown.current = result.status === 'unknown';
          if (pairingUnknown.current) uncertainPairings.current.add(qr);
          present({ state: pairingUnknown.current ? 'unknownSetup' : 'scanFailed', title: pairingUnknown.current ? '등록됐는지 확인하고 있어요' : '등록 QR을 확인하지 못했어요', body: pairingUnknown.current ? '사장님이나 점장님 앱 › 더보기 › 매장폰 목록을 확인해 주세요. 없으면 새 등록 QR을 받아 주세요' : '사장님이나 점장님 앱에서 등록 QR을 새로 열어주세요', time: '' });
        }
        return;
      }
      present({ state: 'processing', title: '출퇴근 기록을 확인하고 있어요', body: '', time: '' });
      const previousUnknown = unresolved.current.has(qr);
      const result = await service.scan(qr, previousUnknown ? 'unknown' : undefined);
      if (!mounted.current) return;
      if (result.status === 'saved') {
        processed.current.set(key, 'saved');
        unresolved.current.delete(qr); setUnresolvedCount(unresolved.current.size);
        present({ state: 'saved', title: `${result.data.employee_name}님, ${result.data.kind === 'clock_in' ? '출근했어요' : '퇴근했어요'}`, body: result.data.duplicate ? '이미 기록된 시각이에요' : '', time: attendanceTime(result.data.punched_at) });
      } else if (isAttendanceScannerRevoked(result) || getAttendanceScannerFailureState(result).revoked) {
        if (previousUnknown || getAttendanceScannerFailureState(result).outcomeUnknown) remember(qr);
        revoked();
      }
      else if (previousUnknown || result.status === 'unknown') { remember(qr); showUnknown(); }
      else present({ state: 'scanFailed', title: result.error.code === 'ATTENDANCE_QR_EXPIRED' ? '출퇴근 QR이 만료됐어요' : '출퇴근 QR을 확인하지 못했어요', body: '직원 휴대폰에서 출퇴근 QR을 새로 고친 뒤 다시 스캔해주세요', time: '' });
    } catch {
      if (!mounted.current) return;
      if (isPunch) { remember(qr); showUnknown(); }
      else {
        uncertainPairings.current.add(qr); pairingUnknown.current = true;
        present({ state: 'unknownSetup', title: '등록됐는지 확인하고 있어요', body: '사장님이나 점장님 앱 › 더보기 › 매장폰 목록을 확인해 주세요. 없으면 새 등록 QR을 받아 주세요', time: '' });
      }
    } finally {
      if (unresolved.current.has(qr) || pairingUnknown.current) processed.current.delete(key);
      busy.current = false;
    }
  }, [service, revoked, registered, onRecognized]);
  /** Called only after the operator confirms the manager checked/revoked the old registration. */
  const confirmRegistrationRecovery = useCallback(async () => {
    if (!mounted.current || busy.current || !pairingUnknown.current) return;
    busy.current = true;
    try {
      const saved = await service.loadStoredAttendanceScannerRegistration();
      if (!mounted.current) return;
      if (saved) {
        const status = await service.scannerStatus();
        if (!mounted.current) return;
        if (isAttendanceScannerRevoked(status)) revoked();
        else if (status.status === 'success') registered(saved);
        else setState({ state: 'unknownSetup', title: '등록됐는지 확인하고 있어요', body: '지금은 등록 상태를 불러올 수 없어요. 잠시 후 다시 확인해주세요', time: '' });
        return;
      }
      pairingUnknown.current = false;
      setupState.current = 'unregistered';
      setState({ state: 'unregistered', title: '새 등록 QR을 찍어주세요', body: '사장님이나 점장님 앱에서 새로 받은 QR을 보여주세요', time: '' });
    } catch { if (mounted.current) setState({ state: 'unknownSetup', title: '등록됐는지 확인하고 있어요', body: '등록 상태를 불러오지 못했어요. 잠시 후 다시 확인해주세요', time: '' }); }
    finally { busy.current = false; }
  }, [service, revoked, registered]);
  const canLeave = ['unregistered', 'revoked', 'revokedSetup'].includes(state.state);
  const leave = async (onLeft: () => void) => {
    if (busy.current || !mounted.current || !canLeave) return;
    busy.current = true;
    setState({ state: 'leaving', title: '등록 상태를 확인하고 있어요', body: '', time: '' });
    try {
      const outcome = await service.leaveScannerMode();
      if (!mounted.current) return;
      if (outcome === 'left') {
        onLeft();
        // Keep QR input locked until the launch gate switches branches.
        return;
      }
      if (outcome === 'active') {
        setupState.current = null;
        setState({ state: 'error', title: '등록된 매장폰이에요', body: '매장폰 상태를 다시 확인해주세요', time: '' });
        busy.current = false;
        return;
      }
    } catch {
      // Storage or navigation failure leaves the operator on the scanner for retry.
    }
    if (mounted.current) setState({ ...state, body: '확인하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해주세요' });
    busy.current = false;
  };
  const clearNotice = useCallback(() => {
    holdingResult.current = false;
    const setup = setupState.current;
    setState(old => {
      if (!feedbackStates.includes(old.state)) return old;
      if (!setup) return waiting();
      return { state: setup, title: '매장폰 등록 QR을 찍어주세요', body: '', time: '' };
    });
  }, []);
  return { ...state, canLeave, leave, notice: state, needsConfirmation: feedbackStates.includes(state.state), scan, refresh, clearNotice, confirmRegistrationRecovery, unresolvedCount, ready: !!registration.current,
    canScan: !['loading', 'processing', 'pairing', 'leaving', 'unknownSetup'].includes(state.state) };
}
