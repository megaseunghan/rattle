/**
 * S22 급여 마감 1단계 흐름(시안 O1·O1b·O2): 서버가 찾은 빠진 것을 명세 빠짐과 합치고, 쉰 날 답·매장이 쉰 날·'바꾸기'·하루치 공제를 처리한다.
 * - 조회 전·실패는 '빠진 것 없음'이 아니다(state가 ready일 때만 다음 단계로 간다).
 * - 저장은 한 번에 하나(같은 버튼 두 번 누르기 방지). 결과 문구는 누른 줄 아래에 둔다.
 * - 정규직 하루치 공제가 바뀌면 그 사람 명세가 있을 때 다시 계산한다(공제 날짜를 스냅샷에 넣는다).
 * - 파트타이머는 쉰 날 답이 명세에 들어가려면 '급여에 다시 넣기'가 필요하다(서버가 그때만 유급 결근·쉰 날 복사를 넣는다).
 *   명세가 이미 있으면 답 뒤에 바로 다시 넣고, 못 넣으면 답은 저장된 채로 그 줄 아래에 [다시 넣기]를 둔다.
 * - 서버가 '다시 넣어야 함'(needs_reapply)으로 알린 명세는 1단계 줄로 보이고 남은 건수에 들어간다.
 * - 점장 본인 줄(canChange=false)은 남은 건수·막힘에서 빼고 '사장님이 확인해요'로만 보인다(서버는 직원별로 정산을 막는다).
 */
import { useMemo, useRef } from 'react';
import type { Employee } from '../../../types';
import { usePayrollCloseGaps } from '../../hooks/usePayrollClose';
import { mergeCloseGaps, serverCloseGapRows } from '../../payroll/close';
import type { RestDayAnswerInput } from '../../services/payrollClose';
import type { PayrollCloseGapsV2 } from '../../types/payrollAbsence';
import { buildGapSections, canFillGap, ownerOnlyClosedDates, reapplyRows, restDayKey, splitStoreClosed, type AnsweredPerson, type ChangeOption } from './closeGapModel';
import { gapAnswerActions, gapReapplyActions, useGapState, type GapFlowOptions, type GapState, type Locked, type SaveTarget } from './gapFlowParts';
import type { GapLoadState } from './GapStep';
import type { DeductTarget } from './RestDaySheet';

/** 서버 빠진 것 + 명세 빠짐 + 다시 넣을 명세 → 남은 줄·답한 줄·묶음. 점장 본인만 남은 '매장이 쉰 날'은 사람별 줄로 펼친다. */
function useGapRows(gaps: PayrollCloseGapsV2 | null, error: unknown, o: GapFlowOptions, dates: ReadonlySet<string>) {
  const server = useMemo(() => (gaps ? serverCloseGapRows(gaps, o.employees as Employee[]) : null), [gaps, o.employees]);
  const reapply = useMemo(() => reapplyRows(gaps?.needs_reapply, o.employees), [gaps, o.employees]);
  const merged = useMemo(() => mergeCloseGaps(o.slipGaps, server?.rows ?? []), [o.slipGaps, server]);
  const shown = useMemo(() => new Set([...dates, ...ownerOnlyClosedDates(merged, o.canChange)]), [dates, merged, o.canChange]);
  const pending = useMemo(() => splitStoreClosed(merged, shown, gaps?.rest_days ?? []), [merged, shown, gaps]);
  const answered = useMemo(() => server?.answered ?? [], [server]);
  const sections = useMemo(() => buildGapSections(pending, answered, dates, reapply.rows), [pending, answered, dates, reapply.rows]);
  const state: GapLoadState = gaps ? 'ready' : error ? 'error' : 'loading';
  const unknownCount = (server?.unknownEmployeeIds.length ?? 0) + reapply.unknown.length;
  const fillable = pending.filter(gap => canFillGap(gap, o.canChange)).length + reapply.rows.filter(row => o.canChange(row.employee)).length;
  const ownerOnly = pending.length + reapply.rows.length - fillable;
  return { answered, sections, state, unknownCount, ownerOnly, remaining: fillable + unknownCount };
}

