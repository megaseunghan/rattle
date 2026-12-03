/**
 * M05 관리자 근무시간(파트타이머 일별 근무). 시안 WP-v1 B안, 확정 2026-12-03 (RQ-35) · docs/intent/근무-급여-세부-화면.md
 * 위 합계 카드 → '확인할 날'(직원이 보냄·돌려보냄) → '확인한 날' → '다른 날 넣기' → 맨 아래 '확인한 날을 {n}월 급여에 넣기'.
 * 줄을 누르면 하루 시트(DailyWorkSheet). 저장·확인·급여 반영 동작과 쓰기 가드는 예전과 같다.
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
import { applyDailyPayroll, dailyWorkTotals, getDailyWorkHistory, parseDailyMinutes, reviewDailyWork, saveDailyWork } from '../services/dailyWork';
import { getMyPayroll } from '../services/payroll';
import { getErrorMessage } from '../utils/error';
import { AppIcon } from '../icons/AppIcon';
import { Button } from './ui';
import { NumericText } from './ui/NumericText';
import { ErrorMessage } from './ErrorMessage';
import { Skeleton, SkeletonGroup } from './skeleton';
import { useConfirmLeave } from '../hooks/useConfirmLeave';
import { Chip, InfoNote } from './payroll/payrollUi';
import { formatKoreanDate } from './pickers';
import { durationText } from '../work/payEstimate';
import { DailyWorkSheet, minutesText, type DailySheetView } from './work/daily-work/DailyWorkSheet';

const kstToday = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
/** 확인한 날을 처음에 보여 줄 줄 수. 나머지는 '○일 더 보기'. */
const APPROVED_PREVIEW = 5;
/** 새 날 기본 근무 시간(넣은 기록이 없을 때). */
const DEFAULT_MINUTES = 8 * 60;
const DAY_OFF_NOTE = '휴무';
const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
const shortDate = (iso: string) => formatKoreanDate(iso).replace(/^\d{4}년 /, '');

/** 그 달에서 새로 넣을 수 있는 날(입사일부터 오늘까지, 이미 넣은 날 제외). 서버도 입사일 전·오늘 뒤를 막는다. */
function openDays(yearMonth: string, rows: readonly DailyWorkRecord[], today: string, joinedAt: string | null | undefined): string[] {
  if (!joinedAt) return [];
  const [year, month] = yearMonth.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const used = new Set(rows.map(row => row.work_date));
  return Array.from({ length: last }, (_, i) => `${yearMonth}-${String(i + 1).padStart(2, '0')}`)
    .filter(day => day <= today && day >= joinedAt && !used.has(day));
}

interface Draft { date: string; minutes: number; note: string }

