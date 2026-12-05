/**
 * S22 급여 마감 2단계 주휴수당 흐름(시안 O3). 서버 계산을 받아 보여 주고, 사장님이 더할 때만 명세에 넣는다.
 * - 더하지 않은 주휴는 합계에 넣지 않는다(0원으로 만들지도 않는다). '모두 더하기'는 내가 바꿀 수 있는 명세만.
 * - 일부만 성공하면 더한 사람·못 더한 사람·결과를 모르는 사람을 나눠 알린다.
 * - '다시 확인'(stale)인 사람은 명세가 지금 근무와 어긋나 있어 그대로 더하면 서버가 거절한다.
 *   한 번 누르면 그 사람을 먼저 급여에 다시 넣고(새 revision) 이어서 주휴를 더한다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Employee, Payroll } from '../../../types';
import { useWeeklyRest } from '../../hooks/usePayrollClose';
import type { CloseRow } from '../../payroll/close';
import { weeklyRestView } from '../../payroll/weeklyRest';
import { isWeeklyRestChanged, type WeeklyRestConfirmItem } from '../../services/payrollClose';
import type { AbsenceBatchResult, AbsenceSaveResult, WeeklyRestEstimateV2 } from '../../types/payrollAbsence';
import { getErrorMessage } from '../../utils/error';
import type { AnsweredPerson } from './closeGapModel';
import type { RowNotice } from './GapRows';
import type { WeeklyRestSheetTarget, WeeklyRestViewV2 } from './WeeklyRest';

const SAVE_FAILED = '저장하지 못했어요. 다시 시도해 주세요.';
/** 다시 넣은 뒤에도 '근무가 바뀌었다'로 거절될 때(그사이 근무·답이 또 바뀜). */
export const WEEKLY_REST_RETRY = '근무 내역이 바뀌었어요. 새로고침한 뒤 다시 더해 주세요.';

interface Options {
  yearMonth: string;
  scope: string;
  active: boolean;
  rows: readonly CloseRow[];
  answered: readonly AnsweredPerson[];
  canChange: (employee: Employee) => boolean;
  guardWrite: () => boolean;
  /** 그 사람 명세를 일별 근무로 다시 넣고 새 명세를 돌려준다(못 넣으면 이유를 담아 던진다) */
  reapplyOne: (employee: Employee) => Promise<Payroll>;
}

export interface WeeklyRestEntry { estimate: WeeklyRestEstimateV2; view: WeeklyRestViewV2; row: CloseRow | null }
type AddableEntry = WeeklyRestEntry & { row: CloseRow };

/** 사람별 줄 문구('주휴수당 확인 전'). 보여 줄 것이 없으면 null. */
export function weeklyRestNote(view: WeeklyRestViewV2 | undefined): string | null {
  if (!view) return null;
  if (view.stale) return '주휴수당 다시 확인';
  if (view.confirmed) return (view.confirmedAmount ?? 0) > 0 ? '주휴수당 더함' : null;
  return view.total > 0 || view.needsCheckCount > 0 ? '주휴수당 확인 전' : null;
}

function namesOf(ids: readonly string[], byId: ReadonlyMap<string, CloseRow>): string {
  return `${ids.map(id => byId.get(id)?.employee.name ?? '').filter(Boolean).join('·')} 님`;
}

/** 더하기 실패 문구. '근무가 바뀌었다' 거절은 새로고침 뒤 다시 더하라고 안내한다. */
export function confirmFailMessage(error: unknown): string {
  return isWeeklyRestChanged(error) ? WEEKLY_REST_RETRY : getErrorMessage(error, SAVE_FAILED);
}

/** '모두 더하기' 결과를 줄 문구로. released: 주휴가 0원이 되어 급여에 다시 넣기만 한 사람(더해 둔 주휴가 빠졌다). */
export function batchNotices(result: AbsenceBatchResult, byEmployee: ReadonlyMap<string, CloseRow>, refreshRequired: boolean,
  released: readonly string[] = []): RowNotice[] {
  const lines: RowNotice[] = [];
  if (result.succeeded.length) lines.push({ text: `${namesOf(result.succeeded, byEmployee)} 주휴수당을 더했어요.`, tone: 'info' });
  if (released.length) lines.push({ text: `${namesOf(released, byEmployee)}은 이번 달 주휴수당이 없어져 빼고 급여에 다시 넣었어요.`, tone: 'info' });
  for (const failed of result.failed) {
    const message = failed.code === 'WEEKLY_REST_CHANGED' ? WEEKLY_REST_RETRY : failed.message;
    lines.push({ text: `${namesOf([failed.employeeId], byEmployee)}은 더하지 못했어요. ${message}`, tone: 'error' });
  }
  if (result.unknown.length) {
    lines.push({ text: `${namesOf(result.unknown, byEmployee)}은 더해졌는지 확인하지 못했어요. 새로고침해서 확인해 주세요.`, tone: 'error' });
  }
  if (refreshRequired) lines.push({ text: '저장됐어요. 새로고침이 필요해요', tone: 'info' });
  return lines;
}

