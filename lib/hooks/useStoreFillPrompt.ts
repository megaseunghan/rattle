/**
 * 홈 유도 훅 — 마저 채우기 시트·알림 카드·월급날 알림 (DESIGN.md 「홈 유도」, fill-v5).
 *
 * 계약 (S04 홈 작업자가 이대로 쓴다):
 *   const p = useStoreFillPrompt(storeId, { active });
 *   - loading / error: 마저 채우기 값을 읽는 중·실패. 실패하면 시트·알림을 띄우지 않는다(완료로 보지 않음).
 *   - values / filledCount / total(4) / isComplete: lib/utils/storeFill.ts 의 묶음 판정과 같다.
 *   - canEdit: 사장님만 true. 점장은 false(보기만).
 *   - shouldShowSheet: 사장님이고 다 채우기 전이며 오늘(KST) 처음 홈을 열었을 때 true.
 *       <FillPromptSheet visible={p.shouldShowSheet} ... /> 로 띄우고, 실제로 보였을 때 p.onSheetShown() 을 한 번 부른다
 *       (오늘 날짜를 기기에 남겨 같은 날 다시 띄우지 않는다).
 *   - onLater(): 시트를 닫는다. '채우기'를 눌렀을 때도 먼저 onLater()로 시트를 닫은 뒤 router.push('/store-fill') 한다
 *       (모달이 다음 화면 위에 남지 않게). active가 false가 되어도 시트를 닫는다.
 *   - alert: 다 채우기 전 사장님에게 홈 알림 카드 묶음 맨 위에 둘 카드. 누르면 '/store-fill'. 다 채우면 null.
 *       점장은 채울 수 없으므로 받지 않는다(권한 표 2026-12-03 「할 수 없는 일은 알리지 않는다」).
 *   - paydayAlert: 급여 날짜를 정한 매장의 관리자에게, 지급일 3일 전('d3')·당일('today')에만 생긴다. 앱 안 카드만.
 *       쉬는 날은 토·일만 본다(공휴일 자료 없음).
 *   - closeDayAlert: 급여 마감일이 말일인 매장의 관리자에게 마감일 당일에만 생긴다(S22 급여 마감, 앱 안 카드만).
 *       그날만 그 달 명세를 읽어, 명세가 있고 모두 정산을 마쳤으면 띄우지 않는다. 읽기 실패·읽는 중에는 띄운다(알림일 뿐이라).
 *   - 관리자가 아니거나(직원·파트타이머·미리보기) storeId가 없으면 아무것도 읽지 않고 모두 null/false.
 *
 * '하루 한 번' 기록: AsyncStorage에는 마지막 매장 ID만 두므로 SecureStore에 rattle.fillPrompt.<storeId> = 'YYYY-MM-DD'.
 * 읽기에 실패하면 시트를 띄우되 같은 실행 중에는 메모리 기록으로 다시 띄우지 않는다.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { secureStorageAdapter } from '../utils/secureStorageAdapter';
import { countStoreFill, STORE_FILL_GROUPS, type StoreFillValues } from '../utils/storeFill';
import { closeDayAlertCopy, findCloseDayMonth, findPaydayAlert, kstToday, paydayAlertCopy, paydayFor } from '../utils/payday';
import { useStoreFill, useStoreFillRole } from '../components/store-fill/useStoreFill';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getPayrollByMonth } from '../services/payroll';
import { closeDayDone } from '../payroll/close';
import { useAuth } from '../contexts/AuthContext';
import { STORE_LAST_DAY } from '../../types';

export interface StoreFillPrompt {
  loading: boolean;
  error: unknown;
  values: StoreFillValues | null;
  filledCount: number;
  total: 4;
  isComplete: boolean;
  canEdit: boolean;
  shouldShowSheet: boolean;
  onSheetShown(): void;
  onLater(): void;
  alert: { title: string; body: string } | null;
  paydayAlert: { kind: 'd3' | 'today'; title: string; body: string } | null;
  closeDayAlert: { yearMonth: string; title: string; body: string } | null;
}

const TOTAL = STORE_FILL_GROUPS.length as 4;
/** 같은 실행 안에서 이미 띄운 날(저장소 읽기·쓰기 실패 대비). storeId → 'YYYY-MM-DD' */
const shownInMemory = new Map<string, string>();

export function promptStorageKey(storeId: string): string {
  return `rattle.fillPrompt.${storeId}`;
}

/** 테스트 전용 */
export function resetFillPromptMemory(): void {
  shownInMemory.clear();
}

export function fillAlertCopy(filledCount: number): { title: string; body: string } {
  if (filledCount === 0) return { title: '급여 마감일·지급일을 정해 주세요', body: '정하면 월급날 3일 전과 당일에 알려 드릴게요' };
  return { title: '매장 정보를 마저 채워 주세요', body: `4개 중 ${filledCount}개 채웠어요` };
}

