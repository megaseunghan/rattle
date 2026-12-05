/**
 * M05 관리자 근무시간(파트타이머 일별 근무). 시안 WP-v1 B안, 확정 2026-12-03 (RQ-35) · docs/intent/근무-급여-세부-화면.md
 * 위 합계 카드 → '확인할 날'(직원이 보냄·돌려보냄) → '확인한 날' → 맨 아래 '확인한 날을 {n}월 급여에 넣기'.
 * 줄을 누르면 하루 시트(DailyWorkSheet, 확정 시안 O8). 근무시간은 찍힌 출퇴근 그대로 계산하므로 관리자가 분을 직접 넣거나
 * 고치는 길(예전 '다른 날 넣기'·'시간 직접 고치기', 서버 save_daily_work)은 두지 않는다. 휴게는 '휴게 못 줬어요'로만 바꾼다.
 * 퇴근 기록이 없거나 기록이 아예 없는 날은 하루 시트의 '퇴근 시각 넣기'·'근무 기록 넣기'로 관리자 출퇴근 기록 시트를 연다.
 */
import { useAuth } from '../contexts/AuthContext';
import { useScopedWriteGuard } from '../hooks/useScopedWriteGuard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Employee, Payroll, DailyWorkHistory, DailyWorkRecord } from '../../types';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { CardStyle, Spacing, Type } from '../../constants/designTokens';
import { useDailyWork } from '../hooks/useDailyWork';
import { applyDailyPayroll, dailyWorkTotals, getDailyWorkHistory, reviewDailyWork } from '../services/dailyWork';
import { useBreakRules } from '../hooks/useBreakRules';
import { getMyPayroll } from '../services/payroll';
import { getErrorMessage } from '../utils/error';
import { confirmDiscard } from '../utils/confirmDiscard';
import { AppIcon } from '../icons/AppIcon';
import { Button } from './ui';
import { NumericText } from './ui/NumericText';
import { ErrorMessage } from './ErrorMessage';
import { Skeleton, SkeletonGroup } from './skeleton';
import { useConfirmLeave } from '../hooks/useConfirmLeave';
import { Chip, InfoNote } from './payroll/payrollUi';
import { formatKoreanDate } from './pickers';
import { durationText } from '../work/payEstimate';
import { DailyWorkSheet, minutesText } from './work/daily-work/DailyWorkSheet';
import { useDayDetail } from './work/daily-work/useDayDetail';
import { attendanceFixOf } from './work/daily-work/dayDetail';
import { ManualAttendanceSheet, type ManualAttendanceSheetProps } from './work/manual-attendance/ManualAttendanceSheet';

/** 출퇴근 기록 시트에 넘길 값(하루 시트에서 누를 때 붙잡아 둔다). */
type ManualTarget = Pick<ManualAttendanceSheetProps, 'workDate' | 'mode' | 'clockInAt' | 'scheduleStart' | 'scheduleEnd'>;

/** 확인한 날을 처음에 보여 줄 줄 수. 나머지는 '○일 더 보기'. */
const APPROVED_PREVIEW = 5;
const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
const shortDate = (iso: string) => formatKoreanDate(iso).replace(/^\d{4}년 /, '');

