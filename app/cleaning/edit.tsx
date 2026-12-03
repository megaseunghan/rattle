/**
 * S10 청소 체크리스트 편집 (확정 2026-12-03, 질문함 #33 A안 '맨 아래 입력줄').
 * 새 항목은 맨 아래 고정 입력줄에서(엔터 = 추가, 칸을 비우고 키보드 유지). 항목을 누르면 고치기 시트, 손잡이로 순서 바꾸기.
 * 사장·점장·정규직만 연다(권한 표 ④). 파트타이머는 안내만 보이고 서버도 cleaning_items 쓰기를 거절한다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ViewToken } from 'react-native';
import type { FlatList } from 'react-native-gesture-handler';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import DraggableFlatList, { RenderItemParams, ScaleDecorator } from 'react-native-draggable-flatlist';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useQueryScope } from '../../lib/query';
import { useAuth } from '../../lib/contexts/AuthContext';
import { AppIcon } from '../../lib/icons/AppIcon';
import { AppBar } from '../../lib/components/ui';
import { entityKey } from '../../lib/utils/listKeys';
import { getErrorMessage } from '../../lib/utils/error';
import { useCleaningChecklist } from '../../lib/hooks/useCleaningChecklist';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { TextTabs, useCanEditChecklist, WEEKDAY_LABELS } from '../../lib/components/cleaning/cleaningUi';
import { WeekdayPicker } from '../../lib/components/cleaning/WeekdayPicker';
import { CleaningItemSheet } from '../../lib/components/cleaning/CleaningItemSheet';
import type { CleaningItem, CleaningSegment } from '../../types';

const TABS = [{ key: 'open' as const, label: '오픈' }, { key: 'close' as const, label: '마감' }, { key: 'weekday' as const, label: '요일별' }];
type Draft = { title: string; weekday: number };
const emptyDrafts = (): Record<CleaningSegment, Draft> => ({ open: { title: '', weekday: 0 }, close: { title: '', weekday: 0 }, weekday: { title: '', weekday: new Date().getDay() } });
type Pending = 'add' | 'edit' | 'delete' | 'reorder' | null;

export default function CleaningEditScreen() {
  const scope = useQueryScope();
  const { store, permissionsReady, storeRole } = useAuth();
  const canEdit = useCanEditChecklist();
  const params = useLocalSearchParams<{ segment?: string }>();
  const initial: CleaningSegment = params.segment === 'close' || params.segment === 'weekday' ? params.segment : 'open';
  if (!canEdit) {
    return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <AppBar title="청소 체크리스트 편집" onBack={() => router.back()} />
      <View style={styles.blocked}>{permissionsReady
        ? <GrayNotice text={storeRole === 'part_timer' ? '파트타이머는 체크만 할 수 있어요. 항목은 사장님·점장님·직원이 고쳐요.' : '항목을 고칠 권한이 없어요. 사장님·점장님에게 물어봐 주세요.'} />
        : <ActivityIndicator color={Colors.action} accessibilityLabel="권한 확인 중" />}</View>
    </SafeAreaView>;
  }
  const editorScope = JSON.stringify([scope, store?.id]);
  return <CleaningEditor key={editorScope} scope={editorScope} initialSegment={initial} />;
}

function CleaningEditor({ scope, initialSegment }: { scope: string; initialSegment: CleaningSegment }) {
  const { items, itemsReady, error, refetch, addItem, editItem, removeItem, reorder } = useCleaningChecklist();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<CleaningItem>>(null);
  const addInput = useRef<TextInput>(null);
  const mounted = useRef(true), mutation = useRef(false), dragging = useRef(false);
  const dragSnapshot = useRef<CleaningItem[]>([]);
  const dragRevisionRef = useRef(0);
  const scrollTarget = useRef<{ id: string; index: number; retries: number } | null>(null);
  const scrollRetry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const addedContext = useRef<{ scope: string; segment: CleaningSegment } | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [segment, setSegment] = useState<CleaningSegment>(initialSegment);
  const [orderedItems, setOrderedItems] = useState<CleaningItem[]>([]);
  const orderedItemsRef = useRef(orderedItems); orderedItemsRef.current = orderedItems;
  const [drafts, setDrafts] = useState(emptyDrafts);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [dragActive, setDragActive] = useState(false);
  const [dragRevision, setDragRevision] = useState(0);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [keyboardShown, setKeyboardShown] = useState(false);
  const busy = pending !== null || dragActive;
  const draft = drafts[segment];
  const sheetItem = orderedItems.find(item => item.id === sheetId) ?? null;
  const patchDraft = (patch: Partial<Draft>) => setDrafts(previous => ({ ...previous, [segment]: { ...previous[segment], ...patch } }));

  useEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active' && dragging.current) {
        // 앱이 내려가며 끊긴 끌기는 원래 순서로 돌린다(손이 떨어진 뒤 늦게 오는 종료 콜백은 무시).
        dragging.current = false;
        setOrderedItems(dragSnapshot.current);
        dragSnapshot.current = [];
        setDragActive(false);
        dragRevisionRef.current += 1;
        setDragRevision(dragRevisionRef.current);
      }
    });
    return () => { mounted.current = false; dragging.current = false; dragSnapshot.current = []; subscription.remove(); if (scrollRetry.current) clearTimeout(scrollRetry.current); };
  }, []);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardShown(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardShown(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));
  // 실패 뒤(resyncTick)에도 최신 목록으로 다시 맞춘다. 다른 기기에서 이미 지운 항목이 줄로 남지 않게.
  const [resyncTick, setResyncTick] = useState(0);
  useEffect(() => { if (!dragging.current && !mutation.current) setOrderedItems(items.filter(i => i.segment === segment).sort((a, b) => a.sort_order - b.sort_order)); }, [items, segment, resyncTick]);

  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken<CleaningItem>[] }) => {
    if (scrollTarget.current && viewableItems.some(row => row.item.id === scrollTarget.current?.id)) {
      scrollTarget.current = null;
      if (scrollRetry.current) clearTimeout(scrollRetry.current);
      setAddedId(null);
    }
  }, []);
  useEffect(() => {
    if (!addedId) return;
    const clearTarget = () => { if (scrollRetry.current) clearTimeout(scrollRetry.current); scrollTarget.current = null; setAddedId(null); };
    if (addedContext.current?.scope !== scope || addedContext.current?.segment !== segment) { clearTarget(); return; }
    const index = orderedItems.findIndex(item => item.id === addedId);
    if (index < 0) { if (scrollTarget.current?.id === addedId) clearTarget(); return; }
    if (scrollRetry.current) clearTimeout(scrollRetry.current);
    scrollTarget.current = { id: addedId, index, retries: 0 };
    const frame = requestAnimationFrame(() => listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.8 }));
    return () => cancelAnimationFrame(frame);
  }, [addedId, orderedItems, scope, segment]);

  function begin(kind: NonNullable<Pending>) {
    if (!mounted.current || mutation.current || dragging.current || !itemsReady) return false;
    mutation.current = true; setPending(kind); setWriteError(null); setAddError(null); setSheetError(null); return true;
  }
  function finish(failed = false) { mutation.current = false; if (mounted.current) { setPending(null); if (failed) setResyncTick(tick => tick + 1); } }

  async function handleAdd() {
    const title = draft.title.trim();
    if (!title || !begin('add')) return;
    const submittedSegment = segment;
    try {
      const added = await addItem(submittedSegment, title, submittedSegment === 'weekday' ? draft.weekday : null);
      if (!mounted.current) return;
      // 저장하는 동안 더 적은 글은 지우지 않는다(입력칸은 잠그지 않아 키보드가 내려가지 않는다).
      setDrafts(previous => previous[submittedSegment].title.trim() === title ? { ...previous, [submittedSegment]: { ...previous[submittedSegment], title: '' } } : previous);
      setOrderedItems(previous => [...previous.filter(item => item.id !== added.id), added].sort((a, b) => a.sort_order - b.sort_order));
      addedContext.current = { scope, segment: submittedSegment }; setAddedId(added.id);
    } catch (e) { if (mounted.current) setAddError(getErrorMessage(e, '항목을 추가하지 못했어요. 적은 내용은 그대로 두었어요.')); }
    finally {
      finish();
      // 엔터로 계속 적을 수 있게 키보드를 닫지 않는다.
      requestAnimationFrame(() => { if (mounted.current) addInput.current?.focus(); });
    }
  }
  async function handleSave(title: string, weekday: number | undefined) {
    const id = sheetId;
    if (!id || !begin('edit')) return; let failed = false;
    try {
      await editItem(id, title, weekday);
      if (mounted.current) { setOrderedItems(previous => previous.map(item => item.id === id ? { ...item, title, ...(weekday === undefined ? {} : { weekday }) } : item)); setSheetId(null); }
    } catch (e) { failed = true; if (mounted.current) setSheetError(getErrorMessage(e, '저장하지 못했어요. 적은 내용은 그대로 두었어요.')); }
    finally { finish(failed); }
  }
  async function handleDelete() {
    const id = sheetId;
    if (!id || !begin('delete')) return; let failed = false;
    try {
      await removeItem(id);
      if (mounted.current) { setOrderedItems(previous => previous.filter(row => row.id !== id)); setSheetId(null); }
    } catch (e) { failed = true; if (mounted.current) setSheetError(getErrorMessage(e, '지우지 못했어요. 항목은 그대로 있어요.')); }
    finally { finish(failed); }
  }
  async function saveOrder(data: CleaningItem[], original: CleaningItem[]) {
    if (!begin('reorder')) return; let failed = false;
    setOrderedItems(data);
    try { await reorder(data); }
    catch (e) { failed = true; if (mounted.current) { setOrderedItems(original); setWriteError(getErrorMessage(e, '순서를 저장하지 못했어요. 이전 순서로 돌렸어요.')); } }
    finally { finish(failed); }
  }
  function handleDragEnd(data: CleaningItem[], revision: number) {
    if (!mounted.current || !dragging.current || revision !== dragRevisionRef.current) return;
    const original = dragSnapshot.current;
    dragging.current = false; dragSnapshot.current = []; setDragActive(false);
    const ids = new Set(original.map(item => item.id));
    if (data.length !== original.length || new Set(data.map(item => item.id)).size !== ids.size || data.some(item => !ids.has(item.id))) {
      setOrderedItems(original); return;
    }
    if (data.every((item, index) => item.id === original[index]?.id)) return;
    void saveOrder(data, original);
  }
  function moveItem(item: CleaningItem, delta: number) {
    if (mutation.current || dragging.current) return;
    const current = orderedItemsRef.current, index = current.findIndex(row => row.id === item.id), target = index + delta;
    if (index < 0 || target < 0 || target >= current.length) return;
    const next = [...current]; [next[index], next[target]] = [next[target], next[index]];
    void saveOrder(next, current);
  }

  const listExtraData = useMemo(() => ({ segment, busy, count: orderedItems.length }), [segment, busy, orderedItems.length]);
  const renderItem = ({ item, drag, isActive, getIndex }: RenderItemParams<CleaningItem>) => {
    const index = getIndex?.() ?? 0;
    return <ScaleDecorator>
    <View testID={`cleaning-edit-row-${item.id}`} style={[styles.row, index === 0 && styles.rowFirst, index === orderedItems.length - 1 && styles.rowLast,
      index > 0 && styles.rowBorder, isActive && styles.rowActive]}>
      <Pressable disabled={pending !== null} onPressIn={() => { if (!mutation.current) drag(); }} style={styles.handle}
        accessibilityRole="adjustable" accessibilityLabel={`${item.title} 순서 바꾸기`} accessibilityHint="누른 채 위아래로 끌어요"
        accessibilityState={{ disabled: pending !== null }} accessibilityActions={[{ name: 'increment', label: '아래로 옮기기' }, { name: 'decrement', label: '위로 옮기기' }]}
        onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'increment') moveItem(item, 1); if (nativeEvent.actionName === 'decrement') moveItem(item, -1); }}>
        <AppIcon name="reorder-three-outline" size={22} color={Colors.gray400} accessible={false} />
      </Pressable>
      <Pressable disabled={busy} onPress={() => { setSheetError(null); setSheetId(item.id); }} style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}
        accessibilityRole="button" accessibilityLabel={`${item.title} 고치기`}>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>{item.title}</Text>
          {segment === 'weekday' && item.weekday != null && <Text style={styles.rowSub}>{WEEKDAY_LABELS[item.weekday]}요일</Text>}
        </View>
        <AppIcon name="chevron-forward" size={18} color={Colors.gray400} accessible={false} />
      </Pressable>
    </View>
  </ScaleDecorator>;
  };

  const canSubmit = !!draft.title.trim() && !busy && itemsReady;
  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <AppBar title="청소 체크리스트 편집" onBack={() => router.back()} />
    <View style={styles.tabs}>
      <TextTabs tabs={TABS} value={segment} disabled={busy} onChange={key => { setSegment(key); setWriteError(null); setAddError(null); }} />
    </View>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <DraggableFlatList key={dragRevision} ref={listRef} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" onViewableItemsChanged={onViewableItemsChanged}
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          const target = scrollTarget.current;
          if (!target || target.index !== index || target.retries >= 3) return;
          target.retries += 1; listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
          if (scrollRetry.current) clearTimeout(scrollRetry.current);
          scrollRetry.current = setTimeout(() => {
            if (scrollTarget.current !== target) return;
            const currentIndex = orderedItemsRef.current.findIndex(item => item.id === target.id);
            if (currentIndex < 0) { scrollTarget.current = null; setAddedId(null); return; }
            target.index = currentIndex; listRef.current?.scrollToIndex({ index: currentIndex, animated: true, viewPosition: 0.8 });
          }, 100);
        }}
        initialNumToRender={8} maxToRenderPerBatch={10} windowSize={5} data={orderedItems} keyExtractor={entityKey}
        onDragBegin={() => { if (!mounted.current || mutation.current || dragRevision !== dragRevisionRef.current) return; dragging.current = true; dragSnapshot.current = [...orderedItemsRef.current]; setDragActive(true); }}
        onDragEnd={({ data }) => handleDragEnd(data, dragRevision)} extraData={listExtraData} renderItem={renderItem} activationDistance={0} dragItemOverflow autoscrollThreshold={60}
        containerStyle={styles.flex} contentContainerStyle={styles.scroll}
        ListHeaderComponent={<View style={styles.header}>
          {error && <GrayNotice text={error} action="다시 시도" onPress={() => { void refetch(); }} />}
          {writeError && <GrayNotice text={writeError} />}
          {pending === 'reorder' && <Text style={styles.hint}>순서를 저장하고 있어요</Text>}
        </View>}
        ListEmptyComponent={itemsReady ? <Text style={styles.empty}>아직 항목이 없어요. 아래 칸에 적고 추가해 주세요.</Text>
          : <ActivityIndicator style={styles.loading} color={Colors.action} accessibilityLabel="항목 불러오는 중" />}
        ListFooterComponent={orderedItems.length > 0 ? <Text style={styles.hint}>항목을 누르면 고칠 수 있어요. 손잡이를 끌면 순서가 바뀌어요.</Text> : null}
      />
      <View style={[styles.addBar, { paddingBottom: keyboardShown ? 8 : Math.max(insets.bottom, 12) }]}>
        {addError && <View style={styles.addError} accessibilityLiveRegion="polite"><GrayNotice text={addError} /></View>}
        {segment === 'weekday' && <View style={styles.addWeekday}><WeekdayPicker large value={draft.weekday} onChange={weekday => patchDraft({ weekday })} disabled={busy} /></View>}
        <View style={styles.addRow}>
          <TextInput ref={addInput} accessibilityLabel="새 항목" placeholder="새 항목 적기" placeholderTextColor={Colors.gray400} value={draft.title}
            onChangeText={title => patchDraft({ title })} editable={itemsReady} style={styles.addInput} maxLength={80}
            returnKeyType="done" submitBehavior="submit" onSubmitEditing={() => { void handleAdd(); }} />
          <Pressable accessibilityRole="button" accessibilityLabel="항목 추가" accessibilityState={{ disabled: !canSubmit, busy: pending === 'add' }} disabled={!canSubmit}
            onPress={() => { void handleAdd(); }} style={({ pressed }) => [styles.addButton, !canSubmit && styles.addButtonOff, pressed && styles.pressed]}>
            {pending === 'add' ? <ActivityIndicator color={Colors.white} /> : <Text style={[styles.addButtonText, !canSubmit && styles.addButtonTextOff]}>추가</Text>}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
    <CleaningItemSheet item={sheetItem} pending={pending === 'edit' || pending === 'delete' ? pending : null} error={sheetError}
      onClose={() => { setSheetId(null); setSheetError(null); }} onSave={(title, weekday) => { void handleSave(title, weekday); }} onDelete={() => { void handleDelete(); }} />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas }, flex: { flex: 1 },
  blocked: { paddingHorizontal: Spacing.screenX, paddingTop: 12 },
  tabs: { paddingHorizontal: Spacing.screenX, paddingBottom: 4 },
  scroll: { paddingHorizontal: Spacing.screenX, paddingBottom: 24 },
  header: { gap: 8, paddingBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 60, paddingVertical: 4, paddingLeft: 4, paddingRight: 12, backgroundColor: Colors.white },
  rowFirst: { borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  rowLast: { borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  rowActive: { backgroundColor: Colors.taskBg, borderRadius: 14 },
  handle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  rowMain: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontFamily: Fonts.wantedMedium, fontSize: 16, lineHeight: 22, color: Colors.black },
  rowSub: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, marginTop: 2 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, textAlign: 'center', paddingVertical: 12 },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray500, textAlign: 'center', paddingVertical: 40 },
  loading: { paddingVertical: 40 },
  addBar: { backgroundColor: Colors.white, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.gray200, paddingTop: 8, paddingHorizontal: 12 },
  addWeekday: { marginBottom: 8 },
  addError: { marginBottom: 8 },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  addInput: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: Colors.gray100, paddingHorizontal: 14, fontFamily: Fonts.wantedRegular, fontSize: 16, color: Colors.black },
  addButton: { minHeight: 44, minWidth: 60, paddingHorizontal: 14, borderRadius: 12, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center' },
  addButtonOff: { backgroundColor: Colors.gray200 },
  addButtonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.white },
  addButtonTextOff: { color: Colors.gray500 },
  pressed: { opacity: 0.7 },
});
