import { useEffect, useRef, useState } from 'react';
import { Skeleton, SkeletonGroup } from './skeleton';
import { AccessibilityInfo, ActivityIndicator, Alert, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import DraggableFlatList, { type RenderItemParams } from 'react-native-draggable-flatlist';
import { ReduceMotion } from 'react-native-reanimated';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import type { HomeActionId, HomePhase, HomeWorkflow } from '../../types';
import { useAuth } from '../contexts/AuthContext';
import { useHomeWorkflow } from '../hooks/useHomeWorkflow';
import { homeWorkflowLoadMessage, saveHomeWorkflow } from '../services/homeWorkflow';
import { DEFAULT_HOME_WORKFLOW, HOME_ACTIONS, HOME_PHASES } from '../utils/homeWorkflow';
import { getErrorMessage } from '../utils/error';
import { AppIcon } from '../icons/AppIcon';
import { SheetModal } from './ui/SheetModal';
import { HOME_ACTION_ICONS, TILE_TONES, tileCopy } from './home/tasks/taskTiles';
import { objectParticle } from './store-setup/format';

/* design-system: DESIGN.md — S42 할 일 목록 편집 v2(2026-12-03 확정): 홈에 이 순서로 보여요(− 빼기·손잡이 끌기) / 더 넣을 수 있어요(+ 넣기). */
const phaseNames: Record<HomePhase, string> = { open: '오픈', business: '영업 중', close: '마감' };
/** 넣은 줄이 잠깐 연파랑으로 반짝이는 시간. */
const FLASH_MS = 900;
/** 뺀 뒤 '되돌리기' 알림이 머무는 시간. */
const UNDO_MS = 3200;
const copy = (value: HomeWorkflow): HomeWorkflow => ({ open: [...value.open], business: [...value.business], close: [...value.close] });
type RemovedAction = { id: HomeActionId; phase: HomePhase; index: number };
type DragSnapshot = { scope: string; phase: HomePhase; generation: number; version: number; ids: HomeActionId[] };
const sameMembers = (a: HomeActionId[], b: HomeActionId[]) => a.length === b.length && new Set(a).size === a.length && a.every(id => b.includes(id));

/** Edits only the existing fixed action catalog, using the existing store configuration contract. */
export function HomeWorkflowEditor({ visible, initialPhase, onClose, onStateChange }: { visible: boolean; initialPhase: HomePhase; onClose: () => void; onStateChange?: (state: { dirty: boolean; busy: boolean }) => void }) {
  const { user, store, currentRole, devPreviewMode } = useAuth();
  const insets = useSafeAreaInsets();
  const query = useHomeWorkflow(visible);
  const canEdit = currentRole === 'admin' && devPreviewMode === 'self' && !!store;
  const scope = JSON.stringify([user?.id, store?.id, currentRole, devPreviewMode]);
  const scopeRef = useRef(scope); scopeRef.current = scope;
  const visibleRef = useRef(visible); visibleRef.current = visible;
  const [draft, setDraft] = useState<HomeWorkflow | null>(null);
  const [draftScope, setDraftScope] = useState('');
  const [baseline, setBaseline] = useState<string | null>(null);
  const [phase, setPhase] = useState<HomePhase>(initialPhase);
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [listVersion, setListVersion] = useState(0);
  const [lastRemoved, setLastRemoved] = useState<RemovedAction | null>(null);
  const [saveError, setSaveError] = useState('');
  const [flash, setFlash] = useState<HomeActionId | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  const dragSnapshot = useRef<DragSnapshot | null>(null);
  const generation = useRef(0);
  useEffect(() => () => { generation.current += 1; dragSnapshot.current = null; if (flashTimer.current) clearTimeout(flashTimer.current); }, []);
  // '되돌리기' 알림은 잠깐만 머문다. 사라지면 되돌릴 수 없다(저장 전이면 다시 넣으면 된다).
  useEffect(() => {
    if (!lastRemoved) return;
    const timer = setTimeout(() => setLastRemoved(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [lastRemoved]);
  useEffect(() => {
    generation.current += 1; dragSnapshot.current = null;
    setDragging(false); setLastRemoved(null); setListVersion(version => version + 1);
    setDraft(null); setBaseline(null); setPhase(initialPhase); setSaveError('');
  }, [visible, scope, initialPhase]);
  useEffect(() => {
    if (!visible || !canEdit || !query.isSuccess) return;
    const configuration = query.data ?? DEFAULT_HOME_WORKFLOW;
    setDraftScope(scope); setDraft(previous => previous ?? copy(configuration));
    // DB(jsonb)는 키 순서를 바꿔 돌려준다. 초안과 같은 순서로 맞춰 비교해야 '바꾼 것 없음'을 바로 알 수 있다.
    setBaseline(previous => previous ?? JSON.stringify(copy(configuration)));
  }, [visible, canEdit, scope, query.isSuccess, query.data, initialPhase]);
  function cancelDrag() {
    if (!dragSnapshot.current) return;
    dragSnapshot.current = null; setDragging(false);
    // The installed drag list does not expose a gesture-cancel callback. Remount
    // its native gesture state so cancelled/late spring completions cannot commit.
    setListVersion(version => version + 1);
  }
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') cancelDrag(); });
    return () => subscription.remove();
  }, []);
  const current = draftScope === scope ? draft : null;
  const dirty = current !== null && baseline !== null && JSON.stringify(current) !== baseline;
  const locked = busy || dragging;
  const editable = canEdit && !!current && !locked;
  useEffect(() => { onStateChange?.({ dirty: visible && dirty, busy: locked }); }, [onStateChange, visible, dirty, locked]);
  function requestClose() {
    if (inFlight.current || dragSnapshot.current) return;
    if (!dirty) { setLastRemoved(null); onClose(); return; }
    const requestScope = scopeRef.current, requestGeneration = generation.current;
    Alert.alert('저장하지 않고 나갈까요?', '바꾼 순서는 홈에 반영되지 않아요.', [
      { text: '계속 편집하기', style: 'cancel' },
      { text: '나가기', style: 'destructive', onPress: () => {
        if (!inFlight.current && !dragSnapshot.current && requestScope === scopeRef.current && requestGeneration === generation.current) { setLastRemoved(null); onClose(); }
      } },
    ]);
  }
  function blink(id: HomeActionId) {
    setFlash(id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS);
  }
  function remove(id: HomeActionId) {
    if (!editable || dragSnapshot.current) return;
    const index = current![phase].indexOf(id);
    if (index < 0) return;
    setLastRemoved({ id, phase, index });
    const label = HOME_ACTIONS.find(action => action.id === id)!.label;
    AccessibilityInfo.announceForAccessibility(`${label}${objectParticle(label)} 뺐어요. 되돌릴 수 있어요.`);
    setSaveError(''); setDraft(previous => previous ? { ...previous, [phase]: previous[phase].filter(item => item !== id) } : previous);
  }
  function insert(id: HomeActionId) {
    if (!editable || dragSnapshot.current || current![phase].includes(id)) return;
    setSaveError(''); setDraft(previous => previous && !previous[phase].includes(id) ? { ...previous, [phase]: [...previous[phase], id] } : previous);
    blink(id);
  }
  function undoRemoval() {
    if (!editable || dragSnapshot.current || !lastRemoved) return;
    const removed = lastRemoved;
    setDraft(previous => {
      if (!previous || previous[removed.phase].includes(removed.id)) return previous;
      const list = [...previous[removed.phase]];
      list.splice(Math.min(removed.index, list.length), 0, removed.id);
      return { ...previous, [removed.phase]: list };
    });
    setLastRemoved(null); setSaveError(''); blink(removed.id);
  }
  function move(id: HomeActionId, offset: number) {
    if (!editable || dragSnapshot.current) return;
    setSaveError(''); setDraft(previous => {
      if (!previous) return previous;
      const list = [...previous[phase]], index = list.indexOf(id), next = index + offset;
      if (index < 0 || next < 0 || next >= list.length) return previous;
      [list[index], list[next]] = [list[next], list[index]];
      return { ...previous, [phase]: list };
    });
  }
  function startDrag(drag: () => void) {
    if (!editable || !current || dragSnapshot.current) return;
    dragSnapshot.current = { scope, phase, generation: generation.current, version: listVersion, ids: [...current[phase]] };
    setDragging(true); drag();
  }
  // Capture the rendered list's identity; an old list can finish after cancellation,
  // a phase switch, or a new account without touching the replacement list's draft.
  const renderedScope = scope, renderedPhase = phase, renderedVersion = listVersion;
  function finishDrag(data: HomeActionId[]) {
    const snapshot = dragSnapshot.current;
    if (!snapshot || snapshot.scope !== renderedScope || snapshot.phase !== renderedPhase || snapshot.version !== renderedVersion) return;
    dragSnapshot.current = null; setDragging(false);
    if (!visibleRef.current || snapshot.scope !== scopeRef.current || snapshot.phase !== phaseRef.current || snapshot.generation !== generation.current || !sameMembers(data, snapshot.ids)) return;
    setDraft(previous => {
      if (!previous || !sameMembers(previous[snapshot.phase], snapshot.ids)) return previous;
      return { ...previous, [snapshot.phase]: [...data] };
    });
    setSaveError('');
  }
  async function save() {
    if (!current || !store || !canEdit || query.isError || inFlight.current || dragSnapshot.current) return;
    const requestScope = scope, requestGeneration = generation.current;
    inFlight.current = true; setBusy(true); setLastRemoved(null); setSaveError('');
    try {
      await saveHomeWorkflow(store.id, copy(current));
      if (scopeRef.current === requestScope && generation.current === requestGeneration) onClose();
    } catch (error) {
      if (scopeRef.current === requestScope && generation.current === requestGeneration) setSaveError(getErrorMessage(error, '저장하지 못했어요. 바꾼 목록은 그대로 두었어요.'));
    } finally { inFlight.current = false; setBusy(false); }
  }
  function renderOrderItem({ item: id, drag, isActive, getIndex }: RenderItemParams<HomeActionId>) {
    const action = HOME_ACTIONS.find(item => item.id === id)!;
    const index = getIndex() ?? 0;
    return <View testID={`할 일 줄 ${id}`} style={[styles.row, index > 0 && styles.rowBorder, flash === id && styles.flash, isActive && styles.lifted]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${action.label} 빼기`} accessibilityState={{ disabled: locked }} disabled={locked}
        onPress={() => remove(id)} style={styles.circle}>
        <AppIcon name="remove-circle" size={26} color={locked ? Colors.gray200 : Colors.gray400} />
      </Pressable>
      {actionIcon(id)}{actionName(id)}
      <Pressable accessibilityRole="adjustable" accessibilityLabel={`${action.label} 순서 이동`} accessibilityHint="누른 채 위아래로 끌어 순서를 바꿔요"
        accessibilityState={{ disabled: locked }} accessibilityActions={[{ name: 'increment', label: '아래로 이동' }, { name: 'decrement', label: '위로 이동' }]}
        onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'increment') move(id, 1); else if (event.nativeEvent.actionName === 'decrement') move(id, -1); }}
        disabled={locked} onPressIn={() => startDrag(drag)} style={styles.dragHandle}>
        <Svg width={20} height={22} viewBox="0 0 20 22" accessible={false}>
          {[6, 14].flatMap(x => [5, 11, 17].map(y => <Circle key={`${x}-${y}`} cx={x} cy={y} r={1.5} fill={Colors.gray400} />))}
        </Svg>
      </Pressable>
    </View>;
  }
  function actionIcon(id: HomeActionId) {
    const tone = TILE_TONES[tileCopy(id).tone];
    return <View style={[styles.icon, { backgroundColor: tone.background }]}><AppIcon name={HOME_ACTION_ICONS[id]} size={20} color={tone.color} accessible={false} /></View>;
  }
  function actionName(id: HomeActionId) {
    const action = HOME_ACTIONS.find(item => item.id === id)!;
    const elsewhere = current ? HOME_PHASES.filter(item => item.id !== phase && current[item.id].includes(id)).map(item => phaseNames[item.id]) : [];
    return <View style={styles.nameWrap}>
      <Text style={styles.actionName}>{action.label}</Text>
      {elsewhere.length > 0 && <Text style={styles.elsewhere}>{elsewhere.join('·')}에도 있어요</Text>}
    </View>;
  }
  const others = current ? HOME_ACTIONS.filter(action => !current[phase].includes(action.id)) : [];
  const catalog = current ? <View>
    {others.length > 0 && <Text style={[styles.subcap, styles.subcapGap]}>더 넣을 수 있어요</Text>}
    {others.map((action, index) => <View key={action.id} style={[styles.row, index > 0 && styles.rowBorder]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${action.label} 넣기`} accessibilityState={{ disabled: locked }} disabled={locked}
        onPress={() => insert(action.id)} style={styles.circle}>
        <AppIcon name="add-circle" size={26} color={locked ? Colors.gray200 : Colors.primary} />
      </Pressable>
      {actionIcon(action.id)}{actionName(action.id)}
    </View>)}
    {!!saveError && <Text accessibilityRole="alert" style={styles.error}>{saveError}</Text>}
  </View> : null;
  const removedLabel = lastRemoved ? HOME_ACTIONS.find(action => action.id === lastRemoved.id)!.label : '';
  return <SheetModal visible={visible} onRequestClose={requestClose}>
    <View style={styles.overlay}>
      <GestureHandlerRootView style={styles.sheet}>
        <View style={styles.handle} />
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">할 일 목록 편집</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="할 일 목록 편집 닫기" accessibilityState={{ disabled: locked }} disabled={locked} onPress={requestClose} style={styles.close}><AppIcon name="close" size={22} color={Colors.gray700} /></Pressable>
        </View>
        {!canEdit ? <Text style={styles.message}>할 일 목록은 사장님·점장님만 바꿀 수 있어요.</Text> : <>
          <View style={styles.phases} accessibilityRole="tablist">
            {HOME_PHASES.map(item => <Pressable key={item.id} accessibilityRole="tab" accessibilityLabel={`${phaseNames[item.id]} 할 일`} accessibilityState={{ selected: phase === item.id, disabled: locked }} disabled={locked} onPress={() => { if (!dragSnapshot.current && !inFlight.current) setPhase(item.id); }} style={styles.phase}><Text style={[styles.phaseText, phase === item.id && styles.selectedText]}>{phaseNames[item.id]}</Text></Pressable>)}
          </View>
          <DraggableFlatList<HomeActionId> keyboardShouldPersistTaps="handled"
            key={`${scope}:${visible}:${phase}:${listVersion}`}
            testID="할 일 순서 목록" style={styles.list} containerStyle={styles.list}
            contentContainerStyle={styles.content} data={current?.[phase] ?? []} keyExtractor={id => id}
            renderItem={renderOrderItem} activationDistance={0} autoscrollThreshold={60}
            animationConfig={{ reduceMotion: ReduceMotion.System }}
            onDragEnd={({ data }) => finishDrag(data)}
            ListHeaderComponent={query.isError ? <View style={styles.message}><Text accessibilityRole="alert" style={styles.help}>{homeWorkflowLoadMessage(query.error)}</Text><Pressable accessibilityRole="button" accessibilityLabel="할 일 목록 다시 불러오기" disabled={locked} onPress={() => { void query.refetch(); }} style={styles.retry}><Text style={styles.link}>다시 불러오기</Text></Pressable></View> : !current ? <SkeletonGroup label="할 일 목록 불러오는 중">{(["44%", "56%", "38%", "50%"] as const).map((w, i) => <View key={i} style={styles.row}><Skeleton width={36} height={36} radius={12} /><View style={styles.skeletonText}><Skeleton width={w} height={14} /></View><Skeleton width={28} height={28} radius={8} /></View>)}</SkeletonGroup> : <Text style={styles.subcap}>홈에 이 순서로 보여요</Text>}
            ListEmptyComponent={current && <Text style={styles.help}>{phaseNames[phase]}에 넣은 할 일이 없어요. 아래에서 넣어 주세요.</Text>}
            ListFooterComponent={catalog}
          />
          {lastRemoved && <View style={styles.toast} accessibilityLiveRegion="polite">
            <Text style={styles.toastText} numberOfLines={2}>‘{removedLabel}’{objectParticle(removedLabel)} 뺐어요</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="되돌리기" accessibilityHint={`${removedLabel}${objectParticle(removedLabel)} ${phaseNames[lastRemoved.phase]}의 원래 자리로 되돌려요`} accessibilityState={{ disabled: locked }} disabled={locked} onPress={undoRemoval} style={styles.toastAction}><Text style={styles.toastActionText}>되돌리기</Text></Pressable>
          </View>}
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 20) }]}>
            <Pressable accessibilityRole="button" accessibilityLabel="할 일 목록 저장" accessibilityState={{ disabled: !current || locked || query.isError || !dirty, busy: locked }} disabled={!current || locked || query.isError || !dirty} onPress={save} style={[styles.save, (!current || locked || query.isError || !dirty) && styles.saveOff]}>{busy ? <ActivityIndicator color={Colors.white} /> : <Text style={[styles.saveText, (!current || query.isError || !dirty) && styles.saveTextOff]}>저장하기</Text>}</Pressable>
          </View>
        </>}
      </GestureHandlerRootView>
    </View>
  </SheetModal>;
}
const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: Colors.overlaySheet },
  sheet: { height: '92%', backgroundColor: Colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: Colors.gray200, marginTop: 10, alignSelf: 'center' },
  header: { paddingLeft: 20, paddingRight: 8, flexDirection: 'row', alignItems: 'center', minHeight: 56 },
  title: { flex: 1, color: Colors.black, fontSize: 19, fontFamily: Fonts.wantedBold },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  phases: { flexDirection: 'row', gap: 4, paddingHorizontal: 10, marginBottom: 4 },
  phase: { minHeight: 44, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  phaseText: { color: Colors.gray400, fontSize: 15, fontFamily: Fonts.wantedSemiBold }, selectedText: { color: Colors.black },
  list: { flex: 1 }, content: { paddingHorizontal: 20, paddingBottom: 24 }, message: { padding: 20 },
  skeletonText: { flex: 1 },
  subcap: { fontSize: 13, fontFamily: Fonts.wantedSemiBold, color: Colors.gray500, marginTop: 14, marginBottom: 2 }, subcapGap: { marginTop: 24 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 60, paddingVertical: 6, backgroundColor: Colors.white },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  flash: { backgroundColor: Colors.bg },
  lifted: { borderRadius: 14, paddingRight: 4, shadowColor: Colors.black, shadowOpacity: 0.07, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  circle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -8 },
  icon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  nameWrap: { flex: 1, minWidth: 0, marginLeft: 4 },
  actionName: { fontSize: 15, lineHeight: 21, fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  elsewhere: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.wantedRegular, color: Colors.gray500, marginTop: 2 },
  dragHandle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  help: { fontSize: 14, lineHeight: 21, color: Colors.gray500, paddingVertical: 14 }, link: { color: Colors.action, fontSize: 14, fontFamily: Fonts.wantedSemiBold }, retry: { minHeight: 44, justifyContent: 'center' }, error: { color: Colors.negative, fontSize: 13, lineHeight: 19, marginTop: 14 },
  toast: { position: 'absolute', left: 20, right: 20, bottom: 110, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, paddingVertical: 8, paddingLeft: 16, paddingRight: 6, backgroundColor: Colors.black },
  toastText: { flex: 1, color: Colors.white, fontSize: 14, lineHeight: 20, fontFamily: Fonts.wantedMedium },
  toastAction: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' }, toastActionText: { color: Colors.pale, fontSize: 14, fontFamily: Fonts.wantedSemiBold },
  footer: { paddingHorizontal: 20, paddingTop: 12 }, save: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.action }, saveOff: { backgroundColor: Colors.gray200 }, saveText: { color: Colors.white, fontFamily: Fonts.wantedSemiBold, fontSize: 16 }, saveTextOff: { color: Colors.gray400 },
});
