/* design-system: S07 v2 확정 + 2026-12-02 결정 4 — 상단 바 + 를 누르면 여는 관리 시트(레시피 추가하기·포스 메뉴 가져오기·카테고리 정리하기)
 * 와 카테고리 정리 시트(미분류 정하기·이름 바꾸기·지우기). 정렬은 뺐다(갤러리는 이름순). */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { TitledSheet } from '../ui/TitledSheet';
import { getErrorMessage } from '../../utils/error';
import { confirmDiscard } from '../../utils/confirmDiscard';

export type RecipeManageAction = 'add' | 'pos' | 'categories';

export interface RecipeManageSheetProps {
  visible: boolean;
  canAdd: boolean;
  canImportPos: boolean;
  importingPos: boolean;
  onClose: () => void;
  onDismiss: () => void;
  onSelect: (action: RecipeManageAction) => void;
}

function OptionRow({ icon, title, description, busy, onPress }: { icon: string; title: string; description: string; busy?: boolean; onPress: () => void }) {
  return <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={title} accessibilityHint={description}
    accessibilityState={{ busy: !!busy, disabled: !!busy }} style={({ pressed }) => [s.option, pressed && s.pressed]}>
    <View style={s.optionIcon}>{busy ? <ActivityIndicator color={Colors.action} />
      : <AppIcon name={icon as never} size={22} color={Colors.action} accessible={false} />}</View>
    <View style={s.optionText}>
      <Text style={s.optionTitle}>{title}</Text>
      <Text style={s.optionDescription}>{description}</Text>
    </View>
    <AppIcon name="chevron-forward" size={18} color={Colors.gray400} accessible={false} />
  </Pressable>;
}

export function RecipeManageSheet({ visible, canAdd, canImportPos, importingPos, onClose, onDismiss, onSelect }: RecipeManageSheetProps) {
  return <TitledSheet visible={visible} title="레시피 관리" onClose={onClose} onDismiss={onDismiss}>
    <View style={s.options}>
      {canAdd && <OptionRow icon="add" title="레시피 추가하기" description="만드는 법과 완성 사진을 올려요" onPress={() => onSelect('add')} />}
      {canImportPos && <OptionRow icon="sync-outline" title="포스 메뉴 가져오기" description="포스에 등록된 메뉴를 레시피 목록으로 가져와요"
        busy={importingPos} onPress={() => onSelect('pos')} />}
      {canAdd && <OptionRow icon="folder-open-outline" title="카테고리 정리하기" description="카테고리 이름을 바꾸거나 미분류 레시피를 옮겨요"
        onPress={() => onSelect('categories')} />}
    </View>
  </TitledSheet>;
}

export interface RecipeCategorySheetProps {
  visible: boolean;
  categories: string[];
  countOf: (category: string) => number;
  unclassifiedCount: number;
  loadingUnclassified: boolean;
  onClose: () => void;
  onDismiss: () => void;
  onOpenUnclassified: () => void;
  onRename: (from: string, to: string) => Promise<void>;
  onRemove: (category: string) => Promise<void>;
}