export function DailyWorkPanel({ employee, yearMonth, payroll, isAdmin, readOnly = false, onApplied, onClose, closeRequested = 0, onBusyChange }: {
  employee: Employee; yearMonth: string; payroll?: Payroll; isAdmin: boolean; readOnly?: boolean;
  onApplied?: () => Promise<unknown>; onClose?: () => void; closeRequested?: number; onBusyChange?: (value: boolean) => void;
}) {
  const { canManageStore } = useAuth();
  const canWrite = useScopedWriteGuard([employee.store_id, employee.id, yearMonth, isAdmin, readOnly]);
  const { rows, loading, error, refetch } = useDailyWork(employee.store_id, employee.id, yearMonth);
  const month = Number(yearMonth.slice(5, 7));
  /** 연 날(work_date). 줄 값은 다시 받은 목록에서 찾는다(휴게를 바꾸면 그날 값이 바뀐다). */
  const [sheetDate, setSheetDate] = useState<string | null>(null);
  const sheetRow = sheetDate ? rows.find(row => row.work_date === sheetDate) ?? null : null;
  const attendance = useDayDetail(sheetRow && sheetRow.status !== 'pending' ? sheetRow.work_date : null, employee.id, employee.joined_at);
  const { setWaived } = useBreakRules(false);
  const fix = isAdmin && canManageStore && sheetRow && sheetRow.status !== 'pending' ? attendanceFixOf(attendance.detail) : null;
  const [manual, setManual] = useState<ManualTarget | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  /** 열 때마다 새로 그린다(이전에 연 시트의 단계·휠 상태가 남지 않게) */
  const [manualKey, setManualKey] = useState(0);
  /** 하루 시트가 다 닫힌 뒤 열 출퇴근 기록 시트(두 시트를 한꺼번에 띄우지 않는다) */
  const pendingManual = useRef<ManualTarget | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [sheetMessage, setSheetMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);
  /** reapply: 그 달 명세가 이미 있어 근무가 바뀐 만큼 급여에 다시 넣어야 한다(안 넣으면 급여 마감에서 정산이 거절된다). */
  const [message, setMessage] = useState<{ ok: boolean; text: string; reapply?: boolean } | null>(null);
  const sheetRowId = useRef<string | null>(null);
  const [history, setHistory] = useState<DailyWorkHistory[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [savedPayroll, setSavedPayroll] = useState(payroll);
  /** 다시 받은 뒤 바로 읽을 수 있는 그 달 명세(상태는 다음 그리기에서야 바뀐다). */
  const payrollNow = useRef(payroll);
  const [payrollLoaded, setPayrollLoaded] = useState(!isAdmin);
  const payrollRequest = useRef(0);
  const refreshPayroll = useCallback(async () => {
    if (!isAdmin) return true;
    const request = ++payrollRequest.current;
    setPayrollLoaded(false);
    try {
      const saved = await getMyPayroll(employee.id, yearMonth);
      if (request !== payrollRequest.current) return false;
      payrollNow.current = saved ?? undefined;
      setSavedPayroll(saved ?? undefined); setPayrollLoaded(true); return true;
    } catch { return false; }
  }, [employee.id, yearMonth, isAdmin]);
  useEffect(() => { void refreshPayroll(); return () => { payrollRequest.current++; }; }, [refreshPayroll]);
  const totals = dailyWorkTotals(rows);
  const toCheck = rows.filter(row => row.status !== 'approved');
  const checked = rows.filter(row => row.status === 'approved');
  const reviewing = !!sheetRow && sheetRow.status === 'pending';
  const dirty = reviewing && !!reviewNote.trim();
  const leaveText = '적은 메모는 저장되지 않아요.';
  const bypass = useConfirmLeave(dirty || busy, { blockLeave: busy });

  function openSheet(row: DailyWorkRecord) {
    setReviewNote(''); setHistory(null); setSheetMessage(null); setMessage(null);
    sheetRowId.current = row.id;
    setSheetDate(row.work_date);
  }
  function closeSheet() {
    if (busy) return;
    const close = () => { sheetRowId.current = null; setSheetDate(null); setHistory(null); setSheetMessage(null); };
    if (dirty) confirmDiscard(close, leaveText);
    else close();
  }
  /** 휴게 못 줬어요(waived=true) / 휴게 다시 빼기(false). 점장 본인 것은 서버가 거절하고 그 문구를 그대로 보인다. */
  async function waive(waived: boolean) {
    const row = sheetRow;
    if (!row || !canWrite() || (isAdmin && !canManageStore) || readOnly || lock.current) return;
    lock.current = true; setBusy(true); setSheetMessage(null);
    try {
      const result = await setWaived(employee.id, row.work_date, waived);
      const loaded = await refetch(); await refreshPayroll();
      try { await onApplied?.(); } catch { /* 휴게는 이미 저장됐다. */ }
      const done = waived ? `${shortDate(row.work_date)} 휴게를 빼지 않고 다시 계산했어요.` : `${shortDate(row.work_date)} 휴게를 다시 빼고 계산했어요.`;
      if (result.refreshRequired || !loaded) { setSheetDate(null); setMessage(changedMessage('저장했어요. 바뀐 내용을 불러오지 못했어요. 목록을 다시 불러와 주세요.')); }
      else setMessage(changedMessage(done));
    } catch (e) { setSheetMessage(getErrorMessage(e, '휴게를 바꾸지 못했어요. 다시 시도해 주세요.')); }
    finally { lock.current = false; setBusy(false); }
  }
  /** 근무가 바뀐 뒤 결과 문구. 그 달 명세가 있으면 급여에 다시 넣어 달라고 덧붙이고 '급여에 다시 넣기'를 보인다. */
  function changedMessage(text: string): { ok: boolean; text: string; reapply?: boolean } {
    return isAdmin && payrollNow.current ? { ok: true, text: `${text} 급여에 다시 넣어 주세요.`, reapply: true } : { ok: true, text };
  }
  async function review(status: 'approved' | 'rejected') {
    const row = sheetRow;
    if (!row || !canWrite() || (isAdmin && !canManageStore) || readOnly || lock.current) return;
    lock.current = true; setBusy(true); setSheetMessage(null);
    try {
      await reviewDailyWork(row, status, reviewNote);
      setSheetDate(null); setHistory(null);
      const loaded = await refetch(); await refreshPayroll();
      try { await onApplied?.(); } catch { /* 확인은 이미 저장됐다. */ }
      setMessage({ ok: true, text: !loaded ? '확인은 저장됐어요. 목록을 다시 불러와 주세요.'
        : status === 'approved' ? `${shortDate(row.work_date)} 근무를 확인했어요.` : `${shortDate(row.work_date)} 근무를 돌려보냈어요.` });
    } catch (e) { setSheetMessage(getErrorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }
  function openManual() {
    const row = sheetRow;
    if (!row || !fix || busy) return;
    pendingManual.current = { workDate: row.work_date, mode: fix.mode, clockInAt: fix.clockInAt,
      scheduleStart: attendance.detail?.plannedStart ?? null, scheduleEnd: attendance.detail?.plannedEnd ?? null };
    setMessage(null);
    closeSheet();
  }
  function showPendingManual() {
    if (!pendingManual.current) return;
    setManual(pendingManual.current); setManualOpen(true); setManualKey(key => key + 1);
    pendingManual.current = null;
  }
  /** 출퇴근 기록을 넣은 뒤(또는 결과를 모른 채 닫은 뒤): 일별 근무·월 급여를 다시 받는다. 출퇴근 캐시는 서비스가 비운다. */
  async function afterManualSaved() {
    const loaded = await refetch(); await refreshPayroll();
    try { await onApplied?.(); } catch { /* 기록은 이미 저장됐다. */ }
    if (!loaded) setMessage(changedMessage('바뀐 근무시간을 불러오지 못했어요. 목록을 다시 불러와 주세요.'));
    else if (isAdmin && payrollNow.current) setMessage(changedMessage('바뀐 근무시간을 불러왔어요.'));
  }
  function loadHistory() {
    const row = sheetRow;
    if (!row) return;
    // 늦게 온 응답이 그새 연 다른 날 시트에 섞이지 않게 한다.
    void getDailyWorkHistory(employee.store_id, employee.id, row.work_date)
      .then(rows => { if (sheetRowId.current === row.id) setHistory(rows); })
      .catch(e => { if (sheetRowId.current === row.id) setSheetMessage(getErrorMessage(e)); });
  }
  async function apply() {
    if (!canWrite() || (isAdmin && !canManageStore) || readOnly || lock.current) return;
    lock.current = true; setBusy(true); setMessage(null);
    try {
      const saved = await applyDailyPayroll(employee, yearMonth, rows, savedPayroll);
      setSavedPayroll(saved);
      // 근무가 바뀌어 더해 둔 주휴가 빠졌으면 급여 마감에서 다시 더하게 안내한다.
      const restNote = saved.weeklyRestReleased ? ' 근무가 바뀌어 주휴수당이 빠졌어요. 급여 마감에서 다시 더해 주세요.' : '';
      try { await onApplied?.(); setMessage({ ok: true, text: saved.cacheRefreshFailed ? `급여에 넣었어요. 화면을 다시 불러와 주세요.${restNote}` : `${month}월 급여에 넣었어요.${restNote || ' 공제와 명세를 확인한 뒤 정산을 끝내 주세요.'}` }); }
      catch { setMessage({ ok: true, text: '급여에 넣었어요. 급여 목록을 다시 불러와 주세요.' }); }
    } catch (e) { setMessage({ ok: false, text: getErrorMessage(e) }); }
    finally { lock.current = false; setBusy(false); }
  }
  function confirmApply() {
    Alert.alert(`${month}월 급여에 넣을까요?`, `확인한 ${rows.length}일, 세전 ${won(totals.gross)}으로 급여·공제를 계산해요.${savedPayroll ? ' 지금 명세의 고치기 전 내용은 기록에 남고, 끝낸 정산은 다시 열려요.' : ''}`,
      [{ text: '취소', style: 'cancel' }, { text: '넣기', onPress: () => void apply() }]);
  }
  function close() {
    if (busy) return;
    if (dirty) confirmDiscard(() => { bypass(); onClose?.(); }, leaveText);
    else onClose?.();
  }
  useEffect(() => { if (closeRequested) close(); }, [closeRequested]);
  const applyDisabled = busy || readOnly || loading || !payrollLoaded || !!error || !rows.length || totals.pending > 0 || dirty;
  const shownChecked = showAll ? checked : checked.slice(0, APPROVED_PREVIEW);
  return <View style={styles.flex}>
    <View style={styles.header}>
      <View style={styles.headerText}>
        <Text style={styles.title} accessibilityRole="header">{employee.name} · {month}월 근무시간</Text>
        <Text style={styles.sub}>쉬는 시간을 뺀 근무를 날마다 확인해요</Text>
      </View>
      {onClose && <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={close} disabled={busy} hitSlop={8} style={styles.close}>
        <AppIcon name="close" size={24} color={Colors.black} />
      </Pressable>}
    </View>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {readOnly && <InfoNote>미리보기에서는 넣거나 확인할 수 없어요.</InfoNote>}
      <View style={styles.card}>
        {loading && !rows.length ? <SkeletonGroup label="확인한 근무 불러오는 중" style={styles.skeleton}><Skeleton width="40%" height={14} /><Skeleton width="56%" height={28} /><Skeleton width="44%" height={12} radius={6} /></SkeletonGroup>
          : error ? <ErrorMessage message="근무시간을 불러오지 못했어요." onRetry={refetch} />
            : !rows.length ? <View style={styles.emptyCard}><Text style={styles.cardLabel}>{month}월 확인한 근무</Text><Text style={styles.emptyTitle}>아직 입력한 날이 없어요</Text></View>
              : <>
                <View style={styles.cardTop}>
                  <Text style={styles.cardLabel}>{month}월 확인한 근무</Text>
                  {toCheck.length > 0 && <Chip label={`확인할 날 ${toCheck.length}일`} tone="blue" />}
                </View>
                <NumericText style={styles.total}>{totals.minutes ? durationText(totals.minutes) : '0시간'}</NumericText>
                <Text style={styles.cardSub}>세전 <NumericText style={styles.cardNum}>{won(totals.gross)}</NumericText> · 확인한 날 {checked.length}일</Text>
              </>}
      </View>
      {isAdmin && !payrollLoaded && <Button label="월 급여 다시 불러오기" variant="text" onPress={() => void refreshPayroll()} disabled={busy} />}
      {savedPayroll && <InfoNote>지금 만든 {month}월 급여 세전 {won(Number(savedPayroll.gross))}{!savedPayroll.daily_work_snapshot ? ' · 예전 월 합계 기록은 날짜별로 나누지 않고 그대로 둬요.' : ''}</InfoNote>}
      {message && <Text accessibilityRole="alert" style={[styles.message, !message.ok && styles.messageBad]}>{message.text}</Text>}
      {message?.reapply && isAdmin && <Button label={`${month}월 급여에 다시 넣기`} variant="text" disabled={applyDisabled} onPress={confirmApply} />}
      {!error && toCheck.length > 0 && <>
        <Text style={styles.section} accessibilityRole="header">확인할 날</Text>
        <View style={styles.list}>{toCheck.map((row, i) => <DayRow key={row.id} row={row} first={i === 0} onPress={() => openSheet(row)} />)}</View>
      </>}
      {!error && checked.length > 0 && <>
        <Text style={styles.section} accessibilityRole="header">확인한 날</Text>
        <View style={styles.list}>
          {shownChecked.map((row, i) => <DayRow key={row.id} row={row} first={i === 0} onPress={() => openSheet(row)} />)}
          {checked.length > APPROVED_PREVIEW && <Pressable accessibilityRole="button" onPress={() => setShowAll(value => !value)} style={[styles.more, styles.rowBorder]}>
            <Text style={styles.moreText}>{showAll ? '접기' : `${checked.length - APPROVED_PREVIEW}일 더 보기`}</Text>
          </Pressable>}
        </View>
      </>}
    </ScrollView>
    {isAdmin && <View style={styles.footer}>
      <Button label={`확인한 날을 ${month}월 급여에 넣기`} disabled={applyDisabled} onPress={confirmApply} />
      {totals.pending > 0 && <Text style={styles.footerHint}>확인할 날을 먼저 확인해 주세요</Text>}
    </View>}
    <DailyWorkSheet visible={!!sheetRow} row={sheetRow} employeeName={employee.name} isAdmin={isAdmin} busy={busy} readOnly={readOnly}
      message={sheetMessage} history={history} reviewNote={reviewNote} attendance={attendance}
      onReviewNote={setReviewNote} onReview={status => void review(status)} onWaive={waived => void waive(waived)}
      fixAttendance={fix ? { label: fix.label, onPress: openManual } : undefined} onDismiss={showPendingManual}
      onHistory={loadHistory} onClose={() => { pendingManual.current = null; closeSheet(); }} />
    {manual && <ManualAttendanceSheet key={manualKey} visible={manualOpen} employee={{ id: employee.id, name: employee.name }} {...manual}
      onClose={() => setManualOpen(false)} onSaved={() => void afterManualSaved()} />}
  </View>;
}

const ROW_STATUS = { pending: { label: '직원이 보냄', tone: 'blue' }, rejected: { label: '돌려보냄', tone: 'gray' }, approved: null } as const;

function DayRow({ row, first, onPress }: { row: DailyWorkRecord; first: boolean; onPress: () => void }) {
  const status = ROW_STATUS[row.status];
  const minutes = Number(row.worked_minutes);
  return <Pressable accessibilityRole="button" accessibilityLabel={`${shortDate(row.work_date)} ${minutesText(minutes)}${status ? `, ${status.label}` : ''}`}
    onPress={onPress} style={({ pressed }) => [styles.row, !first && styles.rowBorder, pressed && styles.pressed]}>
    <View style={styles.rowMain}>
      <Text style={styles.rowDate}>{shortDate(row.work_date)}</Text>
      {!!row.review_note && row.status === 'rejected' && <Text style={styles.rowNote} numberOfLines={1}>사장님 메모: {row.review_note}</Text>}
    </View>
    {status && <Chip label={status.label} tone={status.tone} />}
    <NumericText style={[styles.rowValue, minutes === 0 && styles.rowOff]}>{minutesText(minutes)}</NumericText>
    <AppIcon name="chevron-forward" size={16} color={Colors.gray400} />
  </Pressable>;
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: Colors.homeCanvas },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: Spacing.screenX, paddingTop: 12, paddingBottom: 8 },
  headerText: { flex: 1, gap: 4 },
  title: { fontFamily: Fonts.wantedBold, fontSize: Type.xl, color: Colors.black },
  sub: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500 },
  close: { minWidth: 44, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center', marginTop: -10 },
  content: { paddingHorizontal: Spacing.screenX, paddingTop: 8, paddingBottom: 32, gap: 12 },
  card: { ...CardStyle, padding: 20, gap: 4 },
  skeleton: { gap: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardLabel: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray600 },
  total: { fontFamily: Fonts.geistBold, fontSize: 30, color: Colors.black, marginTop: 4 },
  cardSub: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500 },
  cardNum: { fontFamily: Fonts.geistMedium, color: Colors.gray700 },
  emptyCard: { gap: 8 },
  emptyTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.lg, color: Colors.gray500 },
  message: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, lineHeight: 19, color: Colors.action, paddingHorizontal: 4 },
  messageBad: { color: Colors.danger },
  section: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray600, paddingHorizontal: 4, marginTop: 8 },
  list: { ...CardStyle, paddingHorizontal: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingVertical: 8 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.hairline },
  pressed: { opacity: 0.6 },
  rowMain: { flex: 1, minWidth: 0, gap: 2 },
  rowDate: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  rowNote: { fontFamily: Fonts.wantedRegular, fontSize: 12.5, color: Colors.gray500 },
  rowValue: { fontFamily: Fonts.geistSemiBold, fontSize: Type.md, color: Colors.black },
  rowOff: { fontFamily: Fonts.wantedMedium, color: Colors.gray500 },
  more: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray500 },
  footer: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 6, backgroundColor: Colors.homeCanvas },
  footerHint: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'center' },
});