export function DailyWorkPanel({ employee, yearMonth, payroll, isAdmin, readOnly = false, onApplied, onClose, closeRequested = 0, onBusyChange }: {
  employee: Employee; yearMonth: string; payroll?: Payroll; isAdmin: boolean; readOnly?: boolean;
  onApplied?: () => Promise<unknown>; onClose?: () => void; closeRequested?: number; onBusyChange?: (value: boolean) => void;
}) {
  const { canManageStore } = useAuth();
  const canWrite = useScopedWriteGuard([employee.store_id, employee.id, yearMonth, isAdmin, readOnly]);
  const { rows, loading, error, refetch } = useDailyWork(employee.store_id, employee.id, yearMonth);
  const month = Number(yearMonth.slice(5, 7));
  const [sheet, setSheet] = useState<{ row: DailyWorkRecord | null } | null>(null);
  const [view, setView] = useState<DailySheetView>('edit');
  const [draft, setDraft] = useState<Draft>({ date: '', minutes: DEFAULT_MINUTES, note: '' });
  const [baseline, setBaseline] = useState<Draft>(draft);
  const [reviewNote, setReviewNote] = useState('');
  const [sheetMessage, setSheetMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const sheetRowId = useRef<string | null>(null);
  const [history, setHistory] = useState<DailyWorkHistory[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [savedPayroll, setSavedPayroll] = useState(payroll);
  const [payrollLoaded, setPayrollLoaded] = useState(!isAdmin);
  const payrollRequest = useRef(0);
  const refreshPayroll = useCallback(async () => {
    if (!isAdmin) return true;
    const request = ++payrollRequest.current;
    setPayrollLoaded(false);
    try {
      const saved = await getMyPayroll(employee.id, yearMonth);
      if (request !== payrollRequest.current) return false;
      setSavedPayroll(saved ?? undefined); setPayrollLoaded(true); return true;
    } catch { return false; }
  }, [employee.id, yearMonth, isAdmin]);
  useEffect(() => { void refreshPayroll(); return () => { payrollRequest.current++; }; }, [refreshPayroll]);
  const totals = dailyWorkTotals(rows);
  const toCheck = rows.filter(row => row.status !== 'approved');
  const checked = rows.filter(row => row.status === 'approved');
  const days = openDays(yearMonth, rows, kstToday(), employee.joined_at);
  const editing = !!sheet && view === 'edit';
  const dirty = (editing && (draft.date !== baseline.date || draft.minutes !== baseline.minutes || draft.note.trim() !== baseline.note.trim()))
    || (!!sheet && view === 'review' && !!reviewNote.trim());
  /**
   * 넣은 날을 그대로 다시 저장하면 판이 바뀌고 끝낸 정산이 다시 열리므로, 바뀐 게 없으면 저장하지 않는다.
   * 저장하면 상태가 바뀌는 날(관리자가 돌려보낸 날·직원이 보낸 날을 확인으로)은 값이 같아도 저장할 수 있다.
   * 메모는 서버처럼 앞뒤 공백을 빼고 비교한다.
   */
  const unchanged = (dayOff: boolean) => {
    const row = sheet?.row;
    if (!row) return false;
    // 돌려보낸 날(다시 보냄·확인)과 관리자가 직원이 보낸 날을 확인하는 저장만 상태가 바뀐다.
    if (row.status === 'rejected' || (isAdmin && row.status === 'pending')) return false;
    const minutes = dayOff ? 0 : draft.minutes;
    const note = dayOff && !draft.note.trim() ? DAY_OFF_NOTE : draft.note.trim();
    return minutes === Number(row.worked_minutes) && note === (row.note ?? '').trim();
  };
  const leaveText = editing ? '고친 근무시간은 저장되지 않아요.' : '적은 메모는 저장되지 않아요.';
  const bypass = useConfirmLeave(dirty || busy, { blockLeave: busy });

  function openSheet(row: DailyWorkRecord | null) {
    // 새 날 기본 시간: 가장 최근에 확인한 날, 없으면 가장 최근에 일한 날(휴무 0분 제외). 돌려보낸 시간은 되도록 쓰지 않는다.
    // rows는 날짜 오름차순이라 뒤에서부터 찾는다.
    const recent = [...rows].reverse();
    const latest = recent.find(item => item.status === 'approved' && Number(item.worked_minutes) > 0) ?? recent.find(item => Number(item.worked_minutes) > 0);
    const next: Draft = row
      ? { date: row.work_date, minutes: Number(row.worked_minutes), note: row.note ?? '' }
      : { date: days[days.length - 1] ?? '', minutes: latest ? Number(latest.worked_minutes) : DEFAULT_MINUTES, note: '' };
    setDraft(next); setBaseline(next); setReviewNote(''); setHistory(null); setSheetMessage(null); setMessage(null);
    setView(row && isAdmin && row.status === 'pending' ? 'review' : 'edit');
    sheetRowId.current = row?.id ?? 'new';
    setSheet({ row });
  }
  function closeSheet() {
    if (busy) return;
    const close = () => { sheetRowId.current = null; setSheet(null); setHistory(null); setSheetMessage(null); };
    if (dirty) Alert.alert('저장하지 않고 닫을까요?', leaveText, [{ text: '계속 고치기', style: 'cancel' }, { text: '닫기', onPress: close }]);
    else close();
  }
  async function save(dayOff: boolean) {
    if (!canWrite() || (isAdmin && !canManageStore) || readOnly || lock.current || loading || error || !sheet || unchanged(dayOff)) return;
    const target = sheet.row;
    const minutes = dayOff ? 0 : draft.minutes;
    const note = dayOff && !draft.note.trim() ? DAY_OFF_NOTE : draft.note;
    try {
      if (!draft.date.startsWith(`${yearMonth}-`)) throw new Error(`${month}월 날짜를 골라 주세요.`);
      if (draft.date > kstToday()) throw new Error('오늘 뒤의 근무시간은 넣을 수 없어요.');
      parseDailyMinutes(String(minutes));
      if (!note.trim()) throw new Error('메모를 적어 주세요. 예: 휴게 1시간 빼고 넣음');
    } catch (e) { setSheetMessage(e instanceof Error ? e.message : '입력한 값을 확인해 주세요.'); return; }
    lock.current = true; setBusy(true); setSheetMessage(null);
    try {
      await saveDailyWork(employee.id, draft.date, String(minutes), note, target?.revision);
      setSheet(null); setHistory(null);
      const loaded = await refetch();
      await refreshPayroll();
      try { await onApplied?.(); } catch { /* 하루 기록은 이미 저장됐다. 저장 안내를 유지한다. */ }
      setMessage({ ok: true, text: !loaded ? '저장은 완료됐어요. 목록을 다시 불러와 주세요.'
        : isAdmin ? `${shortDate(draft.date)} ${minutesText(minutes)}으로 저장했어요.` : '관리자 확인 대기로 제출했어요.' });
    } catch (e) { setSheetMessage(getErrorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }
  async function review(status: 'approved' | 'rejected') {
    const row = sheet?.row;
    if (!row || !canWrite() || (isAdmin && !canManageStore) || readOnly || lock.current) return;
    lock.current = true; setBusy(true); setSheetMessage(null);
    try {
      await reviewDailyWork(row, status, reviewNote);
      setSheet(null); setHistory(null);
      const loaded = await refetch(); await refreshPayroll();
      try { await onApplied?.(); } catch { /* 확인은 이미 저장됐다. */ }
      setMessage({ ok: true, text: !loaded ? '확인은 저장됐어요. 목록을 다시 불러와 주세요.'
        : status === 'approved' ? `${shortDate(row.work_date)} 근무를 확인했어요.` : `${shortDate(row.work_date)} 근무를 돌려보냈어요.` });
    } catch (e) { setSheetMessage(getErrorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }
  function loadHistory() {
    const row = sheet?.row;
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
      try { await onApplied?.(); setMessage({ ok: true, text: saved.cacheRefreshFailed ? '급여에 넣었어요. 화면을 다시 불러와 주세요.' : `${month}월 급여에 넣었어요. 공제와 명세를 확인한 뒤 정산을 끝내 주세요.` }); }
      catch { setMessage({ ok: true, text: '급여에 넣었어요. 급여 목록을 다시 불러와 주세요.' }); }
    } catch (e) { setMessage({ ok: false, text: getErrorMessage(e) }); }
    finally { lock.current = false; setBusy(false); }
  }
  function close() {
    if (busy) return;
    if (dirty) Alert.alert('저장하지 않고 닫을까요?', leaveText, [{ text: '계속 고치기', style: 'cancel' }, { text: '닫기', onPress: () => { bypass(); onClose?.(); } }]);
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
      {!error && !loading && <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || readOnly || !days.length }} disabled={busy || readOnly || !days.length}
        onPress={() => openSheet(null)} style={styles.addDay}>
        <Text style={[styles.addDayText, (readOnly || !days.length) && styles.addDayOff]}>{days.length ? '다른 날 넣기' : employee.joined_at ? '이 달에 더 넣을 날이 없어요' : '입사일을 정하면 날을 넣을 수 있어요'}</Text>
      </Pressable>}
    </ScrollView>
    {isAdmin && <View style={styles.footer}>
      <Button label={`확인한 날을 ${month}월 급여에 넣기`} disabled={applyDisabled}
        onPress={() => Alert.alert(`${month}월 급여에 넣을까요?`, `확인한 ${rows.length}일, 세전 ${won(totals.gross)}으로 급여·공제를 계산해요.${savedPayroll ? ' 지금 명세의 고치기 전 내용은 기록에 남고, 끝낸 정산은 다시 열려요.' : ''}`, [{ text: '취소', style: 'cancel' }, { text: '넣기', onPress: () => void apply() }])} />
      {totals.pending > 0 && <Text style={styles.footerHint}>확인할 날을 먼저 확인해 주세요</Text>}
    </View>}
    <DailyWorkSheet visible={!!sheet} row={sheet?.row ?? null} days={days} view={view} date={draft.date} minutes={draft.minutes} note={draft.note}
      reviewNote={reviewNote} isAdmin={isAdmin} busy={busy} readOnly={readOnly} message={sheetMessage} history={history}
      saveDisabled={unchanged(false)} dayOffDisabled={unchanged(true)}
      onDate={date => setDraft(value => ({ ...value, date }))} onMinutes={minutes => setDraft(value => ({ ...value, minutes }))}
      onNote={note => setDraft(value => ({ ...value, note }))} onReviewNote={setReviewNote} onView={setView}
      onSave={dayOff => void save(dayOff)} onReview={status => void review(status)} onHistory={loadHistory} onClose={closeSheet} />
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
  addDay: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  addDayText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  addDayOff: { color: Colors.gray400 },
  footer: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 6, backgroundColor: Colors.homeCanvas },
  footerHint: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'center' },
});