export function RecipeCategorySheet(props: RecipeCategorySheetProps) {
  const { visible, categories, countOf, unclassifiedCount, loadingUnclassified, onClose, onDismiss, onOpenUnclassified, onRename, onRemove } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const named = categories.filter(category => category !== '미분류');
  // 바깥에서 닫혀도(매장 전환·미분류로 넘어가기) 고치던 이름이 다음에 열 때 남지 않게 비운다.
  useEffect(() => { if (!visible) { setEditing(null); setDraft(''); } }, [visible]);

  async function saveRename() {
    const next = draft.trim();
    if (!editing || busy) return;
    if (!next || next === editing) { setEditing(null); return; }
    if (next.length > 40) { Alert.alert('카테고리 이름은 40자까지 적을 수 있어요.'); return; }
    setBusy(true);
    try { await onRename(editing, next); setEditing(null); }
    catch (e) { Alert.alert('이름을 바꾸지 못했어요', getErrorMessage(e, '잠시 뒤 다시 해 주세요.')); }
    finally { setBusy(false); }
  }
  function confirmRemove(category: string) {
    const count = countOf(category);
    Alert.alert(`${category} 카테고리를 지울까요?`, count > 0 ? `레시피 ${count}개는 미분류로 옮겨져요.` : undefined, [
      { text: '닫기', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: async () => {
        setBusy(true);
        try { await onRemove(category); }
        catch (e) { Alert.alert('카테고리를 지우지 못했어요', getErrorMessage(e, '잠시 뒤 다시 해 주세요.')); }
        finally { setBusy(false); }
      } },
    ]);
  }

  // 이름을 바꾸던 중이면 닫을 때 버릴지 묻는다(UX 검토 2번).
  const dirty = editing !== null && !busy && draft.trim() !== editing;
  const openUnclassified = () => { if (dirty) confirmDiscard(onOpenUnclassified); else onOpenUnclassified(); };
  return <TitledSheet visible={visible} title="카테고리 정리하기" dirty={dirty} onClose={() => { if (!busy) { setEditing(null); onClose(); } }} onDismiss={onDismiss}>
    {unclassifiedCount > 0 && <Pressable onPress={openUnclassified} disabled={loadingUnclassified || busy} accessibilityRole="button"
      style={({ pressed }) => [s.unclassified, pressed && s.pressed]}>
      <Text style={s.unclassifiedText}>미분류 {unclassifiedCount}개</Text>
      {loadingUnclassified ? <ActivityIndicator color={Colors.action} /> : <Text style={s.unclassifiedAction}>카테고리 정하기</Text>}
    </Pressable>}
    {named.map((category, index) => <View key={category} style={[s.row, index < named.length - 1 && s.line]}>
      {editing === category
        ? <TextInput value={draft} onChangeText={setDraft} autoFocus maxLength={40} onSubmitEditing={saveRename} returnKeyType="done"
          accessibilityLabel={`${category} 새 이름`} style={s.input} editable={!busy} />
        : <Text style={s.rowName} numberOfLines={1}>{category}<Text style={s.rowCount}>  {countOf(category)}개</Text></Text>}
      {editing === category
        ? <Pressable onPress={saveRename} disabled={busy} accessibilityRole="button" style={s.rowAction}>
          <Text style={s.rowActionText}>저장</Text>
        </Pressable>
        : <>
          <Pressable onPress={() => { setEditing(category); setDraft(category); }} disabled={busy} accessibilityRole="button"
            accessibilityLabel={`${category} 이름 바꾸기`} style={s.rowAction}>
            <Text style={s.rowActionText}>이름 바꾸기</Text>
          </Pressable>
          <Pressable onPress={() => confirmRemove(category)} disabled={busy} accessibilityRole="button"
            accessibilityLabel={`${category} 지우기`} style={s.rowAction}>
            <Text style={[s.rowActionText, s.remove]}>지우기</Text>
          </Pressable>
        </>}
    </View>)}
    {!named.length && <Text style={s.muted}>아직 카테고리가 없어요.</Text>}
  </TitledSheet>;
}

const s = StyleSheet.create({
  options: { paddingBottom: 8 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64, paddingVertical: 8, borderRadius: 14 },
  optionIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.bg, alignItems: 'center', justifyContent: 'center' },
  optionText: { flex: 1, minWidth: 0 },
  optionTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black },
  optionDescription: { marginTop: 2, fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  unclassified: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52, paddingHorizontal: 16, marginBottom: 8, borderRadius: 14, backgroundColor: Colors.gray100 },
  unclassifiedText: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray800 },
  unclassifiedAction: { fontFamily: Fonts.wantedBold, fontSize: 15, color: Colors.action },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 52 },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.gray200 },
  rowName: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  rowCount: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  input: { flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, backgroundColor: Colors.gray100, fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  rowAction: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  rowActionText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  remove: { color: Colors.negative },
  muted: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, paddingVertical: 12 },
  pressed: { backgroundColor: Colors.gray50 },
});
