/* Hallmark · genre: modern-minimal · macrostructure: Workbench · design-system: DESIGN.md · designed-as-app
 * 매입 등록 확정 시안 S29 v2 A안(2026-11-30): 상단 바 '매장 › 매입 등록' → 맨 위 합계 카드(합계·개수) → 매입일·거래처 → 적은 내용(품목별 · 금액별)
 * → 증빙 사진(사장·점장·정규직) → 고정 지출에 추가(사장·점장·정규직, 권한 표 ③ 2026-12-03) · 아래 고정 '저장하기'.
 * 뒤로 가면 임시 저장 시트, 다시 열면 '적다 만 매입' 시트(기기 안·사용자·매장별, docs/intent/매입-등록-화면.md). */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Alert, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { useAuth } from '../../lib/contexts/AuthContext';
import { usePurchases } from '../../lib/hooks/usePurchases';
import { useIngredients } from '../../lib/hooks/useIngredients';
import { usePurchaseCategories } from '../../lib/hooks/usePurchaseCategories';
import { usePurchaseTypes } from '../../lib/hooks/usePurchaseTypes';
import { useCategories } from '../../lib/hooks/useCategories';
import { useStorePermissions } from '../../lib/hooks/useStorePermissions';
import { usePreviewWriteGuard } from '../../lib/hooks/usePreviewWriteGuard';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { usePurchaseTempDrafts } from '../../lib/hooks/usePurchaseTempDrafts';
import { usePurchaseRecurringExpense } from '../../lib/hooks/usePurchaseRecurringExpense';
import { PurchaseWriteError } from '../../lib/services/purchases';
import { getErrorMessage, UserFacingError } from '../../lib/utils/error';
import { disposeEvidenceCache } from '../../lib/media/evidencePicker';
import type { EvidenceSelection } from '../../lib/types/evidence';
import type { PurchaseTempDraft } from '../../lib/types/purchaseTempDrafts';
import { EvidenceStagingPanel } from '../../lib/components/EvidenceStagingPanel';
import { EvidencePanel, type EvidenceUploadStatus } from '../../lib/components/EvidencePanel';
import { PurchaseReceiptRows, type ReceiptDraftRow } from '../../lib/components/PurchaseReceiptRows';
import { PurchaseHeaderCard, dateFromIso, dateLabel, isoDate } from '../../lib/components/purchase/PurchaseHeaderCard';
import { AmountLine, EntryModeHeader, type EntryMode } from '../../lib/components/purchase/PurchaseEntryInputs';
import { PurchaseMonthCheck } from '../../lib/components/purchase/PurchaseMonthCheck';
import { QuickIngredientSheet } from '../../lib/components/purchase/QuickIngredientSheet';
import { PurchaseRecurringCard } from '../../lib/components/purchase/PurchaseRecurringCard';
import { PurchaseDraftsSheet, PurchaseLeaveSheet } from '../../lib/components/purchase/PurchaseDraftSheets';
import { BlueNotice, CardHeader, FieldError, InlineToast, PurchaseCard, PurchaseSaveBar, PurchaseTotalCard, UndoToast, ui, useBarToast, useKeyboardScroll, won } from '../../lib/components/purchase/PurchaseUi';
import { StoreAppBar } from '../../lib/components/StoreAppBar';
import { LedgerNote } from '../../lib/components/ledger/LedgerNote';
import { SkeletonRows } from '../../lib/components/skeleton';
import { isBlankReceiptRow, validatePurchaseDraft, type DraftErrors } from '../../lib/utils/purchaseDraft';
import { entryCount, fromTempDraftRows, toTempDraftRows } from '../../lib/utils/purchaseTempDraft';
import { defaultRepeatDay, purchaseRecurringStartMonth } from '../../lib/utils/purchaseRecurring';

/** 저장 완료 알림을 보여준 뒤 목록으로 돌아가기까지의 시간 */
const SAVED_TOAST_MS = 900;
/** 품목을 뺀 뒤 '되돌리기'를 보여주는 시간 */
const UNDO_MS = 4000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseInitialDate(value?: string): Date {
  return value && ISO_DATE.test(value) ? dateFromIso(value) : new Date();
}

