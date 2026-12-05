/* design-system: DESIGN.md 「직원 정보 수정(S05)」 — 줄 + 아래 시트. 시트에서 확인하면 그 항목만 바로 저장하고 '저장했어요'를 보여 준다. */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AppIcon } from '../../icons/AppIcon';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Radius, Spacing, Type } from '../../../constants/designTokens';
import type { Employee, Store } from '../../../types';
import { getErrorMessage } from '../../utils/error';
import { InfoRow, RowGroup } from '../join/InfoRows';
import { GrayNotice } from '../join/GrayNotice';
import { choiceTitle, INCOME_CHOICES, WEEKLY_REST_CHOICES } from '../join/ChoiceList';
import { accountText, minimumWageMessage, probationText, wageCheckDate } from '../join/approvalValues';
import { koreanDate } from '../../utils/regularWages';
import { formatDuration, formatKoreanDate } from '../pickers';
import { EmployeeInfoSheets, type EmployeeSheetKey } from './EmployeeInfoSheets';
import { ResignSheet } from './ResignSheet';
import type { WageChangeValue } from './EmployeeSheets';
import { probationConditionsOf, probationConditionText, showsDependents, weeklyMinutesOf, type EmployeePatch } from './employeeInfoValues';
import { conditionsOf, answersOf, probationMinimumNotice } from '../join/probationValues';

export type EmployeeStoreDefaults = Pick<Store, 'default_probation_months' | 'default_probation_rate' | 'payroll_close_day'>;

export interface EmployeeInfoModalProps {
  employee: Employee;
  store?: EmployeeStoreDefaults | null;
  onClose: () => void;
  /** 한 항목 저장. 저장된 직원을 돌려주면 화면 값을 바로 바꾼다. */
  onSave: (patch: EmployeePatch) => Promise<Employee | void>;
  onChangeWage: (value: WageChangeValue) => Promise<void>;
  /** 없으면 '계좌 보기'를 보이지 않는다(사장·본인만, 질문함 #49). */
  onReveal?: () => Promise<string | null>;
  /** 없으면 직원 삭제를 보이지 않는다(권한). 마지막 근무일(YYYY-MM-DD)을 받아 저장한 뒤 직원에서 뺀다. */
  onDeactivate?: (resignedOn: string) => Promise<unknown>;
  /** 점장 본인 줄: 연락처·계좌(이름·휴대폰·계좌)만 고치고 급여 조건·세금·수습은 보기만 한다(권한 표 2026-12-03). */
  contactOnly?: boolean;
}

/** 점장 본인이 직접 고칠 수 있는 항목(연락처·계좌). 나머지는 사장이 바꾼다. */
const CONTACT_SHEETS: readonly EmployeeSheetKey[] = ['name', 'phone', 'account'];

const SAVED_TOAST_MS = 1800;

