/* design-system: DESIGN.md — M07 카테고리 v2(2026-12-03 확정): 줄을 누르면 같은 시트 안 '이름 바꾸기', 맨 아래 칸 하나 + 파란 +, 넣으면 알림 없이 바로 목록에. */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SheetModal } from './ui/SheetModal';
import { AppIcon } from '../icons/AppIcon';
import { Skeleton, SkeletonGroup } from './skeleton';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { animateListChange } from '../utils/layoutAnimation';
import { getErrorMessage } from '../utils/error';
import { confirmDiscard } from '../utils/confirmDiscard';
import { PrimaryButton } from './store-fill/FillParts';
import { FALLBACK_CATEGORY } from './categoryCopy';

interface CategoryManageModalProps {
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  /** 시트 제목. 부르는 화면이 '재고 카테고리'·'매입 카테고리'처럼 넘긴다(M07, 2026-12-03 '카테고리' 한 낱말). */
  title: string;
  /** 지울 때 확인창 둘째 줄 */
  removeConfirmHint: string;
  categories: string[];
  loading: boolean;
  add: (name: string) => Promise<void>;
  rename: (oldName: string, newName: string) => Promise<void>;
  remove?: (name: string) => Promise<void>;
  noun?: string;
}

const DUPLICATE = '이미 있는 이름이에요';
const FLASH_MS = 900;

