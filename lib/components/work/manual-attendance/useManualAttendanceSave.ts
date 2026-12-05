/**
 * 관리자 출퇴근 기록 저장 흐름. v2(record_manual_attendance_v2)로 보내고 결과를 세 갈래로 나눈다.
 * - applied: 다음 단계로(마지막이면 끝).
 * - confirm_required: 정산을 마친 달 급여가 줄어 아무것도 바뀌지 않았다 → 확인 요청 화면(O9). 보내기는 같은 단계를 p_send_confirm=true로.
 * - not_ready: 서버에 v2가 없다 → 예전 v1 함수로 그대로 저장한다(정정 승인 useCorrectionReviewV2와 같은 방식).
 * 결과를 모르면 다시 보내지 않는다. day 모드에서 출근만 되고 퇴근이 실패하면 되돌리지 않고 퇴근만 다시 넣게 한다.
 */
import { useCallback, useRef, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useAttendanceChangeV2 } from '../../../hooks/usePayReductions';
import { useScopedWriteGuard } from '../../../hooks/useScopedWriteGuard';
import { recordManualAttendance } from '../../../services/attendance';
import type { ChangeAmounts } from '../store/payReductionText';
import type { ConfirmStatus } from '../store/PayReductionConfirm';
import { manualFailureText, MANUAL_PARTIAL_TEXT, MANUAL_UNKNOWN_TEXT, type ManualStep } from './manualAttendanceValues';

type StepOutcome =
  | { kind: 'applied' }
  | { kind: 'confirm'; amounts: ChangeAmounts; workDate: string | null }
  | { kind: 'sent' }
  | { kind: 'unknown' }
  | { kind: 'failed'; message: string };

export interface ConfirmState { step: ManualStep; amounts: ChangeAmounts; workDate: string | null; status: ConfirmStatus }
export type SavePhase = 'edit' | 'saving' | 'unknown' | 'confirm' | 'done';
export interface ManualSaveState {
  phase: SavePhase;
  /** 시트 안 안내(실패·결과 모름·일부 저장) */
  message: string | null;
  confirm: ConfirmState | null;
  /** day 모드에서 출근만 넣었을 때 그 출근 시각(ISO). 이후 퇴근만 넣는다. */
  savedClockInAt: string | null;
}
const EMPTY: ManualSaveState = { phase: 'edit', message: null, confirm: null, savedClockInAt: null };

export interface ManualSaveArgs {
  employeeId: string;
  onClose: () => void;
  onSaved: () => void;
}

export function useManualAttendanceSave({ employeeId, onClose, onSaved }: ManualSaveArgs) {
  const { store, devPreviewMode } = useAuth();
  const storeId = store?.id ?? '';
  const canWrite = useScopedWriteGuard([storeId, employeeId]);
  const change = useAttendanceChangeV2();
  const [state, setState] = useState<ManualSaveState>(EMPTY);
  const busy = useRef(false);
  /** 서버에 v2가 없음을 한 번 알면 남은 단계는 바로 v1로 보낸다. */
  const legacy = useRef(false);
  /** 이번에 연 시트에서 onSaved를 이미 불렀는지(한 번만) */
  const savedCalled = useRef(false);
  /** 무엇이든 서버에 반영됐을 수 있는지(닫을 때 onSaved로 다시 받게 한다) */
  const touched = useRef(false);
  const previewing = devPreviewMode !== 'self';

  const notifySaved = useCallback(() => {
    if (savedCalled.current) return;
    savedCalled.current = true;
    onSaved();
  }, [onSaved]);

  const runStep = useCallback(async (step: ManualStep, reason: string, sendConfirm: boolean): Promise<StepOutcome> => {
    const args = { p_store_id: storeId, p_employee_id: employeeId, p_kind: step.kind, p_at: step.at, p_reason: reason };
    if (!legacy.current) {
      const result = await change.record({ ...args, p_send_confirm: sendConfirm });
      if (result.status !== 'not_ready') return v2Outcome(result);
      legacy.current = true;
    }
    return v1Outcome(await recordManualAttendance(args));
  }, [change, storeId, employeeId]);

  const save = useCallback(async (steps: readonly ManualStep[], reason: string) => {
    if (busy.current || previewing || !canWrite() || !storeId || !steps.length) return;
    busy.current = true;
    setState(old => ({ ...old, phase: 'saving', message: null }));
    try {
      await runSteps(steps, reason.trim(), { runStep, canWrite, setState, touched, notifySaved, onClose });
    } catch {
      touched.current = true;
      setState(old => ({ ...old, phase: 'unknown', message: MANUAL_UNKNOWN_TEXT }));
    } finally {
      busy.current = false;
    }
  }, [previewing, canWrite, storeId, runStep, notifySaved, onClose]);

  /** 확인 요청 화면의 '확인 요청 보내기': 같은 단계를 p_send_confirm=true로 다시 보낸다. */
  const sendConfirm = useCallback(async (reason: string) => {
    const confirm = state.confirm;
    if (!confirm || busy.current || previewing || !canWrite()) return;
    busy.current = true;
    const setStatus = (status: ConfirmStatus) => setState(old => (old.confirm ? { ...old, confirm: { ...old.confirm, status } } : old));
    setStatus('sending');
    try {
      const outcome = await runStep(confirm.step, reason.trim(), true);
      // 기다리는 사이 권한·매장 범위가 바뀌면 결과를 단정하지 않고 모름으로 둔다(닫을 수 있게).
      if (!canWrite()) { touched.current = true; setStatus('unknown'); return; }
      if (outcome.kind === 'applied') { touched.current = true; onClose(); notifySaved(); return; }
      if (outcome.kind === 'sent') { touched.current = true; setStatus('sent'); notifySaved(); return; }
      if (outcome.kind === 'unknown') touched.current = true;
      setStatus(outcome.kind === 'unknown' ? 'unknown' : 'failed');
    } catch {
      touched.current = true;
      setStatus('unknown');
    } finally {
      busy.current = false;
    }
  }, [state.confirm, previewing, canWrite, runStep, onClose, notifySaved]);

  /** 닫을 때: 일부 저장·결과 모름이면 화면이 다시 받도록 onSaved를 한 번 부른다. */
  const close = useCallback(() => {
    if (busy.current) return;
    if (touched.current) notifySaved();
    onClose();
  }, [notifySaved, onClose]);

  const reset = useCallback(() => {
    setState(EMPTY);
    legacy.current = false; savedCalled.current = false; touched.current = false; busy.current = false;
  }, []);

  return { state, previewing, save, sendConfirm, close, reset };
}

