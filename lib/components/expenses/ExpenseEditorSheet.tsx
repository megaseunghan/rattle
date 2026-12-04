/**
 * 비용 적기·고치기 시트(S06 v2). 예전 비용 패널(ExpensesPanel)의 저장 규칙을 그대로 옮겼다.
 * - 적기: 분류 다섯 버튼(고정비·공과금·마케팅·시설보수·기타, 사장·점장·정규직, 파트타이머는 이 시트를 열지 않음) + 이름 + 금액 + '쓴 날'(달력에서 누른 날, 이 달 안·오늘까지만 바꿀 수 있음).
 * - 고정비는 매달 반복 일정 편집기(RecurringFixedExpensesPanel)로 넘긴다.
 * - 저장 후 시트를 닫지 않고 증빙 첨부를 보인다('완료'로 닫기). 고치기에서 '항목 삭제'.
 * - 예전 월 단위 고정비 이월은 날짜를 모두 골라야 이번 달로 전체 복사한다(일부만 저장하지 않음).
 * - 고정비의 '다음 달 변경 예정' 표시는 반복 편집기가 맡는다.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import type { ExpenseCategory } from '../../../types';
import type { DatedExpense } from '../../types/expenses';
import { useAuth } from '../../contexts/AuthContext';
import type { useRecurringFixedExpenses } from '../../hooks/useRecurringFixedExpenses';
import type { useExpenses } from '../../hooks/useExpenses';
import { formatDayLabel, formatWon } from '../../calendar/monthGrid';
import { daysInMonth } from '../../work/dates';
import { canEditCategory, EXPENSE_CATEGORIES, expenseIconOf, type ExpenseEntry } from '../../expenses/expenseMonth';
import { validateExpenseDate } from '../../utils/expenseDate';
import { getErrorMessage, UserFacingError } from '../../utils/error';
import { confirmDiscard } from '../../utils/confirmDiscard';
import { AppIcon } from '../../icons/AppIcon';
import { EvidencePanel } from '../EvidencePanel';
import { RecurringFixedExpensesPanel, type FixedExpenseEditorHandle } from '../RecurringFixedExpensesPanel';
import { Field } from '../ui';
import { SheetModal } from '../ui/SheetModal';
import { LedgerIcon } from '../ledger/LedgerRow';

export interface ExpenseEditorHandle {
  /** 달력에서 누른 날에 새 비용 적기. category를 주면 그 분류를 미리 고른다. */
  openAdd: (date: string, category?: ExpenseCategory) => void;
  /** 목록·분류 카드의 줄 고치기 */
  openEntry: (entry: ExpenseEntry) => void;
  /** 예전 월 단위 고정비를 날짜를 정해 이번 달로 전체 복사 */
  openCopy: () => void;
  /** 이번 달 발생분이 없는 반복 고정비 규칙 고치기(적을 수 있는 사람) */
  openRule: (ruleId: string) => void;
}

export interface ExpenseEditorSheetProps {
  yearMonth: string;
  today: string;
  canWrite: boolean;
  ledger: ReturnType<typeof useExpenses>;
  /** 반복 고정비 규칙(편집용, 화면이 한 번만 받아 넘긴다) */
  recurring: ReturnType<typeof useRecurringFixedExpenses>;
  /** 이번 달에 보이는 예전 월 단위 고정비 이월 */
  legacyCarried: readonly DatedExpense[];
  onChanged: () => Promise<void>;
  onSaved?: (message: string) => void;
}

type Mode = 'add' | 'edit' | 'copy';

