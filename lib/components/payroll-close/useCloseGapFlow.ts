/**
 * S22 급여 마감 1단계 흐름(시안 O1·O1b·O2): 서버가 찾은 빠진 것을 명세 빠짐과 합치고, 쉰 날 답·매장이 쉰 날·'바꾸기'·하루치 공제를 처리한다.
 * - 조회 전·실패는 '빠진 것 없음'이 아니다(state가 ready일 때만 다음 단계로 간다).
 * - 저장은 한 번에 하나(같은 버튼 두 번 누르기 방지). 결과 문구는 누른 줄 아래에 둔다.
 * - 정규직 하루치 공제가 바뀌면 그 사람 명세가 있을 때 다시 계산한다(공제 날짜를 스냅샷에 넣는다).
 * - 파트타이머는 쉰 날 답이 명세에 들어가려면 '급여에 다시 넣기'가 필요하다(서버가 그때만 유급 결근·쉰 날 복사를 넣는다).
 *   명세가 이미 있으면 답 뒤에 바로 다시 넣고, 못 넣으면 답은 저장된 채로 그 줄 아래에 [다시 넣기]를 둔다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';
import type { Employee } from '../../../types';
import { usePayrollCloseGaps } from '../../hooks/usePayrollClose';
import { mergeCloseGaps, restDayDefaultPaid, serverCloseGapRows, type GapRow, type RestDayGapRow, type StoreClosedGapRow } from '../../payroll/close';
import type { RestDayAnswerInput } from '../../services/payrollClose';
import type { PayrollCloseGapsV2 } from '../../types/payrollAbsence';
import { getErrorMessage } from '../../utils/error';
import { buildGapSections, needsDeductAsk, reapplyFailedText, restDayKey, splitStoreClosed, type AnsweredPerson, type ChangeOption } from './closeGapModel';
import type { RowNotice } from './GapRows';
import type { GapLoadState } from './GapStep';
import type { DeductTarget, RestSheetTarget } from './RestDaySheet';
import type { ReapplyOutcome } from './useDailyReapply';

const SAVE_FAILED = '저장하지 못했어요. 다시 시도해 주세요.';
const RECALC_FAILED = '답은 저장했어요. 명세를 다시 계산하지 못했어요. 인건비에서 다시 계산해 주세요.';

interface Options {
  yearMonth: string;
  /** 매장·월이 바뀌면 화면 안 상태를 버린다 */
  scope: string;
  active: boolean;
  slipGaps: readonly GapRow[];
  employees: readonly Employee[];
  canChange: (employee: Employee) => boolean;
  guardWrite: () => boolean;
  /** 정규직 명세가 있으면 다시 계산하는 약속, 없으면 null */
  recalcRegular: (employee: Employee) => Promise<unknown> | null;
  /** 명세가 있는 파트타이머만 일별 근무로 다시 넣는다(없는 사람·정규직·점장 본인은 건너뛴다) */
  reapplyPart: (employees: readonly Employee[]) => Promise<ReapplyOutcome>;
}

interface SaveTarget { key: string; busy: string; employee: Employee; previousDeduct: boolean; inSheet: boolean }

function refreshNotice(reload: () => void): RowNotice {
  return { text: '저장됐어요. 새로고침이 필요해요', tone: 'info', action: { label: '다시 불러오기', onPress: reload } };
}

/** 정규직: 하루치 공제가 바뀌었고 명세가 있으면 다시 계산한다. 실패하면 문구, 아니면 null. */
async function recalcNotice(o: Options, t: SaveTarget, input: RestDayAnswerInput): Promise<RowNotice | null> {
  if ((input.deduct ?? false) === t.previousDeduct) return null;
  const recalc = o.recalcRegular(t.employee);
  if (!recalc) return null;
  try { await recalc; return null; } catch { return { text: RECALC_FAILED, tone: 'error' }; }
}