/** 더할 명세: '다시 확인'이면 먼저 급여에 다시 넣은 새 명세, 아니면 화면의 명세. */
async function payrollToConfirm(entry: AddableEntry, reapplyOne: Options['reapplyOne']): Promise<Payroll> {
  return entry.estimate.stale ? reapplyOne(entry.row.employee) : entry.row.payroll;
}

/** 주휴가 0원이 된 '다시 확인': 다시 넣기만 하면 서버가 더해 둔 주휴를 뺀다(더할 금액이 없다). */
const reapplyOnly = (entry: AddableEntry) => entry.estimate.stale && entry.estimate.total <= 0;

/** '모두 더하기' 준비: '다시 확인'인 사람부터 차례로 다시 넣는다. 다시 넣지 못한 사람은 더하지 않고 실패로 둔다. */
async function prepareAll(list: readonly AddableEntry[], reapplyOne: Options['reapplyOne']) {
  const items: WeeklyRestConfirmItem[] = [];
  const failed: AbsenceBatchResult['failed'] = [];
  const done: string[] = [];
  for (const entry of list) {
    try {
      const payroll = await payrollToConfirm(entry, reapplyOne);
      if (reapplyOnly(entry)) done.push(entry.row.employee.id);
      else items.push({ employee: entry.row.employee, payroll, amount: entry.estimate.total });
    } catch (error) { failed.push({ employeeId: entry.row.employee.id, message: getErrorMessage(error, SAVE_FAILED) }); }
  }
  return { items, failed, done };
}

/** 주휴 예상을 사람별 줄로. 무단결근한 날은 주별 내역 문구에 쓴다. */
function useRestEntries(estimates: readonly WeeklyRestEstimateV2[] | null, o: Options) {
  const byEmployee = useMemo(() => new Map(o.rows.map(r => [r.employee.id, r])), [o.rows]);
  const entries = useMemo(() => {
    const unexcused = new Map<string, string[]>();
    for (const a of o.answered) if (a.kind === 'absence_unexcused') unexcused.set(a.employee.id, [...(unexcused.get(a.employee.id) ?? []), a.work_date]);
    return new Map((estimates ?? []).map((estimate): [string, WeeklyRestEntry] => {
      const row = byEmployee.get(estimate.employee_id);
      const matched = row && row.payroll.id === estimate.payroll_id ? row : null;
      return [estimate.employee_id, { estimate, row: matched, view: { ...weeklyRestView(estimate, unexcused.get(estimate.employee_id) ?? []), stale: estimate.stale } }];
    }));
  }, [estimates, o.answered, byEmployee]);
  const { canChange } = o;
  // '다시 확인'(stale)은 confirmed가 false라 여기 들어간다(빼지 않는다). 주휴가 0원이 된 '다시 확인'도 남긴다(다시 넣기만 한다).
  const addable = useMemo(() => [...entries.values()].filter((e): e is AddableEntry =>
    !!e.row && !e.estimate.confirmed && (e.estimate.total > 0 || e.estimate.stale) && canChange(e.row.employee)), [entries, canChange]);
  return { byEmployee, entries, addable };
}

/** 한 번에 하나만 저장한다(같은 버튼 두 번 누르기 방지). 실패 문구는 onError로. */
function useRunner(guardWrite: () => boolean) {
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false);
  async function run<T>(tag: string, write: () => Promise<T>, onError: (message: string) => void): Promise<T | null> {
    if (lock.current || !guardWrite()) return null;
    lock.current = true;
    setBusy(tag);
    try { return await write(); }
    catch (error) { onError(confirmFailMessage(error)); return null; }
    finally { lock.current = false; setBusy(null); }
  }
  return { busy, lock, run };
}