/** 매장별 카테고리(재고·매입)를 넣기·이름 바꾸기·지우기 하는 시트. */
export function CategoryManageModal({ visible, onClose, onDismiss, title, removeConfirmHint, categories, loading, add, rename, remove }: CategoryManageModalProps) {
  const insets = useSafeAreaInsets();
  const [newName, setNewName] = useState('');
  const [addError, setAddError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [editError, setEditError] = useState('');
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const inFlight = useRef(false);
  const addInput = useRef<TextInput>(null);
  const list = useRef<ScrollView>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);
  useEffect(() => { if (!visible) { setEditing(null); setNewName(''); setAddError(''); setEditError(''); setFlash(null); } }, [visible]);

  function blink(name: string) {
    setFlash(name);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS);
  }

  async function handleAdd() {
    const name = newName.trim();
    if (loading || inFlight.current || !name) return;
    if (categories.includes(name)) { setAddError(DUPLICATE); return; }
    inFlight.current = true; setSaving(true); setAddError('');
    try {
      animateListChange();
      await add(name);
      // 기다리는 동안 다음 이름을 적었으면 지우지 않는다.
      setNewName(previous => previous.trim() === name ? '' : previous);
      blink(name);
      AccessibilityInfo.announceForAccessibility(`${name} 넣었어요`);
      setTimeout(() => list.current?.scrollToEnd({ animated: true }), 0);
    } catch (e: unknown) {
      setAddError(getErrorMessage(e, '넣지 못했어요. 다시 시도해 주세요.'));
    } finally {
      inFlight.current = false; setSaving(false);
      // 다음 이름을 바로 적을 수 있게 키보드를 내리지 않는다.
      addInput.current?.focus();
    }
  }

  function openEdit(name: string) {
    if (inFlight.current) return;
    setEditing(name); setDraft(name); setEditError('');
  }

  async function handleRename() {
    if (!editing || inFlight.current) return;
    const name = draft.trim();
    if (!name || name === editing) return;
    if (categories.includes(name)) { setEditError(DUPLICATE); return; }
    inFlight.current = true; setSaving(true); setEditError('');
    try {
      await rename(editing, name);
      setEditing(null);
      blink(name);
      AccessibilityInfo.announceForAccessibility('이름을 바꿨어요');
    } catch (e: unknown) {
      setEditError(getErrorMessage(e, '바꾸지 못했어요. 다시 시도해 주세요.'));
    } finally { inFlight.current = false; setSaving(false); }
  }

  function confirmRemove() {
    const target = editing;
    if (!remove || !target || target === FALLBACK_CATEGORY || inFlight.current) return;
    Alert.alert(`'${target}' 카테고리를 지울까요?`, removeConfirmHint, [
      { text: '닫기', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: async () => {
        if (inFlight.current) return;
        inFlight.current = true; setSaving(true);
        try {
          animateListChange();
          await remove(target);
          setEditing(null);
          AccessibilityInfo.announceForAccessibility('지웠어요');
        } catch (e: unknown) {
          setEditError(getErrorMessage(e, '지우지 못했어요. 다시 시도해 주세요.'));
        } finally { inFlight.current = false; setSaving(false); }
      } },
    ]);
  }

  /** 새 이름을 적던 중이거나 이름을 바꾸던 중이면 닫을 때 버릴지 묻는다(UX 검토 2번). */
  const dirty = !!newName.trim() || (editing !== null && draft.trim() !== editing);
  function close() {
    if (inFlight.current) return;
    if (dirty) { confirmDiscard(onClose); return; }
    onClose();
  }

  const editBody = editing !== null ? <View>
    <View style={s.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="목록으로" onPress={() => { if (!inFlight.current) setEditing(null); }} style={s.iconButton}>
        <AppIcon name="chevron-back" size={22} color={Colors.gray700} />
      </Pressable>
      <Text style={s.title} accessibilityRole="header">이름 바꾸기</Text>
    </View>
    <View style={[s.underline, s.underlineOn]}>
      <TextInput accessibilityLabel="카테고리 이름" value={draft} onChangeText={text => { setDraft(text); setEditError(''); }} autoFocus
        editable={!saving} returnKeyType="done" onSubmitEditing={() => void handleRename()} style={s.editInput} />
    </View>
    {editError ? <Text style={s.error} accessibilityRole="alert">{editError}</Text> : null}
    <PrimaryButton label={saving ? '저장하고 있어요' : '저장하기'} onPress={() => void handleRename()} disabled={saving || !draft.trim() || draft.trim() === editing} />
    {remove && editing !== FALLBACK_CATEGORY ? <View style={s.footLink}>
      <Pressable accessibilityRole="button" disabled={saving} onPress={confirmRemove} style={s.removeButton}>
        <Text style={s.removeText}>이 카테고리 지우기</Text>
      </Pressable>
    </View> : null}
  </View> : null;

  const listBody = <View>
    <View style={s.header}>
      <Text style={[s.title, s.titleList]} accessibilityRole="header">{title}</Text>
      <Pressable onPress={close} accessibilityRole="button" style={s.doneButton}><Text style={s.doneText}>완료</Text></Pressable>
    </View>
    <Text style={s.description}>항목을 누르면 이름을 바꾸거나 지울 수 있어요.</Text>
    {loading ? <SkeletonGroup label="카테고리 불러오는 중" style={s.list}>
      {[0, 1, 2, 3].map(i => <View key={i} style={[s.row, i > 0 && s.rowBorder]}><Skeleton width={i % 2 ? '36%' : '48%'} height={14} /></View>)}
    </SkeletonGroup> : <ScrollView ref={list} style={s.list} keyboardShouldPersistTaps="handled">
      {categories.map((name, index) => <Pressable key={name} accessibilityRole="button" accessibilityLabel={`${name}, 이름 바꾸기`} disabled={saving}
        onPress={() => openEdit(name)} style={({ pressed }) => [s.row, index > 0 && s.rowBorder, flash === name && s.rowFlash, pressed && s.rowPressed]}>
        <Text style={s.rowText}>{name}</Text>
        <AppIcon name="chevron-forward" size={16} color={Colors.gray400} accessible={false} />
      </Pressable>)}
    </ScrollView>}
    <View style={[s.underline, newName.length > 0 && s.underlineOn, s.addLine]}>
      <TextInput ref={addInput} value={newName} onChangeText={text => { setNewName(text); setAddError(''); }} placeholder="새 카테고리 이름"
        placeholderTextColor={Colors.gray400} accessibilityLabel="새 카테고리 이름" returnKeyType="done" blurOnSubmit={false}
        onSubmitEditing={() => void handleAdd()} style={s.addInput} />
      <Pressable accessibilityRole="button" accessibilityLabel="카테고리 넣기" accessibilityState={{ disabled: !newName.trim() || loading }}
        disabled={!newName.trim() || loading} onPress={() => void handleAdd()} style={s.addButton}>
        <AppIcon name="add-circle" size={28} color={newName.trim() && !loading ? Colors.primary : Colors.gray200} />
      </Pressable>
    </View>
    {addError ? <Text style={s.error} accessibilityRole="alert">{addError}</Text> : null}
  </View>;

  return <SheetModal visible={visible} onRequestClose={() => { if (editing !== null) { if (!inFlight.current) setEditing(null); } else close(); }} onDismiss={onDismiss}>
    <KeyboardAvoidingView style={s.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="닫기" onPress={close} />
      <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]} accessibilityViewIsModal>
        <View style={s.handle} />
        {editing !== null ? editBody : listBody}
      </View>
    </KeyboardAvoidingView>
  </SheetModal>;
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: Colors.overlaySheet },
  sheet: { backgroundColor: Colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10, paddingHorizontal: Spacing.screenX, maxHeight: '88%' },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: Colors.gray200, alignSelf: 'center', marginBottom: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, marginBottom: 4 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -12 },
  title: { flex: 1, fontFamily: Fonts.wantedBold, fontSize: 19, lineHeight: 27, color: Colors.black },
  titleList: { paddingRight: 8 },
  doneButton: { minHeight: 44, minWidth: 44, paddingHorizontal: 10, marginRight: -10, alignItems: 'center', justifyContent: 'center' },
  doneText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
  description: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray600, marginBottom: 12 },
  list: { flexGrow: 0, maxHeight: 320, backgroundColor: Colors.gray50, borderRadius: 16, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, paddingVertical: 6, paddingLeft: 16, paddingRight: 8 },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.gray100 },
  rowPressed: { backgroundColor: Colors.gray100 },
  rowFlash: { backgroundColor: Colors.bg },
  rowText: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  underline: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, borderBottomWidth: 2, borderBottomColor: Colors.gray200 },
  underlineOn: { borderBottomColor: Colors.primary },
  addLine: { marginTop: 14 },
  addInput: { flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 10, paddingHorizontal: 0, fontFamily: Fonts.wantedRegular, fontSize: 16, color: Colors.black },
  addButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -6 },
  editInput: { flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 10, paddingHorizontal: 0, fontFamily: Fonts.wantedSemiBold, fontSize: 18, color: Colors.black },
  error: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.negative, marginTop: 8 },
  footLink: { alignItems: 'center', marginTop: 8 },
  removeButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  removeText: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray400 },
});