/** 화면 안에서만 기억하는 상태(펼친 날짜·펼쳐 보기·저장 중·줄 문구·시트). 매장·월이 바뀌면 버린다. */
function useGapState(scope: string) {
  const [dates, setDates] = useState<ReadonlySet<string>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notices, setNotices] = useState<Readonly<Record<string, RowNotice>>>({});
  const [sheet, setSheet] = useState<RestSheetTarget | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  useEffect(() => { setDates(new Set()); setReviewing(false); setNotices({}); setSheet(null); setSheetError(null); }, [scope]);
  const setNotice = useCallback((key: string, notice: RowNotice | null) => setNotices(prev => {
    const { [key]: _removed, ...rest } = prev;
    return notice ? { ...rest, [key]: notice } : rest;
  }), []);
  return { dates, setDates, reviewing, setReviewing, busy, setBusy, notices, setNotice, sheet, setSheet, sheetError, setSheetError };
}

/** 서버 빠진 것 + 명세 빠짐 → 남은 줄·답한 줄·묶음. */
function useGapRows(gaps: PayrollCloseGapsV2 | null, error: unknown, o: Options, dates: ReadonlySet<string>) {
  const server = useMemo(() => (gaps ? serverCloseGapRows(gaps, o.employees as Employee[]) : null), [gaps, o.employees]);
  const pending = useMemo(() => splitStoreClosed(mergeCloseGaps(o.slipGaps, server?.rows ?? []), dates, gaps?.rest_days ?? []),
    [o.slipGaps, server, dates, gaps]);
  const answered = useMemo(() => server?.answered ?? [], [server]);
  const sections = useMemo(() => buildGapSections(pending, answered, dates), [pending, answered, dates]);
  const state: GapLoadState = gaps ? 'ready' : error ? 'error' : 'loading';
  const unknownCount = server?.unknownEmployeeIds.length ?? 0;
  return { answered, sections, state, unknownCount, remaining: pending.length + unknownCount };
}