export function EmployeeInfoModal({ employee, store, onClose, onSave, onChangeWage, onReveal, onDeactivate, contactOnly = false }: EmployeeInfoModalProps) {
  const [current, setCurrent] = useState(employee);
  useEffect(() => { setCurrent(employee); }, [employee]);
  const [sheet, setSheet] = useState<EmployeeSheetKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [resigning, setResigning] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  function showToast(message: string) {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => { if (mounted.current) setToast(null); }, SAVED_TOAST_MS);
  }
  async function run(action: () => Promise<void>, failTitle: string, fallback: string) {
    if (busy) return;
    setBusy(true);
    try { await action(); if (mounted.current) { setSheet(null); showToast('저장했어요'); } }
    catch (e) { if (mounted.current) Alert.alert(failTitle, getErrorMessage(e, fallback)); }
    finally { if (mounted.current) setBusy(false); }
  }
  const save = (patch: EmployeePatch) => run(async () => {
    const saved = await onSave(patch);
    // 저장 응답은 employees 원본 행이라 급여 열(현재 유효 이력 기준)은 화면 값을 유지한다.
    if (mounted.current) setCurrent(value => (saved ? { ...saved, base_salary: value.base_salary, hourly_wage: value.hourly_wage,
      non_taxable: value.non_taxable, wage_history_missing: value.wage_history_missing } : { ...value, ...patch }));
    if ('account_number' in patch) setRevealed(null);
  }, '저장하지 못했어요', '저장하지 못했어요. 다시 시도해 주세요.');
  const changeWage = (value: WageChangeValue) => run(async () => {
    try { await onChangeWage(value); }
    catch (e) { if (e instanceof Error && e.name === 'WageChangeOutcomeUnknownError' && mounted.current) setSheet(null); throw e; }
  }, '급여를 바꾸지 못했어요', '급여를 바꾸지 못했어요. 다시 시도해 주세요.');

  async function reveal() {
    if (revealed) { setRevealed(null); return; }
    if (!onReveal) return;
    try {
      const number = await onReveal();
      if (!mounted.current) return;
      if (number) setRevealed(number);
      else Alert.alert('계좌번호', '저장된 계좌번호가 없어요.');
    } catch (e) { if (mounted.current) Alert.alert('계좌번호', getErrorMessage(e, '계좌번호를 불러오지 못했어요. 다시 시도해 주세요.')); }
  }
  async function deactivate(resignedOn: string) {
    if (!onDeactivate || busy) return;
    setBusy(true);
    try { await onDeactivate(resignedOn); if (mounted.current) { setResigning(false); onClose(); } }
    catch (e) { if (mounted.current) Alert.alert('삭제하지 못했어요', getErrorMessage(e, '다시 시도해 주세요.')); }
    finally { if (mounted.current) setBusy(false); }
  }

  return <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={() => { if (!busy) onClose(); }}>
    {/* 모달은 별도 창이라 바깥 SafeAreaProvider 값을 받지 못한다. 안에서 다시 재야 닫기 버튼이 상태 표시줄을 피한다. */}
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
    <SafeAreaView style={styles.page} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.top}>
        <Pressable accessibilityRole="button" accessibilityLabel="닫기" disabled={busy} onPress={onClose} style={styles.back}>
          <AppIcon name="chevron-back" size={24} color={Colors.black} />
        </Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">{current.name}</Text>
        <Text style={styles.sub}>{current.user_id ? '합류한 계정이 연결돼 있어요.' : '연결된 계정이 없어요.'}</Text>
        {contactOnly && <GrayNotice message="본인 급여 조건·세금·수습은 사장님이 바꿔요. 이름·휴대폰·계좌는 직접 고칠 수 있어요." />}
        <EmployeeRows employee={current} storeRate={store?.default_probation_rate ?? null} disabled={busy}
          onOpen={contactOnly ? (key => { if (CONTACT_SHEETS.includes(key)) setSheet(key); }) : setSheet} canOpen={key => !contactOnly || CONTACT_SHEETS.includes(key)}
          revealed={revealed} onReveal={onReveal ? () => void reveal() : undefined} />
        {onDeactivate && <Pressable accessibilityRole="button" disabled={busy} onPress={() => setResigning(true)} style={({ pressed }) => [styles.delete, pressed && styles.pressed]}>
          <Text style={styles.deleteText}>직원 삭제</Text>
        </Pressable>}
      </ScrollView>
      {!!toast && <View style={styles.toast} pointerEvents="none" accessibilityLiveRegion="polite" accessibilityRole="alert">
        <AppIcon name="checkmark-circle" size={18} color={Colors.white} /><Text style={styles.toastText}>{toast}</Text>
      </View>}
      <EmployeeInfoSheets sheet={sheet} employee={current} store={store} busy={busy} onClose={() => { if (!busy) setSheet(null); }}
        onSave={patch => void save(patch)} onChangeWage={value => void changeWage(value)} />
      {onDeactivate && <ResignSheet visible={resigning} name={current.name} joinedAt={current.joined_at} today={koreanDate()} busy={busy}
        onClose={() => { if (!busy) setResigning(false); }} onConfirm={date => void deactivate(date)} />}
    </SafeAreaView>
    </SafeAreaProvider>
  </Modal>;
}