/**
 * idle: 입력 중 · saving: 매입 저장 요청 중(고정 지출 넣는 중 포함) · uploading: 매입 저장 후 사진 올리는 중
 * locked: 저장 결과를 알 수 없어 내역 확인 전까지 잠금 · retry: 없었다고 확인해 다시 저장 가능 · done: 끝(목록으로 이동 중)
 */
type SaveState = 'idle' | 'saving' | 'uploading' | 'locked' | 'retry' | 'done';
type TempDrafts = ReturnType<typeof usePurchaseTempDrafts>;

export default function NewPurchaseScreen() {
  const { user, store, storeRole, canReadFinancials, devPreviewMode } = useAuth();
  return <NewPurchaseEntry key={`${user?.id}:${store?.id}:${storeRole}:${canReadFinancials}:${devPreviewMode}`} />;
}

/** 열 때 적다 만 매입이 있으면 먼저 묻는다. 이어서 적기를 고르면 그 내용으로 입력 화면을 새로 연다. */
function NewPurchaseEntry() {
  const temp = usePurchaseTempDrafts();
  const [resumed, setResumed] = useState<PurchaseTempDraft | null>(null);
  const [sheet, setSheet] = useState(false);
  const asked = useRef(false);
  // 시트가 뜨기 전에 이미 적기 시작했다면 묻지 않는다(적던 것을 덮지 않게).
  const typing = useRef(false);
  useEffect(() => {
    if (!temp.loaded || asked.current) return;
    asked.current = true;
    if (temp.drafts.length && !typing.current) setSheet(true);
  }, [temp.loaded, temp.drafts.length]);
  return <>
    <NewPurchaseContent key={resumed?.id ?? 'new'} draft={resumed} temp={temp} typing={typing} />
    <PurchaseDraftsSheet visible={sheet} drafts={temp.drafts} onNew={() => setSheet(false)}
      onResume={draft => { setResumed(draft); setSheet(false); }}
      onRemove={draft => { temp.remove(draft.id).catch(() => Alert.alert('임시 저장을 지우지 못했어요', '잠시 뒤 다시 지워 주세요.')); }} />
  </>;
}

