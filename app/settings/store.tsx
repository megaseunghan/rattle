/* design-system: DESIGN.md — S39 매장 정보 v2(2026-12-03 확정): 줄 + 아래 시트, 그 줄만 바로 저장. S38 일 정산 시간은 '마감 시간' 시트로 합침. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { resetToStoreList } from '../../lib/navigation/tabsHome';
import { Colors } from '../../constants/colors';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { getErrorMessage } from '../../lib/utils/error';
import { deleteOwnedStore, updateStoreClosingTime, updateStoreInfo } from '../../lib/services/stores';
import { sharePayrollCsv } from '../../lib/services/payrollExport';
import { formatRestoreDeadline } from '../../lib/utils/storeDeletion';
import { countStoreFill, STORE_FILL_GROUPS } from '../../lib/utils/storeFill';
import { useRoleSettings } from '../../lib/hooks/useRoleSettings';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { useStoreFill, useStoreFillRole } from '../../lib/components/store-fill/useStoreFill';
import { READ_ONLY_TIP } from '../../lib/components/store-fill/storeFillCopy';
import { InlineToast } from '../../lib/components/purchase/PurchaseUi';
import { AppBar } from '../../lib/components/ui';
import { CardTip, InfoNote, SettingRow, SettingsCard, TextAction } from '../../lib/components/store-settings/SettingParts';
import { ClosingTimeSheet, TextValueSheet } from '../../lib/components/store-settings/StoreInfoSheets';
import { StoreDeleteDialog } from '../../lib/components/store-settings/StoreDeleteDialog';
import { closingHourLabel, closingRowLabel, closingTimeValue, parseClosingHour } from '../../lib/components/store-settings/closingTime';
import { visibilitySummary } from '../../lib/components/store-settings/visibilityCopy';
import { useFlashToast } from '../../lib/components/store-settings/useFlashToast';

type InfoSheet = 'name' | 'address' | 'close';
const SAVE_FAILED = '저장하지 못했어요. 다시 시도해 주세요.';

export default function StoreInfoScreen() {
  const { store, user, access, canManageStore, refreshStore } = useAuth();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ sheet?: string }>();
  const toast = useFlashToast();
  const [sheet, setSheet] = useState<InfoSheet | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingLock = useRef(false);
  const scope = useMemo(() => ({}), [store?.id, user?.id]);
  const currentScope = useRef<object | null>(scope);
  currentScope.current = scope;
  useEffect(() => { currentScope.current = scope; return () => { currentScope.current = null; }; }, [scope]);
  const [savedNeedsRefresh, setSavedNeedsRefresh] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const deletionLock = useRef(false);
  const screenActive = useRef(true);
  const currentUserId = useRef(user?.id);
  currentUserId.current = user?.id;
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string; userId: string; scope: object } | null>(null);
  const [deletePhrase, setDeletePhrase] = useState('');
  const isAdmin = canManageStore;
  const isOwner = access.can_delete_store && store?.owner_id === user?.id;
  const validDeleteTarget = !!deleteTarget && isOwner && deleteTarget.scope === scope
    && deleteTarget.id === store?.id && deleteTarget.name === store?.name;
  const expectedPhrase = deleteTarget ? `${deleteTarget.name} 삭제하기` : '';

  // 사장님만 정하는 것(점장·열람 설정)은 사장 화면에서만 받는다. 급여·세금 기준 진행은 사장·점장 모두.
  const roles = useRoleSettings();
  const employees = useEmployees(false, isOwner);
  const fillRole = useStoreFillRole(store?.id ?? null);
  const fill = useStoreFill(store?.id ?? null, fillRole.isManager);
  const refetchRoles = roles.refetch;
  const focusedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    screenActive.current = true;
    // 점장 지정·열람 설정에서 돌아오면 요약을 다시 받는다(처음 들어올 때는 훅이 이미 받는다).
    if (focusedOnce.current) void refetchRoles();
    focusedOnce.current = true;
    return () => { screenActive.current = false; };
  }, [refetchRoles]));

  useEffect(() => { setDeleteTarget(null); setDeletePhrase(''); }, [scope, store?.name, store?.owner_id, canManageStore]);
  useEffect(() => { setSavedNeedsRefresh(false); setSheet(null); setSheetError(null); }, [scope]);
  // 예전 '일 정산 시간' 주소(/settings/sales)로 들어오면 마감 시간 시트를 바로 연다.
  const openedFromParam = useRef(false);
  useEffect(() => {
    if (openedFromParam.current || params.sheet !== 'close' || !isAdmin || !store) return;
    openedFromParam.current = true;
    setSheet('close');
  }, [params.sheet, isAdmin, store]);

  const rowsLocked = saving || deleting || savedNeedsRefresh;
  function openSheet(kind: InfoSheet) {
    if (rowsLocked || !isAdmin) return;
    setSheetError(null); setSheet(kind);
  }
  function closeSheet() { if (!savingLock.current) { setSheet(null); setSheetError(null); } }

  async function runSave(write: (storeId: string) => Promise<void>) {
    if (!store || savingLock.current || savedNeedsRefresh || deletionLock.current || !isAdmin) return;
    const requestScope = scope;
    savingLock.current = true;
    setSaving(true); setSheetError(null);
    try {
      await write(store.id);
      if (currentScope.current !== requestScope) return;
      setSheet(null);
      setSavedNeedsRefresh(true);
      try {
        await refreshStore();
        if (currentScope.current !== requestScope) return;
        setSavedNeedsRefresh(false);
        toast.show('저장했어요');
      } catch {
        // 저장은 끝났다. 맨 위 안내에서 다시 불러오기만 하게 하고 다시 저장은 막는다.
      }
    } catch (e: unknown) {
      if (currentScope.current === requestScope) setSheetError(getErrorMessage(e, SAVE_FAILED));
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
  }

  async function retryRefresh() {
    if (savingLock.current) return;
    const requestScope = scope;
    savingLock.current = true;
    setSaving(true);
    try { await refreshStore(); if (currentScope.current === requestScope) setSavedNeedsRefresh(false); }
    catch { if (currentScope.current === requestScope) toast.show('아직 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요'); }
    finally { savingLock.current = false; setSaving(false); }
  }

  async function exportRecords() {
    if (!store || exporting) return;
    setExporting(true);
    try { await sharePayrollCsv(store.id, store.name); }
    catch (e) { Alert.alert('내려받지 못했어요', getErrorMessage(e)); }
    finally { setExporting(false); }
  }

  function handleDeleteStore() {
    if (!store || !isOwner || savingLock.current || savedNeedsRefresh || deletionLock.current) return;
    Keyboard.dismiss();
    setDeletePhrase('');
    setDeleteTarget({ id: store.id, name: store.name, userId: user!.id, scope });
  }
  function closeDelete() { if (!deletionLock.current) { setDeleteTarget(null); setDeletePhrase(''); } }

  async function confirmDeleteStore() {
    if (!validDeleteTarget || !deleteTarget || deletePhrase !== expectedPhrase || deletionLock.current || savingLock.current) return;
    const target = deleteTarget;
    deletionLock.current = true;
    setDeleting(true);
    Keyboard.dismiss();
    try {
      const result = await deleteOwnedStore(target.id);
      if (currentScope.current !== target.scope) return;
      setDeleteTarget(null);
      setDeletePhrase('');
      try { await refreshStore(); } catch { /* The list screen can retry refresh after a successful delete. */ }
      if (result.mode === 'scheduled') {
        Alert.alert('매장을 삭제했어요', `${formatRestoreDeadline(result.purgeAfter)}까지 매장 선택 화면에서 되살릴 수 있어요.`);
      }
      if (screenActive.current && currentUserId.current === target.userId) resetToStoreList(router);
    } catch (e: unknown) {
      if (currentScope.current === target.scope) Alert.alert('삭제하지 못했어요', getErrorMessage(e));
    } finally {
      deletionLock.current = false;
      setDeleting(false);
    }
  }

  const closingHour = parseClosingHour(store?.closing_time);
  const closingLabel = closingRowLabel(store?.is_open_24h);
  const fillValues = fill.query.data ?? null;
  const fillValue = fill.query.isError ? null : fillValues ? `${STORE_FILL_GROUPS.length}개 중 ${countStoreFill(fillValues)}개` : '확인 중';
  const managerEmployee = employees.employees.find(employee => employee.id === roles.access?.manager_employee_id);
  const managerValue = roles.loading ? '확인 중' : roles.error || !roles.access ? null
    : roles.access.manager_member_id ? managerEmployee?.name ?? '정했어요' : null;
  const visibility = roles.visibility ? visibilitySummary(roles.visibility) : null;
  const rolesFailed = !!roles.error && !roles.loading;

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <AppBar transparent title="매장 정보" onBack={() => router.back()} />
      {!isAdmin ? <View style={s.content}><InfoNote message="매장 정보는 사장님·점장님만 바꿀 수 있어요." /></View> :
      <ScrollView contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 40 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {savedNeedsRefresh && <InfoNote message="저장했어요. 바뀐 내용을 불러오지 못했어요." actionLabel="다시 불러오기" onAction={() => void retryRefresh()} actionDisabled={saving} />}
        <SettingsCard>
          <SettingRow first label="매장 이름" icon="storefront-outline" value={store?.name ?? null} disabled={rowsLocked} onPress={() => openSheet('name')} />
          <SettingRow label="주소" icon="location-outline" tone="green" value={store?.address || null} disabled={rowsLocked} onPress={() => openSheet('address')} />
          <SettingRow label={closingLabel} icon="time-outline" tone="orange" value={closingHourLabel(closingHour)} disabled={rowsLocked} onPress={() => openSheet('close')} />
        </SettingsCard>
        {isOwner ? <>
          <SettingsCard caption="사장님만 정해요">
            <SettingRow first label="점장" icon="person-outline" value={managerValue} unset={rolesFailed ? '다시 불러오기' : '아직 없어요'}
              disabled={deleting} onPress={() => router.push('/settings/store-manager')} />
            <SettingRow label="열람 설정" icon="eye-outline" tone="green" detail={visibility?.detail ?? null}
              value={roles.loading ? '확인 중' : visibility?.value ?? null} unset="다시 불러오기"
              disabled={deleting} onPress={() => router.push('/settings/store-visibility')} />
            <SettingRow label="급여·세금 기준" icon="cash-outline" tone="orange" detail="급여 날짜·4대보험 등" value={fillValue} unset="다시 불러오기"
              disabled={deleting} onPress={() => router.push('/store-fill')} />
          </SettingsCard>
          <SettingsCard>
            <SettingRow first label="급여·근무 기록 내려받기" icon="download-outline" tone="gray" value={exporting ? '만드는 중…' : 'CSV'}
              disabled={exporting || deleting} onPress={() => void exportRecords()} />
          </SettingsCard>
          <View style={s.footLinks}>
            <TextAction label="매장 삭제하기" tone="faint" onPress={handleDeleteStore} disabled={saving || deleting || savedNeedsRefresh} />
          </View>
        </> : <SettingsCard caption="사장님이 정해요">
          <SettingRow first label="급여·세금 기준" icon="cash-outline" tone="orange" detail="급여 날짜·4대보험 등" value={fillValue} unset="다시 불러오기"
            onPress={() => router.push('/store-fill')} />
          <CardTip>{READ_ONLY_TIP}</CardTip>
        </SettingsCard>}
      </ScrollView>}
      <TextValueSheet visible={sheet === 'name'} title="매장 이름" initial={store?.name ?? ''} placeholder="예: 래틀 연남점" required
        requiredMessage="매장 이름을 적어 주세요" saving={saving} error={sheetError} onClose={closeSheet}
        onSave={name => void runSave(id => updateStoreInfo(id, { name }))} />
      <TextValueSheet visible={sheet === 'address'} title="주소" initial={store?.address ?? ''} placeholder="예: 서울 마포구 동교로 123" required={false}
        saving={saving} error={sheetError} onClose={closeSheet}
        onSave={address => void runSave(id => updateStoreInfo(id, { address: address || null }))} />
      <ClosingTimeSheet visible={sheet === 'close'} title={closingLabel} initialHour={closingHour} saving={saving} error={sheetError} onClose={closeSheet}
        onSave={hour => void runSave(id => updateStoreClosingTime(id, closingTimeValue(hour)))} />
      <StoreDeleteDialog visible={validDeleteTarget} storeName={deleteTarget?.name ?? ''} expectedPhrase={expectedPhrase}
        phrase={deletePhrase} onPhraseChange={setDeletePhrase} deleting={deleting} exporting={exporting}
        canDelete={validDeleteTarget && deletePhrase === expectedPhrase && !saving}
        onExport={() => void exportRecords()} onClose={closeDelete} onDelete={() => void confirmDeleteStore()} />
      <InlineToast message={toast.message} bottom={insets.bottom + 24} />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  content: { paddingHorizontal: Spacing.screenX, paddingTop: 8, gap: 12 },
  footLinks: { alignItems: 'center', paddingTop: 8 },
});