type V2Result = Awaited<ReturnType<ReturnType<typeof useAttendanceChangeV2>['record']>>;
type V1Result = Awaited<ReturnType<typeof recordManualAttendance>>;

function v2Outcome(result: Exclude<V2Result, { status: 'not_ready' }>): StepOutcome {
  if (result.status === 'success') {
    const { status, work_date, before_minutes, after_minutes, before_gross, after_gross } = result.data as typeof result.data & { work_date?: string | null };
    if (status === 'confirm_required') return { kind: 'confirm', workDate: work_date ?? null, amounts: { before_minutes, after_minutes, before_gross, after_gross } };
    return status === 'confirm_sent' ? { kind: 'sent' } : { kind: 'applied' };
  }
  if (result.status === 'unknown') return { kind: 'unknown' };
  return { kind: 'failed', message: manualFailureText(result.error) };
}

function v1Outcome(result: V1Result): StepOutcome {
  if (result.status === 'success') return { kind: 'applied' };
  if (result.status === 'unknown') return { kind: 'unknown' };
  return { kind: 'failed', message: manualFailureText(result.error) };
}

interface RunContext {
  runStep: (step: ManualStep, reason: string, sendConfirm: boolean) => Promise<StepOutcome>;
  canWrite: () => boolean;
  setState: (update: (old: ManualSaveState) => ManualSaveState) => void;
  touched: { current: boolean };
  notifySaved: () => void;
  onClose: () => void;
}

/** 단계를 차례로 보낸다. 앞 단계가 반영됐는데 뒤 단계가 실패하면 되돌리지 않고 남은 단계만 다시 넣게 한다. */
async function runSteps(steps: readonly ManualStep[], reason: string, ctx: RunContext): Promise<void> {
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    const outcome = await ctx.runStep(step, reason, false);
    if (!ctx.canWrite()) {
      // 기다리는 사이 권한·매장 범위가 바뀌었다. '저장 중'에 멈추지 않게 결과 모름으로 두고 닫을 때 다시 받게 한다.
      ctx.touched.current = true;
      ctx.setState(old => ({ ...old, phase: 'unknown', message: MANUAL_UNKNOWN_TEXT }));
      return;
    }
    if (outcome.kind === 'applied') { ctx.touched.current = true; continue; }
    const partial = index > 0 ? steps[0].at : null;
    if (outcome.kind === 'confirm') {
      ctx.setState(old => ({ ...old, phase: 'confirm', confirm: { step, amounts: outcome.amounts, workDate: outcome.workDate, status: '' }, savedClockInAt: partial ?? old.savedClockInAt }));
      return;
    }
    if (outcome.kind === 'sent') { ctx.touched.current = true; ctx.notifySaved(); ctx.setState(old => ({ ...old, phase: 'done' })); return; }
    if (outcome.kind === 'unknown') {
      ctx.touched.current = true;
      ctx.setState(old => ({ ...old, phase: 'unknown', message: MANUAL_UNKNOWN_TEXT }));
      return;
    }
    ctx.setState(old => partial
      ? { ...old, phase: 'edit', message: MANUAL_PARTIAL_TEXT, savedClockInAt: partial }
      : { ...old, phase: 'edit', message: outcome.message });
    return;
  }
  ctx.setState(old => ({ ...old, phase: 'done' }));
  ctx.onClose();
  ctx.notifySaved();
}