/** 금액 고치기 시트(연필). '다시 확인'이면 저장 전에 다시 넣는다. */
function useRestSheet(o: Options, w: ReturnType<typeof useWeeklyRest>, entries: ReadonlyMap<string, WeeklyRestEntry>, r: ReturnType<typeof useRunner>) {
  const [target, setTarget] = useState<WeeklyRestSheetTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setTarget(null); setError(null); }, [o.scope]);
  const openEdit = useCallback((entry: WeeklyRestEntry) => {
    if (!entry.row) return;
    setError(null);
    setTarget({ name: entry.row.employee.name, payrollId: entry.row.payroll.id, estimate: entry.estimate.total,
      saved: entry.estimate.confirmed ? entry.estimate.confirmed_amount : null, confirmed: entry.estimate.confirmed || entry.estimate.stale,
      settled: entry.row.payroll.is_settled });
  }, []);
  async function save(amount: number | null) {
    const entry = target ? [...entries.values()].find((e): e is AddableEntry => e.row?.payroll.id === target.payrollId) : undefined;
    if (!entry) return;
    setError(null);
    const edited = amount != null && amount !== entry.estimate.total;
    const saved = await r.run('sheet', async () =>
      w.confirm({ employee: entry.row.employee, payroll: await payrollToConfirm(entry, o.reapplyOne), amount, edited }), setError);
    if (saved) setTarget(null);
  }
  return { openEdit, sheet: { target, saving: r.busy === 'sheet', error, onClose: () => { if (!r.lock.current) setTarget(null); },
    onSave: (amount: number | null) => { void save(amount); } } };
}

const NO_BATCH: AbsenceSaveResult<AbsenceBatchResult> = { data: { succeeded: [], failed: [], unknown: [] }, refreshRequired: false };

export function useWeeklyRestFlow(o: Options) {
  const w = useWeeklyRest(o.yearMonth, o.active);
  const [result, setResult] = useState<RowNotice[]>([]);
  const [notices, setNotices] = useState<Readonly<Record<string, RowNotice>>>({});
  useEffect(() => { setResult([]); setNotices({}); }, [o.scope]);
  const { byEmployee, entries, addable } = useRestEntries(w.estimates, o);
  const runner = useRunner(o.guardWrite);
  const edit = useRestSheet(o, w, entries, runner);
  const setNotice = (payrollId: string, notice: RowNotice | null) => setNotices(prev => {
    const { [payrollId]: _removed, ...rest } = prev;
    return notice ? { ...rest, [payrollId]: notice } : rest;
  });

  /** '모두 더하기': '다시 확인'인 사람은 다시 넣은 새 명세로, 나머지는 그대로 차례로 더한다. */
  async function addAll() {
    setResult([]);
    const saved = await runner.run('all', async () => {
      const prepared = await prepareAll(addable, o.reapplyOne);
      const done = prepared.items.length ? await w.confirmAll(prepared.items) : NO_BATCH;
      return { ...done, released: prepared.done, data: { ...done.data, failed: [...prepared.failed, ...done.data.failed] } };
    }, message => setResult([{ text: message, tone: 'error' }]));
    if (saved) setResult(batchNotices(saved.data, byEmployee, saved.refreshRequired, saved.released));
  }

  async function addOne(entry: WeeklyRestEntry) {
    if (!entry.row) return;
    const target = entry as AddableEntry;
    const id = target.row.payroll.id;
    setNotice(id, null);
    const saved = await runner.run(id, async () => {
      const payroll = await payrollToConfirm(target, o.reapplyOne);
      return reapplyOnly(target) ? NO_BATCH : w.confirm({ employee: target.row.employee, payroll, amount: target.estimate.total, edited: false });
    }, message => setNotice(id, { text: message, tone: 'error' }));
    if (saved?.refreshRequired) setNotice(id, { text: '저장됐어요. 새로고침이 필요해요', tone: 'info' });
  }

  return {
    entries, busy: runner.busy, notices, result,
    failed: !!w.error && !w.estimates,
    retry: () => { void w.refetch(); },
    banner: { count: addable.length, total: addable.reduce((sum, e) => sum + e.estimate.total, 0), staleCount: addable.filter(e => e.estimate.stale).length },
    /** 3단계 안내용: 아직 더하지 않은 사람 수 */
    notAdded: addable.length,
    addAll: () => { void addAll(); },
    addOne: (entry: WeeklyRestEntry) => { void addOne(entry); },
    openEdit: edit.openEdit,
    sheet: edit.sheet,
  };
}