function NewPurchaseContent({ draft, temp, typing }: { draft: PurchaseTempDraft | null; temp: TempDrafts; typing: MutableRefObject<boolean> }) {
  const { user, store, canReadFinancials, devPreviewMode } = useAuth();
  const { canManageStock } = useStorePermissions();
  const canAttach = canManageStock && canReadFinancials && devPreviewMode === 'self';
  const { canWrite } = usePreviewWriteGuard();
  const recurring = usePurchaseRecurringExpense();
  const purchaseTypes = usePurchaseTypes();
  const purchaseCategories = usePurchaseCategories();
  const params = useLocalSearchParams<{ date?: string }>();
  const calendarDate = params.date && ISO_DATE.test(params.date) ? params.date : undefined;
  // 처음 날짜는 한 번만 정한다. 렌더마다 다시 계산하면 자정이 지난 뒤 손대지 않아도 바뀐 것으로 판단한다.
  const [date, setDate] = useState(() => (draft ? dateFromIso(draft.date) : parseInitialDate(calendarDate)));
  const month = isoDate(date).slice(0, 7);
  const inventory = useIngredients();
  const ingredientCategories = useCategories();
  // 임시 저장 ID와 고정 지출 규칙 ID는 화면에서 한 번 정해 다시 저장·다시 넣기에도 같은 값을 쓴다.
  const [tempId] = useState(() => draft?.id ?? Crypto.randomUUID());
  const [ruleId] = useState(() => Crypto.randomUUID());

  const preferenceKey = 'purchase-entry-mode:' + user?.id;
  const [mode, setMode] = useState<EntryMode>(draft?.mode ?? 'items');
  const interacted = useRef(!!draft);
  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(preferenceKey).then(value => {
      if (active && !interacted.current && value === 'amounts') setMode(value);
    }).catch(() => {});
    return () => { active = false; };
  }, [preferenceKey]);

  const [supplier, setSupplier] = useState(draft?.supplier ?? '');
  const [amounts, setAmounts] = useState<Record<string, string>>(draft?.amounts ?? {});
  const [chosenType, setChosenType] = useState(draft?.type ?? '');
  const [repeatDay, setRepeatDay] = useState<number | null>(draft?.repeatDay ?? null);
  const category = purchaseCategories.categories.includes('식자재') ? '식자재' : purchaseCategories.categories[0];
  const type = purchaseTypes.types.includes('수기') ? '수기'
    : purchaseTypes.types.includes(chosenType) ? chosenType : purchaseTypes.types.length === 1 ? purchaseTypes.types[0] : '';

  // 품목 줄. 맨 아래 빈 줄(blankRow)은 상태에 두지 않고 화면에서 붙인다. 거기 적기 시작하면 상태로 옮기고 새 빈 줄이 붙는다.
  const [manual, setManual] = useState<ReceiptDraftRow[]>(() => draft ? fromTempDraftRows(draft.rows, 'draft') : []);
  const [edits, setEdits] = useState<Record<string, Partial<ReceiptDraftRow>>>({});
  const counter = useRef(0);
  const merged = useMemo(() => manual.map(row => ({ ...row, ...edits[row.id] })), [manual, edits]);
  const rows = useMemo(() => merged.filter(row => !row.removed), [merged]);
  // 저장·검증·중복 확인은 적은 줄만 본다.
  const filledRows = useMemo(() => rows.filter(row => !isBlankReceiptRow(row)), [rows]);
  // 맨 아래 줄이 이미 비어 있으면(적었다가 지운 줄) 그 줄이 빈 줄 노릇을 한다.
  const blankId = 'manual-' + (counter.current + 1);
  const lastRow = rows[rows.length - 1];
  const displayRows = lastRow && isBlankReceiptRow(lastRow) ? rows : [...rows, { id: blankId, name: '', amount: '', quantity: '' }];
  const amountRows = purchaseCategories.categories.map(name => ({ category: name, value: amounts[name] ?? '' }));
  const total = mode === 'amounts' ? amountRows.reduce((sum, row) => sum + (Number(row.value) || 0), 0)
    : rows.reduce((sum, row) => sum + (/^\d+$/.test(row.amount) ? Number(row.amount) : 0), 0);
  const count = entryCount(mode, rows, mode === 'amounts' ? Object.fromEntries(amountRows.map(row => [row.category, row.value])) : {});

  const [errors, setErrors] = useState<DraftErrors>({ rows: {} });
  const clearErrors = () => setErrors(previous => previous.supplier || previous.form || Object.keys(previous.rows).length ? { rows: {} } : previous);
  function changeRow(id: string, patch: Partial<ReceiptDraftRow>) {
    clearErrors();
    // 맨 아래 빈 줄의 ID는 늘 'manual-(counter+1)'이다. 렌더 때 값이 아니라 지금 값으로 비교해, 늦게 불린 콜백도 같은 줄로 본다.
    if (id === 'manual-' + (counter.current + 1)) {
      // 맨 아래 빈 줄에 적기 시작했다. 같은 ID로 상태에 넣어 입력칸이 그대로 이어지고, 다음 빈 줄은 새 ID로 붙는다.
      counter.current += 1;
      setManual(previous => [...previous, { id, name: '', amount: '', quantity: '', ...patch }]);
      return;
    }
    setEdits(previous => ({ ...previous, [id]: { ...previous[id], ...patch } }));
  }
  // 이어서 적은 재고 품목이 그사이 지워졌으면 연결을 풀고 이름만 남긴다. 재고 목록은 나눠 받으므로 ID로 따로 묻는다.
  // 확인에 실패하면 그대로 둔다(저장할 때 서버가 다시 확인한다).
  const { checkIngredients } = temp;
  useEffect(() => {
    const ids = (draft?.rows ?? []).flatMap(row => row.ingredient ? [row.ingredient.id] : []);
    if (!ids.length) return;
    let active = true;
    checkIngredients(ids).then(known => {
      if (!active || ids.every(id => known.has(id))) return;
      setManual(previous => previous.map(row => row.ingredient && !known.has(row.ingredient.id)
        ? { ...row, ingredient: undefined, inputName: row.ingredient.name, unit: row.unit ?? row.ingredient.unit } : row));
    }).catch(() => { /* 서버 저장 때 다시 확인한다 */ });
    return () => { active = false; };
  }, [draft, checkIngredients]);

  // 밀어서 뺀 품목은 잠깐 되돌릴 수 있다. 확인 창 대신 되돌리기로 실수를 막는다.
  const [undo, setUndo] = useState<{ id: string; message: string } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current); }, []);
  // 밀기 제스처 콜백은 그 줄이 처음 그려질 때 값을 들고 있을 수 있다. 알림 이름은 지금 줄 내용으로 정한다.
  const mergedRef = useRef(merged);
  mergedRef.current = merged;
  function removeRow(stale: ReceiptDraftRow) {
    const row = mergedRef.current.find(item => item.id === stale.id) ?? stale;
    const name = (row.ingredient?.name ?? row.inputName ?? row.name).trim();
    changeRow(row.id, { removed: true });
    setUndo({ id: row.id, message: name ? `'${name}' 품목을 뺐어요` : '빈 품목을 뺐어요' });
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndo(null), UNDO_MS);
  }
  function undoRemove() {
    if (!undo) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    changeRow(undo.id, { removed: false });
    setUndo(null);
  }

  // 증빙: 저장 전에는 기기 캐시에만 둔다. 이 화면이 캐시 수명을 소유한다. 임시 저장에는 넣지 않는다.
  const [stagedEvidence, setStagedEvidence] = useState<EvidenceSelection[]>([]);
  const [pickingEvidence, setPickingEvidence] = useState(false);
  const ownedEvidence = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; ownedEvidence.current.forEach(disposeEvidenceCache); }; }, []);
  function updateStagedEvidence(next: EvidenceSelection[]) {
    const uris = new Set(next.map(file => file.uri));
    for (const file of stagedEvidence) if (!uris.has(file.uri)) { disposeEvidenceCache(file.uri); ownedEvidence.current.delete(file.uri); }
    next.forEach(file => ownedEvidence.current.add(file.uri));
    setStagedEvidence(next);
  }

  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savedPurchaseId, setSavedPurchaseId] = useState<string>();
  const [upload, setUpload] = useState<EvidenceUploadStatus>({ pending: 0, failed: 0, uploading: 0 });
  const [retrySignal, setRetrySignal] = useState(0);
  const [toast, setToast] = useState('');
  const [monthCheck, setMonthCheck] = useState(false);
  // 월 확인 창을 열 때만 이 달 목록을 받는다(openMonthCheck가 캐시를 비우고 최신으로 받는다).
  const ledger = usePurchases(month, monthCheck);
  const writeLock = useRef(false);
  const formLocked = saveState !== 'idle' && saveState !== 'retry';

  /** 임시 저장으로 남길 내용. 증빙 사진은 담지 않는다. */
  const buildTempDraft = useCallback((): PurchaseTempDraft => ({
    id: tempId, savedAt: new Date().toISOString(), date: isoDate(date), supplier: supplier.trim(), mode, type: chosenType,
    rows: toTempDraftRows(merged), amounts: Object.fromEntries(Object.entries(amounts).filter(([, value]) => !!value)), repeatDay,
  }), [tempId, date, supplier, mode, chosenType, merged, amounts, repeatDay]);
  // 처음 연 내용(새로 적기는 빈 칸, 이어서 적기는 그 임시 저장)과 다를 때만 나갈 때 묻는다. 입력 방식만 바꾼 것은 묻지 않는다.
  const contentKey = (value: PurchaseTempDraft) => JSON.stringify([value.date, value.supplier, value.type, value.rows, value.amounts, value.repeatDay]);
  const [baseline] = useState(() => contentKey(buildTempDraft()));
  const hasDraft = stagedEvidence.length > 0 || contentKey(buildTempDraft()) !== baseline;
  useEffect(() => { if (hasDraft) typing.current = true; }, [hasDraft, typing]);

  // 거래처·품목·금액 중 하나라도 적었을 때만 임시 저장을 권한다(사진만·날짜만 바꾼 것은 빈 임시 저장이 된다).
  const hasTempContent = !!supplier.trim() || entryCount('items', merged.filter(row => !row.removed), {}) > 0 || entryCount('amounts', [], amounts) > 0;
  const [leavePrompt, setLeavePrompt] = useState<{ leave: () => void } | null>(null);
  const [tempSaving, setTempSaving] = useState(false);
  const afterLeaveSheet = useRef<(() => void) | null>(null);
  const canAskTempSave = saveState === 'idle' || saveState === 'retry';
  // 저장 결과를 모르면(locked) 고친 게 없어도 묻는다: 이어서 적고 바로 저장한 경우 임시 저장이 남아 두 번 들어갈 수 있다.
  const bypassLeaveGuard = useConfirmLeave((hasDraft && saveState !== 'done') || saveState === 'locked' || pickingEvidence, {
    blockLeave: saveState === 'saving' || pickingEvidence,
    message: saveState === 'uploading' ? '매입은 저장했어요. 지금 나가면 아직 못 올린 사진은 다시 골라야 해요.' : '지금 나가면 입력한 매입 내용과 고른 사진이 사라져요.',
    onConfirm: saveState === 'locked' ? askLeaveWhileUnknown
      : canAskTempSave && hasTempContent ? leave => { Keyboard.dismiss(); setLeavePrompt({ leave }); } : undefined,
  });
  /** 저장 결과를 모를 때는 '저장 안 됨'으로 단정하지 않고 내역 확인을 먼저 권한다. 이어서 적던 임시 저장은 지우지 않는다. */
  function askLeaveWhileUnknown(leave: () => void) {
    Keyboard.dismiss();
    Alert.alert('저장됐는지 아직 몰라요', `매입 내역에서 먼저 확인해 주세요.${draft ? ' 이어서 적던 임시 저장은 남아 있어요. 내역에 있으면 임시 저장을 지워 주세요.' : ''}`, [
      { text: '나가기', style: 'destructive', onPress: () => leaveNow(leave) },
      { text: '내역 확인', onPress: openMonthCheck },
    ]);
  }
  function closeLeaveSheet(then?: () => void) {
    afterLeaveSheet.current = then ?? null;
    setLeavePrompt(null);
  }
  function leaveNow(leave: () => void) { bypassLeaveGuard(); leave(); }
  async function saveTempAndLeave() {
    if (!leavePrompt || tempSaving) return;
    setTempSaving(true);
    try {
      await temp.save(buildTempDraft());
      if (!alive.current) return;
      const { leave } = leavePrompt;
      closeLeaveSheet(() => leaveNow(leave));
    } catch {
      if (alive.current) Alert.alert('임시 저장하지 못했어요', '다시 시도하거나, 저장하지 않고 나가 주세요.');
    } finally { if (alive.current) setTempSaving(false); }
  }

  const leaving = useRef(false);
  const navigateSaved = useCallback(() => {
    if (!alive.current || leaving.current) return;
    leaving.current = true;
    bypassLeaveGuard();
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: '/purchases', params: { month } });
  }, [bypassLeaveGuard, month]);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (leaveTimer.current) clearTimeout(leaveTimer.current); }, []);
  const finish = useCallback((message: string) => {
    setSaveState('done');
    setToast(message);
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(navigateSaved, SAVED_TOAST_MS);
  }, [navigateSaved]);

  // 사진 업로드가 모두 끝나면 완료, 남은 사진이 모두 실패면 [나가기 | 다시 올리기]
  const failureAsked = useRef(false);
  const onUploadStatus = useCallback((status: EvidenceUploadStatus) => setUpload(status), []);
  useEffect(() => {
    if (saveState !== 'uploading') return;
    if (upload.pending === 0) { finish('매입을 저장했어요.'); return; }
    const stuck = upload.failed === upload.pending || (!!upload.blocked && upload.uploading === 0);
    if (!stuck || failureAsked.current) return;
    failureAsked.current = true;
    Alert.alert('매입은 저장했어요', `사진 ${upload.pending}장을 올리지 못했어요. 지금 나가면 이 사진은 다시 골라야 해요.`, [
      { text: '나가기', style: 'cancel', onPress: navigateSaved },
      { text: '다시 올리기', onPress: () => { failureAsked.current = false; setRetrySignal(n => n + 1); } },
    ]);
  }, [saveState, upload, finish, navigateSaved]);

  /** 매입이 저장된 뒤: 이어서 적던 임시 저장을 지우고, 고른 경우 고정 지출에 넣는다(실패하면 다시 넣을지 묻는다). */
  async function afterPurchaseSaved(): Promise<void> {
    if (draft) void temp.remove(tempId).catch(() => { /* 남아도 다음에 지우기로 정리할 수 있다. */ });
    if (repeatDay === null || !recurring.canAdd) return;
    // 다시 넣을 때도 처음 시각으로 시작 월을 정해 같은 규칙 ID가 같은 내용이 되게 한다.
    const now = new Date();
    for (;;) {
      try {
        await recurring.add({ ruleId, purchaseDate: isoDate(date), supplier, amount: total, day: repeatDay, now });
        return;
      } catch (error) {
        if (!alive.current) return;
        if (error instanceof UserFacingError) {
          // 서버가 거절한 것: 다시 보내도 같으므로 이유만 알린다.
          await new Promise<void>(resolve => Alert.alert('매입은 저장했어요', `고정 지출에는 넣지 못했어요. ${error.message}`, [
            { text: '확인', onPress: () => resolve() },
          ], { cancelable: false }));
          return;
        }
        // 응답이 끊긴 것: 들어갔을 수도 있다. 같은 규칙 ID로 다시 넣어도 두 번 생기지 않는다.
        const again = await new Promise<boolean>(resolve => Alert.alert('매입은 저장했어요', '고정 지출에 넣었는지 확인하지 못했어요. 다시 넣을까요?', [
          { text: '넘어가기', style: 'cancel', onPress: () => resolve(false) },
          { text: '다시 넣기', onPress: () => resolve(true) },
        ], { cancelable: false }));
        if (!again || !alive.current) return;
      }
    }
  }

  async function handleSubmit() {
    if (formLocked || writeLock.current || pickingEvidence || !store || !canWrite()) return;
    const checked = validatePurchaseDraft({
      supplier, mode, rows: filledRows, amountRows, total, type, category,
      categories: purchaseCategories.categories,
      taxonomyReady: !purchaseCategories.loading && !purchaseTypes.loading && !purchaseTypes.error && !purchaseCategories.error,
    });
    if (!checked.ok) { setErrors(checked.errors); return; }
    Keyboard.dismiss();
    writeLock.current = true; setSaveState('saving'); setErrors({ rows: {} });
    try {
      let result: { purchaseId?: string };
      try {
        result = await ledger.addWithItems({ date: isoDate(date), supplier: supplier.trim(), type, ...checked.payload, returnId: true });
      } catch (error) {
        if (alive.current) handleWriteFailure(error);
        return;
      }
      if (!alive.current) return;
      void AsyncStorage.setItem(preferenceKey, mode).catch(() => {});
      await afterPurchaseSaved();
      if (!alive.current) return;
      if (!stagedEvidence.length) { finish('매입을 저장했어요.'); return; }
      if (!result.purchaseId) {
        setSaveState('done');
        Alert.alert('매입은 저장했어요', '사진은 올리지 못했어요. 매입 상세에서 다시 붙여 주세요.', [{ text: '확인', onPress: navigateSaved }]);
        return;
      }
      setSavedPurchaseId(result.purchaseId);
      setUpload({ pending: stagedEvidence.length, failed: 0, uploading: 0 });
      setSaveState('uploading');
    } finally { writeLock.current = false; }
  }
  function handleWriteFailure(error: unknown) {
    if (error instanceof PurchaseWriteError && error.outcome === 'unknown') {
      setSaveState('locked');
      Alert.alert('저장됐는지 확인이 필요해요', '응답이 끊겨 저장 여부를 알 수 없어요. 같은 매입이 두 번 들어가지 않게 매입 내역을 먼저 확인해 주세요.', [
        { text: '닫기', style: 'cancel' },
        { text: '내역 확인', onPress: openMonthCheck },
      ]);
      return;
    }
    setSaveState(previous => previous === 'saving' ? 'idle' : previous);
    Alert.alert('저장하지 못했어요', error instanceof PurchaseWriteError ? '입력한 내용과 사진은 그대로 있어요. 다시 저장해 주세요.' : getErrorMessage(error), [
      { text: '닫기', style: 'cancel' },
      { text: '다시 저장', onPress: () => { void handleSubmitRef.current(); } },
    ]);
  }
  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;

  function openMonthCheck() {
    ledger.reloadFresh();
    setMonthCheck(true);
  }
  function askFound() {
    Alert.alert('방금 매입이 목록에 있었나요?', `${dateLabel(date)} · ${supplier.trim()} · ${won(total)}원`, [
      { text: '있었어요', onPress: () => { void confirmAlreadySaved(); } },
      { text: '없었어요', onPress: () => setSaveState('retry') },
    ]);
  }
  async function confirmAlreadySaved() {
    setSaveState('saving');
    await afterPurchaseSaved();
    if (!alive.current) return;
    finish(stagedEvidence.length ? '이미 저장된 매입이에요. 사진은 매입 상세에서 다시 붙여 주세요.' : '이미 저장된 매입이에요. 목록으로 돌아가요.');
  }
  function closeMonthCheck() {
    setMonthCheck(false);
    if (Platform.OS !== 'ios') askFound();
  }

  const [linkRow, setLinkRow] = useState<{ id: string; name: string; unit?: string } | null>(null);
  const [quickAdding, setQuickAdding] = useState(false);
  async function handleQuickAdd(input: { name: string; category: string; unit: string }) {
    if (!input.name.trim()) { Alert.alert('품목 이름을 입력해 주세요'); return; }
    if (!store || !linkRow || quickAdding || !canWrite()) return;
    setQuickAdding(true);
    try {
      const created = await inventory.create({ store_id: store.id, name: input.name.trim(), category: input.category, unit: input.unit, current_stock: 0, min_stock: 0, last_price: 0 });
      if (!alive.current) return;
      changeRow(linkRow.id, { ingredient: created, inputName: created.name });
      setLinkRow(null);
    } catch (error) {
      Alert.alert('품목을 등록하지 못했어요', getErrorMessage(error));
    } finally { if (alive.current) setQuickAdding(false); }
  }

  const { scrollRef, focusInput, onScroll } = useKeyboardScroll();
  const { onBarLayout, toastBottom } = useBarToast();
  const uploaded = upload.pending ? stagedEvidence.length - upload.pending : stagedEvidence.length;
  const saveLabel = saveState === 'saving' ? '저장 중…'
    : saveState === 'uploading' ? `사진 올리는 중 ${Math.min(uploaded + 1, stagedEvidence.length)}/${stagedEvidence.length}`
    : saveState === 'retry' ? '다시 저장' : '저장하기';
  const taxonomyLoading = purchaseCategories.loading || purchaseTypes.loading;
  const taxonomyFailed = !!(purchaseCategories.error || purchaseTypes.error);
  const showTypes = !purchaseTypes.types.includes('수기') && purchaseTypes.types.length > 1;
  // 거래처·금액이 없으면 저장을 끄고 이유를 한 줄로 알린다. 분류를 못 불러왔으면 위 안내가 다시 불러오기를 맡는다.
  const missing = !supplier.trim() ? '거래처를 고르면 저장할 수 있어요' : total <= 0 ? '금액을 적으면 저장할 수 있어요' : '';
  const canSubmit = !formLocked && !pickingEvidence && !missing && !taxonomyLoading && !taxonomyFailed;
  const startMonth = purchaseRecurringStartMonth(isoDate(date));

  return <SafeAreaView edges={['top']} style={styles.container}>
    <StoreAppBar name={store?.name ?? '매장'} title="매입 등록" onBack={() => { if (saveState !== 'saving' && !pickingEvidence) router.back(); }} />
    <PurchaseTotalCard total={total} count={count} unit={mode === 'amounts' ? '카테고리' : '품목'} />
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView ref={scrollRef} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={ui.scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        <View pointerEvents={formLocked ? 'none' : 'auto'} onTouchStart={() => { interacted.current = true; }}>
          <PurchaseHeaderCard date={date} onDateChange={next => { clearErrors(); setDate(next); }} supplier={supplier} pickedFromCalendar={draft ? undefined : calendarDate}
            onSupplierChange={name => { clearErrors(); setSupplier(name); }} storeId={store?.id} supplierError={errors.supplier} disabled={formLocked} />
          {showTypes && <PurchaseCard padded>
            <CardHeader title="매입 유형" />
            <View style={styles.typeRow}>{purchaseTypes.types.map(name => <TouchableOpacity key={name} accessibilityRole="radio"
              accessibilityState={{ checked: name === type }} onPress={() => { clearErrors(); setChosenType(name); }} style={[styles.typeChip, type === name && styles.typeChipOn]}>
              <Text style={[styles.typeText, type === name && styles.typeTextOn]}>{name}</Text></TouchableOpacity>)}</View>
          </PurchaseCard>}
          <PurchaseCard padded label="매입 입력" style={styles.entryCard}>
            <EntryModeHeader mode={mode} onChange={next => { interacted.current = true; clearErrors(); setMode(next); }} />
            {taxonomyFailed && <LedgerNote text="매입 카테고리를 불러오지 못했어요" actionLabel="다시 불러오기"
              onAction={() => { void purchaseCategories.refetch(); void purchaseTypes.refetch(); }} />}
            {!taxonomyFailed && purchaseCategories.loading && <SkeletonRows count={2} label="매입 카테고리를 불러오고 있어요" avatar={false} card={false} />}
            {!taxonomyFailed && !purchaseCategories.loading && (mode === 'amounts'
              ? amountRows.map(row => <AmountLine key={row.category} label={row.category} value={row.value} onFocus={focusInput}
                onChange={value => { clearErrors(); setAmounts(previous => ({ ...previous, [row.category]: value })); }} />)
              : <>
                <PurchaseReceiptRows categories={purchaseCategories.categories} defaultCategory={category} rows={displayRows} change={changeRow} remove={removeRow} errors={errors.rows}
                  inventory={inventory.data} complete={!inventory.loading && !inventory.hasMore && !inventory.error} storeId={store?.id ?? ''}
                  used={(id, rowId) => filledRows.some(row => row.id !== rowId && row.ingredient?.id === id)} focus={focusInput}
                  create={(row, name) => setLinkRow({ id: row.id, name, unit: row.unit })} />
              </>)}
            <FieldError message={errors.form} />
          </PurchaseCard>
        </View>
        {canAttach && (saveState === 'uploading' && savedPurchaseId && store
          ? <EvidencePanel variant="purchase" target={{ kind: 'purchase', id: savedPurchaseId, storeId: store.id }} initialSelections={stagedEvidence}
            onStatusChange={onUploadStatus} retrySignal={retrySignal} />
          : <EvidenceStagingPanel files={stagedEvidence} onChange={updateStagedEvidence} disabled={formLocked} onPickingChange={setPickingEvidence} />)}
        {!taxonomyFailed && !purchaseCategories.loading && <PurchaseRecurringCard canAdd={recurring.canAdd} day={repeatDay} defaultDay={defaultRepeatDay(isoDate(date))}
          startMonthLabel={`${Number(startMonth.slice(5, 7))}월`} onChange={next => { interacted.current = true; setRepeatDay(next); }} disabled={formLocked} />}
      </ScrollView>
      {saveState === 'locked' && <BlueNotice message="저장됐는지 먼저 확인해 주세요." action="내역 확인" onAction={openMonthCheck} />}
      <PurchaseSaveBar label={saveLabel} onLayout={onBarLayout} hint={formLocked || taxonomyLoading || taxonomyFailed ? undefined : missing || undefined}
        accessibilityLabel={saveState === 'retry' ? '매입 다시 저장' : saveState === 'saving' || saveState === 'uploading' ? saveLabel : '매입 저장'}
        disabled={!canSubmit} onPress={() => { void handleSubmit(); }} />
    </KeyboardAvoidingView>
    <InlineToast message={toast} bottom={toastBottom(true)} />
    {!toast && <UndoToast message={undo?.message ?? ''} bottom={toastBottom(true)} onUndo={undoRemove} />}
    <PurchaseMonthCheck visible={monthCheck} monthLabel={`${date.getMonth() + 1}월`} purchases={ledger.purchases} loading={ledger.loading} error={ledger.error}
      onRetry={() => { void ledger.refetch(); }} onClose={closeMonthCheck} onClosed={askFound} />
    <QuickIngredientSheet visible={!!linkRow} initialName={linkRow?.name ?? ''} initialUnit={linkRow?.unit} categories={ingredientCategories.categories} adding={quickAdding}
      onCancel={() => setLinkRow(null)} onSubmit={input => { void handleQuickAdd(input); }} />
    <PurchaseLeaveSheet visible={!!leavePrompt} saving={tempSaving} hasPhotos={stagedEvidence.length > 0}
      onSaveAndLeave={() => { void saveTempAndLeave(); }}
      onLeave={() => { const prompt = leavePrompt; if (prompt) closeLeaveSheet(() => leaveNow(prompt.leave)); }}
      onKeep={() => closeLeaveSheet()}
      onDismiss={() => { const then = afterLeaveSheet.current; afterLeaveSheet.current = null; then?.(); }} />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  entryCard: { paddingHorizontal: 20 },
  typeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  typeChip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: Colors.homeBorder, justifyContent: 'center' },
  typeChipOn: { borderColor: Colors.primary, backgroundColor: Colors.tinted },
  typeText: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.gray600 },
  typeTextOn: { color: Colors.action },
});