export function useCloseGapFlow(o: Options) {
  const q = usePayrollCloseGaps(o.yearMonth, o.active);
  const g = useGapState(o.scope);
  const rows = useGapRows(q.gaps, q.error, o, g.dates);
  const lock = useRef(false);
  const reload = () => { void q.refetch(); };

  /** 잠그고(한 번에 하나) busy를 표시한 채 write를 한다. 저장 중이거나 미리보기면 null. */
  async function locked<T>(busy: string, write: () => Promise<T>): Promise<T | null> {
    if (lock.current || !o.guardWrite()) return null;
    lock.current = true;
    g.setBusy(busy);
    try { return await write(); } finally { lock.current = false; g.setBusy(null); }
  }

  /** 파트타이머 명세 다시 넣기. 실패하면 [다시 넣기] 문구를 돌려주고, 문구가 보이게 1단계를 펼친 채 둔다. */
  async function reapplyNotice(key: string, employees: readonly Employee[]): Promise<RowNotice | null> {
    const { failed, reason } = await o.reapplyPart(employees);
    if (!failed.length) return null;
    g.setReviewing(true);
    return { text: reapplyFailedText(reason), tone: 'error', action: { label: '다시 넣기', onPress: () => retryReapply(key, failed) } };
  }

  function retryReapply(key: string, employees: readonly Employee[]) {
    void locked(`${key}:reapply`, async () => { g.setNotice(key, null); g.setNotice(key, await reapplyNotice(key, employees)); });
  }

  /** 답 저장 → 파트타이머는 명세 다시 넣기, 정규직은 공제가 바뀌면 다시 계산. 답 저장 실패만 실패로 보인다. */
  async function save(input: RestDayAnswerInput, t: SaveTarget): Promise<boolean> {
    const ok = await locked(t.busy, async () => {
      g.setNotice(t.key, null);
      g.setSheetError(null);
      try {
        const result = await q.answer(input);
        const follow = t.employee.employment_type === 'part_time' ? await reapplyNotice(t.key, [t.employee]) : await recalcNotice(o, t, input);
        g.setNotice(t.key, follow ?? (result.refreshRequired ? refreshNotice(reload) : null));
        return true;
      } catch (error) {
        const message = getErrorMessage(error, SAVE_FAILED);
        if (t.inSheet) g.setSheetError(message); else g.setNotice(t.key, { text: message, tone: 'error' });
        return false;
      }
    });
    return ok === true;
  }

  const previousDeduct = (employeeId: string, date: string) =>
    rows.answered.some(a => a.employee.id === employeeId && a.work_date === date && a.deduct_pay);

  /** 쉰 날 줄의 두 버튼. 정규직 무단결근은 공제를 먼저 묻는다. */
  function answerGap(gap: RestDayGapRow, index: 0 | 1) {
    const key = restDayKey(gap.employee.id, gap.work_date);
    if (index === 1 && needsDeductAsk(gap.employee, 'absence_unexcused', false)) {
      g.setSheetError(null);
      g.setSheet({ mode: 'deduct', employee: gap.employee, workDate: gap.work_date, kind: 'absence_unexcused', isPaid: null, rowKey: key });
      return;
    }
    const input: RestDayAnswerInput = index === 0
      ? { employeeId: gap.employee.id, workDate: gap.work_date, kind: 'absence_approved', isPaid: restDayDefaultPaid(gap.employee.employment_type), deduct: false }
      : { employeeId: gap.employee.id, workDate: gap.work_date, kind: 'absence_unexcused', isPaid: null, deduct: false };
    void save(input, { key, busy: `${key}:${index}`, employee: gap.employee, previousDeduct: false, inSheet: false });
  }

  /** 매장이 쉰 날로 한 번에 답하고, 그날 근무표에 있던 파트타이머 명세를 차례로 다시 넣는다. */
  function answerStoreClosed(gap: StoreClosedGapRow) {
    const key = `closed:${gap.work_date}`;
    void locked(`${key}:0`, async () => {
      g.setNotice(key, null);
      try {
        const result = await q.answerStoreClosed(gap.work_date);
        const follow = await reapplyNotice(key, gap.employees);
        g.setNotice(key, follow ?? (result.refreshRequired ? refreshNotice(reload) : null));
      } catch (error) {
        g.setNotice(key, { text: getErrorMessage(error, SAVE_FAILED), tone: 'error' });
      }
    });
  }

  /** 출퇴근 기록을 넣은 뒤: 빠진 것을 새로 받고(그 줄이 사라진다), 명세가 있으면 다시 넣는다. 줄이 없어지니 실패는 알림으로. */
  function afterRecord(employee: Employee) {
    void q.refetch();
    void locked(`record:${employee.id}`, async () => {
      const { failed, reason } = await o.reapplyPart([employee]);
      if (!failed.length) return;
      Alert.alert('급여에 다시 넣지 못했어요', reason ?? '잠시 뒤 다시 넣어 주세요.',
        [{ text: '닫기', style: 'cancel' }, { text: '다시 넣기', onPress: () => afterRecord(employee) }]);
    });
  }

  const sheet = useRestSheet(g, save, previousDeduct, lock);

  return {
    state: rows.state, sections: rows.sections, remaining: rows.remaining, unknownCount: rows.unknownCount,
    reviewing: g.reviewing, busy: g.busy, notices: g.notices, answered: rows.answered,
    /** 다음 단계로 갈 수 없음(조회 전·실패 포함) */
    blocking: rows.state !== 'ready' || rows.remaining > 0,
    hasAnswered: rows.answered.length > 0,
    refetch: q.refetch,
    setReviewing: g.setReviewing,
    toggleReview: () => g.setReviewing(prev => !prev),
    answerGap, answerStoreClosed, afterRecord,
    split: (date: string) => g.setDates(prev => new Set([...prev, date])),
    openChange: (answer: AnsweredPerson) => { g.setSheetError(null); g.setSheet({ mode: 'change', answer, rowKey: restDayKey(answer.employee.id, answer.work_date) }); },
    sheet,
  };
}

type GapState = ReturnType<typeof useGapState>;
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