/** 'YYYY-MM-DD' ↔ 기기 Date(그날 정오, 시간대 경계 피하기) */
const toDate = (value: string) => new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)), 12);
/** 연 시점 입력값과 비교해 '적던 내용'이 있는지 본다(닫을 때 버릴지 묻기, UX 검토 2번). */
/** '기타'(2026-12-04)는 무엇에 쓴 돈인지 이름에 적는다(새 칸 없음). */
const ETC_NAME_PLACEHOLDER = '예: 명절 수당';
const ETC_NAME_HELP = '무엇에 쓴 돈인지 적어 주세요. 예: 명절 수당, 퇴직금 나눠 넣기, 직원 식대';
const entrySnapshot = (category: ExpenseCategory | null, name: string, amount: string, date: string) => JSON.stringify([category, name, amount, date]);
const copySnapshot = (dates: Record<string, string>) => JSON.stringify(dates);
const fromDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const ExpenseEditorSheet = forwardRef<ExpenseEditorHandle, ExpenseEditorSheetProps>(function ExpenseEditorSheet(
  { yearMonth, today, canWrite, ledger, recurring, legacyCarried, onChanged, onSaved }, ref) {
  const { store, user, storeRole, canManageStore, devPreviewMode } = useAuth();
  const fixedEditor = useRef<FixedExpenseEditorHandle>(null);
  const [visible, setVisible] = useState(false);
  const [mode, setMode] = useState<Mode>('add');
  const [category, setCategory] = useState<ExpenseCategory | null>(null);
  const [editing, setEditing] = useState<DatedExpense | null>(null);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  /** 열린 날짜 고르기: 'entry'(쓴 날) 또는 복사할 고정비 ID */
  const [picker, setPicker] = useState<string | null>(null);
  const [copyDates, setCopyDates] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [savedId, setSavedId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  /** 시트를 연 순간의 입력값. 지금 값과 다르면 닫을 때 버릴지 묻는다. */
  const openedRef = useRef('');
  /** '고정비'를 골라 이 시트를 닫는 중이면 예약한 범위(identity). 다 닫힌 뒤(onDismiss) 같은 범위일 때만 반복 편집기를 연다.
   * iOS는 닫히는 중인 모달 위에 새 모달을 띄우지 못해 바로 열면 편집기가 안 보인다. */
  const fixedAfterClose = useRef<string | null>(null);

  // 계정·매장·권한·달이 바뀌면 열린 시트를 닫는다(다른 매장에 잘못 저장하지 않게).
  const identity = `${user?.id ?? ''}:${store?.id ?? ''}:${storeRole}:${canManageStore}:${devPreviewMode}:${yearMonth}`;
  const scopeRef = useRef(identity);
  scopeRef.current = identity;
  useEffect(() => { fixedAfterClose.current = null; setVisible(false); }, [identity]);

  function reset(next: Mode) {
    fixedAfterClose.current = null;
    setMode(next); setSavedId(undefined); setError(''); setPicker(null);
  }
  function onSheetDismiss() {
    const reserved = fixedAfterClose.current;
    fixedAfterClose.current = null;
    // 닫히는 사이 계정·매장·권한·달이 바뀌었으면 열지 않는다.
    if (reserved !== null && reserved === scopeRef.current) fixedEditor.current?.openNew();
  }

  useImperativeHandle(ref, () => ({
    openAdd: (day, preset) => {
      if (!canWrite) return;
      if (preset === '고정비') { fixedEditor.current?.openNew(); return; }
      reset('add'); setCategory(preset ?? null); setEditing(null); setName(''); setAmount(''); setDate(day);
      openedRef.current = entrySnapshot(preset ?? null, '', '', day); setVisible(true);
    },
    openEntry: entry => {
      if (!canEditCategory(entry.category, canWrite)) return;
      if (entry.kind === 'recurring') {
        const rule = recurring.data?.rules.find(item => item.id === entry.ruleId);
        if (rule) fixedEditor.current?.openRule(rule);
        else Alert.alert('고정비를 불러오는 중이에요', '잠시 뒤 다시 눌러 주세요.');
        return;
      }
      const item = entry.expense;
      if (!item) return;
      if (item.category === '고정비') { fixedEditor.current?.openSource(item); return; }
      reset('edit'); setCategory(item.category); setEditing(item); setName(item.name); setAmount(String(item.amount));
      setDate(item.occurred_on ?? '');
      openedRef.current = entrySnapshot(item.category, item.name, String(item.amount), item.occurred_on ?? ''); setVisible(true);
    },
    openRule: ruleId => {
      const rule = canWrite ? recurring.data?.rules.find(item => item.id === ruleId) : undefined;
      if (rule) fixedEditor.current?.openRule(rule);
    },
    openCopy: () => {
      if (!canWrite || legacyCarried.length === 0) return;
      const empty: Record<string, string> = Object.fromEntries(legacyCarried.map(item => [item.id, '']));
      reset('copy'); setCategory('고정비'); setEditing(null); setCopyDates(empty);
      openedRef.current = copySnapshot(empty); setVisible(true);
    },
  }), [canWrite, recurring.data, legacyCarried]);

  /** 저장한 뒤(증빙 붙이기 단계)에는 묻지 않는다. */
  const dirty = !savedId && (mode === 'copy' ? copySnapshot(copyDates) : entrySnapshot(category, name, amount, date)) !== openedRef.current;
  function close() {
    if (savingRef.current) return;
    if (dirty) { confirmDiscard(() => setVisible(false)); return; }
    setVisible(false);
  }

  function pickCategory(next: ExpenseCategory) {
    if (next === '고정비') {
      if (!canWrite) return;
      const toFixed = () => { fixedAfterClose.current = scopeRef.current; setVisible(false); };
      if (dirty) confirmDiscard(toFixed); else toFixed();
      return;
    }
    setCategory(next); setError('');
  }

  async function saveCopy(savedIdentity: string) {
    try {
      if (legacyCarried.some(item => !copyDates[item.id])) throw new UserFacingError('모든 고정비의 날짜를 골라 주세요.');
      const dates = legacyCarried.map(item => ({ id: item.id, occurred_on: validateExpenseDate(copyDates[item.id] ?? '') }));
      if (dates.some(item => !item.occurred_on.startsWith(`${yearMonth}-`))) throw new UserFacingError('모든 날짜를 이 달 안으로 정해 주세요.');
      savingRef.current = true; setSaving(true);
      await ledger.copyCarriedFixedExpenses(dates);
      if (scopeRef.current === savedIdentity) { setVisible(false); onSaved?.('고정비를 이번 달로 옮겼어요'); }
    } catch (e) { if (scopeRef.current === savedIdentity) setError(getErrorMessage(e)); }
    finally { savingRef.current = false; setSaving(false); }
  }

  async function save() {
    if (savingRef.current) return;
    if (savedId) { setVisible(false); return; }
    const savedIdentity = identity;
    if (mode === 'copy') { await saveCopy(savedIdentity); return; }
    if (!category) { setError('분류를 골라 주세요.'); return; }
    const trimmed = name.trim();
    const value = Number(amount.replace(/,/g, ''));
    if (!trimmed) { setError('이름을 적어 주세요.'); return; }
    if (!Number.isFinite(value) || value <= 0) { setError('금액을 확인해 주세요.'); return; }
    try {
      if (date || !editing || editing.occurred_on) validateExpenseDate(date);
      // 새로 적을 때만 오늘 뒤를 막는다. 이미 오늘 뒤 날짜로 적힌 비용은 그 날짜 그대로 고칠 수 있다.
      if (date && date > today && date !== editing?.occurred_on) throw new UserFacingError('오늘 이후 날짜에는 적을 수 없어요.');
    } catch (e) { setError(getErrorMessage(e)); return; }
    setError('');
    savingRef.current = true; setSaving(true);
    try {
      if (editing) {
        await ledger.update(editing.id, { name: trimmed, amount: value, ...(date ? { occurred_on: date } : {}) });
        if (scopeRef.current === savedIdentity) { setVisible(false); onSaved?.('비용을 고쳤어요'); }
      } else {
        const created = await ledger.add({ category, name: trimmed, amount: value, occurred_on: date });
        if (scopeRef.current === savedIdentity) { setEditing(created); setSavedId(created.id); onSaved?.('비용을 적었어요'); }
      }
    } catch (e) {
      if (scopeRef.current === savedIdentity) setError(getErrorMessage(e, '저장하지 못했어요. 다시 시도해 주세요.'));
    } finally { savingRef.current = false; setSaving(false); }
  }

  function confirmDelete(id: string, onDeleted?: () => void) {
    const deleteIdentity = identity;
    Alert.alert('이 비용을 지울까요?', '지우면 되돌릴 수 없어요.', [
      { text: '취소', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: async () => {
        if (scopeRef.current !== deleteIdentity || savingRef.current) return;
        try { await ledger.remove(id); if (scopeRef.current === deleteIdentity) { onDeleted?.(); onSaved?.('비용을 지웠어요'); } }
        catch (e) { Alert.alert('지우지 못했어요', getErrorMessage(e, '잠시 뒤 다시 시도해 주세요.')); }
      } },
    ]);
  }

  const locked = saving || !!savedId;
  const title = mode === 'copy' ? '고정비 이번 달로 옮기기' : mode === 'edit' ? `${category ?? ''} 고치기` : '비용 적기';
  const monthStart = toDate(`${yearMonth}-01`);
  const lastDay = `${yearMonth}-${String(daysInMonth(yearMonth)).padStart(2, '0')}`;
  const latestAllowed = [lastDay < today ? lastDay : today, editing?.occurred_on?.startsWith(`${yearMonth}-`) ? editing.occurred_on : '']
    .reduce((a, b) => (b > a ? b : a));
  const monthEnd = toDate(latestAllowed);
  const pickerStart = latestAllowed;

  return <>
    {canWrite && <RecurringFixedExpensesPanel ref={fixedEditor} rowsVisible={false} recurring={recurring} yearMonth={yearMonth}
      legacyExpenses={[...ledger.expenses, ...ledger.carriedFixedExpenses]} onChanged={onChanged}
      onDeleteSource={(id, onDeleted) => confirmDelete(id, onDeleted)} />}
    <SheetModal visible={visible} onRequestClose={close} onDismiss={onSheetDismiss}>
      <KeyboardAvoidingView style={s.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.sheet} testID="expense-editor">
          <View style={s.header}>
            <TouchableOpacity onPress={close} disabled={saving} accessibilityRole="button" style={s.headerAction} hitSlop={8}>
              <Text style={s.cancel}>취소</Text>
            </TouchableOpacity>
            <Text style={s.title}>{title}</Text>
            <TouchableOpacity onPress={() => { void save(); }} disabled={saving} accessibilityRole="button" accessibilityLabel="비용 저장"
              accessibilityState={{ disabled: saving, busy: saving }} style={s.headerAction}>
              {saving ? <ActivityIndicator size="small" color={Colors.primary} /> : <Text style={s.save}>{savedId ? '완료' : '저장'}</Text>}
            </TouchableOpacity>
          </View>
          <ScrollView style={s.body} keyboardShouldPersistTaps="handled" contentContainerStyle={s.fields}>
            {mode === 'copy' ? <>
              <Text style={s.hint}>지난달까지 적은 고정비를 이 달 비용으로 옮겨요. 금액은 그대로이고, 모두 날짜를 정해야 저장돼요.</Text>
              {legacyCarried.map(item => <View key={item.id}>
                <Pressable onPress={() => setPicker(open => (open === item.id ? null : item.id))} disabled={locked} accessibilityRole="button"
                  accessibilityLabel={`${item.name} 날짜 ${copyDates[item.id] ? formatDayLabel(copyDates[item.id]) : '고르기 전'}, 고르기`} style={s.dateRow}>
                  <Text style={s.dateLabel} numberOfLines={1}>{item.name} · {formatWon(item.amount)}</Text>
                  <Text style={[s.dateValue, !copyDates[item.id] && s.datePlaceholder]}>{copyDates[item.id] ? formatDayLabel(copyDates[item.id]) : '날짜 고르기'}</Text>
                  <AppIcon name="chevron-down" size={16} color={Colors.gray500} />
                </Pressable>
                {picker === item.id && !locked && <DatePicker value={toDate(copyDates[item.id] || pickerStart)} min={monthStart} max={monthEnd}
                  onChange={next => setCopyDates(prev => ({ ...prev, [item.id]: fromDate(next) }))} onDone={() => setPicker(null)} />}
              </View>)}
            </> : <>
              {mode === 'add' && <View style={s.categories} accessibilityRole="radiogroup" accessibilityLabel="분류">
                {EXPENSE_CATEGORIES.map(item => {
                  const allowed = canEditCategory(item, canWrite);
                  const on = category === item;
                  const icon = expenseIconOf(item);
                  return <Pressable key={item} onPress={() => pickCategory(item)} disabled={!allowed || locked} accessibilityRole="radio"
                    accessibilityLabel={item} accessibilityState={{ selected: on, disabled: !allowed }}
                    style={[s.category, on && s.categoryOn, !allowed && s.categoryOff]}>
                    <LedgerIcon name={icon.name} tone={allowed ? icon.tone : 'gray'} size={32} />
                    <Text style={[s.categoryText, on && s.categoryTextOn, !allowed && s.categoryTextOff]}>{item}</Text>
                  </Pressable>;
                })}
              </View>}
              <Field editable={!locked} label="이름" value={name} onChangeText={setName}
                placeholder={category === '기타' ? ETC_NAME_PLACEHOLDER : '예: 인스타그램 광고, 전기 요금'}
                helpText={category === '기타' ? ETC_NAME_HELP : undefined} />
              <Field editable={!locked} label="금액" value={amount} onChangeText={setAmount} placeholder="0" keyboardType="numeric" />
              <Pressable onPress={() => setPicker(open => (open === 'entry' ? null : 'entry'))} disabled={locked} accessibilityRole="button"
                accessibilityLabel={`쓴 날 ${date ? formatDayLabel(date) : '날짜 모름'}, 바꾸기`} style={s.dateRow}>
                <Text style={s.dateLabel}>쓴 날</Text>
                <Text style={s.dateValue}>{date ? formatDayLabel(date) : '날짜 모름'}</Text>
                <AppIcon name="chevron-down" size={16} color={Colors.gray500} />
              </Pressable>
              {editing && !editing.occurred_on && <Text style={s.hint}>예전에 날짜 없이 적은 비용이에요. 확인한 날짜만 정해 주세요. 비워 두면 이 달 비용으로 남아요.</Text>}
              {picker === 'entry' && !locked && <DatePicker value={toDate(date || pickerStart)} min={monthStart} max={monthEnd}
                onChange={next => setDate(fromDate(next))} onDone={() => setPicker(null)} />}
              {savedId && <Text style={s.hint}>저장했어요. 영수증을 붙이거나 완료를 눌러 주세요.</Text>}
              {editing && store ? <EvidencePanel key={editing.id} target={{ kind: 'expense', id: editing.id, storeId: store.id }} disabled={saving} initiallyExpanded={!!savedId} />
                : <Text style={s.hint}>저장한 뒤 영수증 사진·PDF를 붙일 수 있어요.</Text>}
              {mode === 'edit' && !!editing && <TouchableOpacity disabled={saving} accessibilityRole="button" accessibilityLabel={`${editing.name} 지우기`}
                style={s.deleteRow} onPress={() => confirmDelete(editing.id, () => setVisible(false))}>
                <Text style={s.deleteText}>항목 삭제</Text>
              </TouchableOpacity>}
            </>}
            {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </SheetModal>
  </>;
});

function DatePicker({ value, min, max, onChange, onDone }: { value: Date; min: Date; max: Date; onChange: (date: Date) => void; onDone: () => void }) {
  if (Platform.OS !== 'ios') {
    return <DateTimePicker value={value} minimumDate={min} maximumDate={max} mode="date" display="default"
      onChange={(event, next) => { onDone(); if (event.type === 'set' && next) onChange(next); }} />;
  }
  return <View style={s.wheel}>
    <DateTimePicker testID="expense-date-wheel" value={value} minimumDate={min} maximumDate={max} mode="date" display="spinner"
      locale="ko-KR" themeVariant="light" onChange={(_, next) => { if (next) onChange(next); }} />
    <TouchableOpacity accessibilityRole="button" style={s.wheelDone} onPress={onDone}><Text style={s.wheelDoneText}>완료</Text></TouchableOpacity>
  </View>;
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: Colors.overlay },
  sheet: { backgroundColor: Colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 22, paddingBottom: 36 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: Colors.hairline },
  headerAction: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  title: { fontFamily: Fonts.wantedBold, fontSize: 17, color: Colors.black },
  cancel: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray500 },
  save: { fontFamily: Fonts.wantedBold, fontSize: 15, color: Colors.action },
  body: { maxHeight: 560 },
  fields: { gap: 14, paddingTop: 14, paddingBottom: 8 },
  categories: { flexDirection: 'row', gap: 8 },
  category: { flex: 1, minHeight: 76, borderRadius: 14, backgroundColor: Colors.gray50, alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1.5, borderColor: 'transparent' },
  categoryOn: { backgroundColor: Colors.bg, borderColor: Colors.action },
  categoryOff: { opacity: 0.5 },
  categoryText: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray700 },
  categoryTextOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.action },
  categoryTextOff: { color: Colors.gray400 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, borderRadius: 12, backgroundColor: Colors.gray50, paddingHorizontal: 14 },
  dateLabel: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  dateValue: { flex: 1, textAlign: 'right', fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  datePlaceholder: { fontFamily: Fonts.wantedMedium, color: Colors.gray400 },
  wheel: { borderRadius: 12, backgroundColor: Colors.gray50 },
  wheelDone: { alignSelf: 'flex-end', minHeight: 44, minWidth: 64, justifyContent: 'center', alignItems: 'center' },
  wheelDoneText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
  deleteRow: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 4 },
  deleteText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.danger },
  error: { fontFamily: Fonts.wantedMedium, fontSize: 13, lineHeight: 20, color: Colors.negative },
});