/** 잠그고(한 번에 하나) busy를 표시한 채 write를 한다. 저장 중이거나 미리보기면 null. */
function useLocked(g: GapState, guardWrite: () => boolean): { lock: { current: boolean }; locked: Locked } {
  const lock = useRef(false);
  const locked: Locked = async (busy, write) => {
    if (lock.current || !guardWrite()) return null;
    lock.current = true;
    g.setBusy(busy);
    try { return await write(); } finally { lock.current = false; g.setBusy(null); }
  };
  return { lock, locked };
}

export function useCloseGapFlow(o: GapFlowOptions) {
  const q = usePayrollCloseGaps(o.yearMonth, o.active);
  const g = useGapState(o.scope);
  const rows = useGapRows(q.gaps, q.error, o, g.dates);
  const { lock, locked } = useLocked(g, o.guardWrite);
  const ctx = { o, q, g, locked };
  const reapply = gapReapplyActions(ctx);
  const answer = gapAnswerActions(ctx, rows.answered, reapply.reapplyNotice);
  const sheet = useRestSheet(g, answer.save, answer.previousDeduct, lock);

  return {
    state: rows.state, sections: rows.sections, remaining: rows.remaining, unknownCount: rows.unknownCount, ownerOnly: rows.ownerOnly,
    reviewing: g.reviewing, busy: g.busy, notices: g.notices, answered: rows.answered,
    /** 다음 단계로 갈 수 없음(조회 전·실패 포함). 점장 본인 줄은 세지 않는다. */
    blocking: rows.state !== 'ready' || rows.remaining > 0,
    hasAnswered: rows.answered.length > 0,
    refetch: q.refetch,
    setReviewing: g.setReviewing,
    toggleReview: () => g.setReviewing(prev => !prev),
    answerGap: answer.answerGap, answerStoreClosed: answer.answerStoreClosed,
    afterRecord: reapply.afterRecord, fixReapply: reapply.fixReapply,
    split: (date: string) => g.setDates(prev => new Set([...prev, date])),
    openChange: (a: AnsweredPerson) => { g.setSheetError(null); g.setSheet({ mode: 'change', answer: a, rowKey: restDayKey(a.employee.id, a.work_date) }); },
    sheet,
  };
}

type Save = (input: RestDayAnswerInput, t: SaveTarget) => Promise<boolean>;

/** '바꾸기'·하루치 공제 시트. 정규직 무단결근·무급 결근이면 같은 시트에서 공제를 묻는다. */
function useRestSheet(g: GapState, save: Save, previousDeduct: (employeeId: string, date: string) => boolean, lock: { current: boolean }) {
  const { sheet, setSheet, setSheetError } = g;
  async function pick(option: ChangeOption) {
    if (sheet?.mode !== 'change') return;
    const { answer, rowKey } = sheet;
    const { kind, isPaid } = option.choice;
    if (option.askDeduct && kind) {
      setSheetError(null);
      setSheet({ mode: 'deduct', employee: answer.employee, workDate: answer.work_date, kind, isPaid: kind === 'absence_unexcused' ? null : isPaid, rowKey, from: answer });
      return;
    }
    const input: RestDayAnswerInput = { employeeId: answer.employee.id, workDate: answer.work_date, kind, isPaid: kind === 'absence_approved' ? isPaid : null, deduct: false };
    if (await save(input, { key: rowKey, busy: option.label, employee: answer.employee, previousDeduct: answer.deduct_pay, inSheet: true })) setSheet(null);
  }
  async function deduct(value: boolean) {
    if (sheet?.mode !== 'deduct') return;
    const target: DeductTarget = sheet;
    const input: RestDayAnswerInput = { employeeId: target.employee.id, workDate: target.workDate, kind: target.kind, isPaid: target.isPaid, deduct: value };
    const ok = await save(input, { key: target.rowKey, busy: value ? 'deduct' : 'skip', employee: target.employee,
      previousDeduct: target.from?.deduct_pay ?? previousDeduct(target.employee.id, target.workDate), inSheet: true });
    if (ok) setSheet(null);
  }
  const onClose = () => { if (!lock.current) { setSheet(null); setSheetError(null); } };
  const onBack = () => {
    if (sheet?.mode === 'deduct' && sheet.from) { setSheetError(null); setSheet({ mode: 'change', answer: sheet.from, rowKey: sheet.rowKey }); }
  };
  return { target: sheet, busy: sheet ? g.busy : null, error: g.sheetError, onClose, onBack,
    onPick: (option: ChangeOption) => { void pick(option); }, onDeduct: (value: boolean) => { void deduct(value); } };
}