async function wasShownToday(storeId: string, today: string): Promise<boolean> {
  if (shownInMemory.get(storeId) === today) return true;
  try {
    const stored = await secureStorageAdapter.getItem(promptStorageKey(storeId));
    if (stored === today) shownInMemory.set(storeId, today);
    return stored === today;
  } catch {
    // 읽지 못하면 띄우되, 이번 실행에서는 다시 띄우지 않는다.
    shownInMemory.set(storeId, today);
    return false;
  }
}

export function useStoreFillPrompt(storeId: string | null, opts: { active: boolean }): StoreFillPrompt {
  const { isManager, canEdit } = useStoreFillRole(storeId);
  const { access } = useAuth();
  // 홈 탭이 보이지 않을 때는 조회를 시작하지 않는다(받아 둔 값은 캐시에 남는다).
  const { query } = useStoreFill(storeId, isManager && opts.active);
  const values = isManager ? query.data ?? null : null;
  const filledCount = values ? countStoreFill(values) : 0;
  const isComplete = !!values && filledCount === TOTAL;
  const today = kstToday();
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const sheetKey = storeId ? `${storeId}|${today}` : null;

  const wantsSheet = opts.active && canEdit && !!values && !isComplete && !!storeId;
  useEffect(() => {
    if (!wantsSheet || !storeId || !sheetKey) { setSheetFor(null); return; }
    let alive = true;
    void wasShownToday(storeId, today).then(shown => { if (alive && !shown) setSheetFor(sheetKey); });
    return () => { alive = false; };
  }, [wantsSheet, storeId, today, sheetKey]);

  const onSheetShown = useCallback(() => {
    if (!storeId) return;
    shownInMemory.set(storeId, today);
    void secureStorageAdapter.setItem(promptStorageKey(storeId), today).catch(() => { /* 메모리 기록으로 이번 실행은 막는다 */ });
  }, [storeId, today]);

  const onLater = useCallback(() => {
    if (storeId) shownInMemory.set(storeId, today);
    setSheetFor(null);
  }, [storeId, today]);

  const alert = useMemo(() => (canEdit && values && !isComplete ? fillAlertCopy(filledCount) : null), [canEdit, values, isComplete, filledCount]);
  const paydayAlert = useMemo(() => {
    if (!values || values.payroll_close_day == null || values.payday_day == null || values.payday_month_offset == null) return null;
    const found = findPaydayAlert({
      closeDay: values.payroll_close_day, monthOffset: values.payday_month_offset, payDay: values.payday_day,
      holidayRule: values.payday_holiday_rule ?? 'before',
    }, today);
    return found ? { kind: found.kind, ...paydayAlertCopy(found) } : null;
  }, [values, today]);

  // 계산 기간이 달력 한 달인 동안은 말일 마감 매장에만 띄운다(사용자 결정 2026-12-02, 26~25일 기간 전환은 별도 작업).
  const closeMonth = values && values.payroll_close_day === STORE_LAST_DAY ? findCloseDayMonth(values.payroll_close_day, today) : null;
  const scope = useQueryScope();
  // 인건비·급여 마감 화면과 같은 캐시 키(usePayroll)를 쓴다. 마감일 당일에만 읽는다.
  const closePayrolls = useQuery({
    queryKey: queryKeys.store(scope, storeId ?? '', 'payroll', closeMonth ?? ''),
    queryFn: () => getPayrollByMonth(storeId as string, closeMonth as string),
    enabled: isManager && opts.active && !!storeId && !!closeMonth,
    staleTime: STALE_TIME.moneyDetail,
  }, queryClient);
  // 점장은 사장이 처리할 본인 명세를 빼고 판정한다(권한 표 2026-12-03 · 질문함 #22). 사장은 매장 전체 기준.
  const allSettled = !!closePayrolls.data && closeDayDone(closePayrolls.data, canEdit ? null : access?.employee_id ?? null);
  const closeDayAlert = useMemo(() => {
    if (!values || !closeMonth || allSettled) return null;
    const [year, month] = closeMonth.split('-').map(Number);
    const payday = values.payday_day != null && values.payday_month_offset != null
      ? paydayFor({ closeDay: values.payroll_close_day as number, monthOffset: values.payday_month_offset, payDay: values.payday_day,
        holidayRule: values.payday_holiday_rule ?? 'before' }, year, month).date
      : null;
    return { yearMonth: closeMonth, ...closeDayAlertCopy(closeMonth, payday) };
  }, [values, closeMonth, allSettled]);

  return {
    loading: isManager && query.isLoading,
    error: isManager ? query.error ?? null : null,
    values, filledCount, total: TOTAL, isComplete, canEdit,
    shouldShowSheet: wantsSheet && sheetFor === sheetKey,
    onSheetShown, onLater, alert, paydayAlert, closeDayAlert,
  };
}