function EmployeeRows({ employee, storeRate, disabled, onOpen, canOpen, revealed, onReveal }: {
  employee: Employee; storeRate: number | null; disabled: boolean; onOpen: (sheet: EmployeeSheetKey) => void;
  canOpen: (sheet: EmployeeSheetKey) => boolean;
  revealed: string | null; onReveal?: () => void;
}) {
  const part = employee.employment_type === 'part_time';
  const minutes = weeklyMinutesOf(employee);
  const minimum = minimumWageMessage({ isPart: part, hourly: part ? employee.hourly_wage : null, monthly: part ? null : employee.base_salary,
    weeklyMinutes: minutes, weeklyRestIncluded: employee.weekly_rest_included }, wageCheckDate(employee.joined_at ?? '', koreanDate()));
  const row = (label: string, value: string, sheet?: EmployeeSheetKey, numeric?: boolean) =>
    <InfoRow label={label} value={value || '아직 안 정했어요'} tone={value ? 'normal' : 'none'} numeric={numeric && !!value}
      disabled={disabled} onPress={sheet && canOpen(sheet) ? () => onOpen(sheet) : undefined} />;
  const won = (value: number | null | undefined) => value != null ? `${Number(value).toLocaleString('ko-KR')}원` : '';
  const rest = employee.weekly_rest_included == null ? '' : choiceTitle(WEEKLY_REST_CHOICES, employee.weekly_rest_included ? 'included' : 'separate');
  return <>
    <RowGroup title="기본">
      {row('이름', employee.name, 'name')}
      {row('휴대폰', employee.phone ?? '', 'phone')}
      {row('근무 형태', part ? '파트타이머' : '직원')}
    </RowGroup>
    <RowGroup title="급여">
      {part ? row('시급', won(employee.hourly_wage), 'wage', true) : row('월 기본급', won(employee.base_salary), 'wage', true)}
      {!!minimum && <GrayNotice message={minimum} />}
      {!part && row('월 비과세 금액', won(employee.non_taxable), undefined, true)}
      {part && row('주휴수당', rest, 'rest')}
      {part && row('주 근무시간', formatDuration(minutes), 'hours', true)}
      {row('입사일', employee.joined_at ? formatKoreanDate(employee.joined_at) : '', 'joined')}
    </RowGroup>
    <RowGroup title="세금">
      {row('소득 구분', choiceTitle(INCOME_CHOICES, employee.income_type ?? 'employee'), 'income')}
      {showsDependents(employee) && row('부양가족', `${employee.dependents}명`, 'dependents', true)}
    </RowGroup>
    <RowGroup title="수습">
      {row('수습 적용', probationText({ is_probation: employee.is_probation, probation_ends_on: employee.probation_ends_on, probation_rate: employee.probation_rate ?? null }, storeRate), 'probation')}
      <ProbationConditionRows employee={employee} storeRate={storeRate} row={row} />
    </RowGroup>
    <RowGroup title="계좌">
      {row('급여 계좌', revealed ? `${employee.bank_name ?? ''} ${revealed}`.trim() : accountText(employee.bank_name ?? '', '', employee.account_last4), 'account')}
      {!!employee.account_last4 && onReveal && <Pressable accessibilityRole="button" onPress={onReveal} disabled={disabled} style={({ pressed }) => [styles.reveal, pressed && styles.pressed]}>
        <Text style={styles.revealText}>{revealed ? '계좌 숨기기' : '계좌 보기'}</Text>
      </Pressable>}
    </RowGroup>
  </>;
}

/**
 * 수습 중인 직원의 조건 두 답(확정 시안 O7)과 최저임금 안내. 서버에 칸이 없으면 그리지 않는다.
 * 이미 수습 중인데 답하지 않은 직원은 줄을 눌러 답하게만 하고 강제로 묻지 않는다.
 */
function ProbationConditionRows({ employee, storeRate, row }: {
  employee: Employee; storeRate: number | null;
  row: (label: string, value: string, sheet?: EmployeeSheetKey) => ReactElement;
}) {
  const conditions = probationConditionsOf(employee);
  if (!employee.is_probation || !conditions) return null;
  const part = employee.employment_type === 'part_time';
  const rate = employee.probation_rate ?? storeRate ?? 0.9;
  const notice = probationMinimumNotice({ isPart: part, hourlyWage: part ? employee.hourly_wage : null, monthlySalary: part ? null : employee.base_salary,
    weeklyMinutes: weeklyMinutesOf(employee), weeklyRestIncluded: employee.weekly_rest_included },
  rate, wageCheckDate(employee.joined_at ?? '', koreanDate()), conditionsOf(answersOf(conditions)));
  return <>
    {row('수습 조건', probationConditionText(conditions), 'probation')}
    {notice && <GrayNotice title={notice.title || undefined} message={notice.body} />}
  </>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: Colors.white },
  top: { paddingHorizontal: 8, minHeight: 48, justifyContent: 'center' },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: Spacing.screenX, paddingBottom: 48 },
  title: { fontFamily: Fonts.wantedBold, fontSize: 24, lineHeight: 32, color: Colors.black },
  sub: { marginTop: 4, fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  reveal: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 2 },
  revealText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.action },
  delete: { marginTop: 32, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.lg, backgroundColor: Colors.chipBg },
  deleteText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.negative },
  pressed: { opacity: 0.7 },
  toast: { position: 'absolute', alignSelf: 'center', bottom: 40, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 10, borderRadius: Radius.pill, backgroundColor: Colors.gray900 },
  toastText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.white },
});
