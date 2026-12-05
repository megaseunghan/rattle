/**
 * S63 주제·순서 바꾸기 (확정 시안 faq-v1 · 2026-12-05, 사장·점장).
 * 탭 '주제'는 주제 순서, 주제를 고르면 그 안 질문 순서. ≡를 끌어 옮기고 놓으면 바로 저장한다(실패하면 되돌린다).
 * 주제 ⋯: 이름 바꾸기 · 지우기(질문이 남아 있으면 못 지운다).
 */
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DraggableFlatList, { type RenderItemParams, ScaleDecorator } from 'react-native-draggable-flatlist';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useFaqActions, useFaqList } from '../../lib/hooks/useFaq';
import { backToFaq } from '../../lib/faq/navigation';
import { getErrorMessage } from '../../lib/utils/error';
import { Button } from '../../lib/components/ui';
import { TitledSheet } from '../../lib/components/ui/TitledSheet';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { LoadingSpinner } from '../../lib/components/LoadingSpinner';
import { AppIcon } from '../../lib/icons/AppIcon';
import { TextTabs, type TextTab } from '../../lib/components/cleaning/cleaningUi';
import { BoardAppBar, BoardMenuSheet } from '../../lib/components/board/boardUi';
import { FAQ_TOPIC_MAX, type FaqTopic } from '../../lib/types/faq';

const TOPICS_TAB = 'topics';

interface Row { id: string; name: string; count: number | null }

export default function FaqOrderScreen() {
  const { canManageStore } = useAuth();
  const { list, loading, failed, refetch } = useFaqList();
  const { reorderTopics, reorderItems, renameTopic, removeTopic } = useFaqActions();
  const [tab, setTab] = useState(TOPICS_TAB);
  const [busy, setBusy] = useState(false);
  const [menuTopic, setMenuTopic] = useState<FaqTopic | null>(null);
  const [renaming, setRenaming] = useState<{ topic: FaqTopic; name: string } | null>(null);
  const topics = useMemo(() => list?.topics ?? [], [list]);
  const activeTab = tab === TOPICS_TAB || topics.some(topic => topic.id === tab) ? tab : TOPICS_TAB;
  const tabs = useMemo<TextTab<string>[]>(() => [{ key: TOPICS_TAB, label: '주제' }, ...topics.map(topic => ({ key: topic.id, label: topic.name }))], [topics]);
  // 놓은 순서를 저장이 끝날 때까지 화면에 붙잡아 둔다(캐시가 바뀌기 전 한순간 원래 순서로 튀지 않게).
  const [held, setHeld] = useState<{ tab: string; ids: string[] } | null>(null);
  const rows = useMemo<Row[]>(() => {
    const base = activeTab === TOPICS_TAB
      ? topics.map(topic => ({ id: topic.id, name: topic.name, count: topic.items.length }))
      : (topics.find(topic => topic.id === activeTab)?.items ?? []).map(item => ({ id: item.id, name: item.question, count: null }));
    if (held?.tab !== activeTab) return base;
    const byId = new Map(base.map(row => [row.id, row]));
    const ordered = held.ids.flatMap(id => byId.get(id) ?? []);
    return ordered.length === base.length ? ordered : base;
  }, [topics, activeTab, held]);

  async function saveOrder(ids: string[]) {
    if (ids.join() === rows.map(row => row.id).join()) return;
    setHeld({ tab: activeTab, ids });
    setBusy(true);
    try {
      if (activeTab === TOPICS_TAB) await reorderTopics(ids);
      else await reorderItems(activeTab, ids);
    } catch (error) {
      Alert.alert(getErrorMessage(error, '순서를 저장하지 못했어요. 다시 시도해 주세요.'));
    } finally { setHeld(null); setBusy(false); }
  }

  function move(row: Row, delta: number) {
    const ids = rows.map(entry => entry.id);
    const index = ids.indexOf(row.id), target = index + delta;
    if (busy || index < 0 || target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void saveOrder(ids);
  }

  async function run(action: () => Promise<void>, fallback: string): Promise<boolean> {
    setBusy(true);
    try { await action(); return true; }
    catch (error) { Alert.alert(getErrorMessage(error, fallback)); return false; }
    finally { setBusy(false); }
  }

  function askRemove(topic: FaqTopic) {
    if (topic.items.length > 0) {
      Alert.alert('질문이 남아 있는 주제는 지울 수 없어요', '질문을 다른 주제로 옮기거나 지운 뒤 다시 해 주세요.');
      return;
    }
    Alert.alert(`‘${topic.name}’ 주제를 지울까요?`, undefined, [
      { text: '취소', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: () => { void run(() => removeTopic(topic.id), '주제를 지우지 못했어요. 다시 시도해 주세요.'); } },
    ]);
  }

  async function submitRename() {
    if (!renaming) return;
    const name = renaming.name.trim();
    if (!name || name === renaming.topic.name) { setRenaming(null); return; }
    if (await run(() => renameTopic(renaming.topic.id, name), '이름을 바꾸지 못했어요. 다시 시도해 주세요.')) setRenaming(null);
  }

  const renderItem = ({ item, drag, isActive }: RenderItemParams<Row>) => <ScaleDecorator>
    <View style={[styles.row, isActive && styles.rowActive]}>
      <Text style={styles.rowName} numberOfLines={2}>{item.name}{item.count != null && <Text style={styles.rowCount}>  {item.count}</Text>}</Text>
      {activeTab === TOPICS_TAB && <Pressable accessibilityRole="button" accessibilityLabel={`${item.name} 주제 메뉴`} disabled={busy}
        onPress={() => setMenuTopic(topics.find(topic => topic.id === item.id) ?? null)} style={styles.iconButton}>
        <AppIcon name="ellipsis-horizontal" size={20} color={Colors.gray500} accessible={false} />
      </Pressable>}
      <Pressable disabled={busy} onPressIn={drag} style={styles.iconButton} accessibilityRole="adjustable" accessibilityLabel={`${item.name} 순서 바꾸기`}
        accessibilityHint="누른 채 위아래로 끌어요" accessibilityState={{ disabled: busy }}
        accessibilityActions={[{ name: 'increment', label: '아래로 옮기기' }, { name: 'decrement', label: '위로 옮기기' }]}
        onAccessibilityAction={({ nativeEvent }) => move(item, nativeEvent.actionName === 'increment' ? 1 : -1)}>
        <AppIcon name="reorder-three-outline" size={22} color={Colors.gray400} accessible={false} />
      </Pressable>
    </View>
  </ScaleDecorator>;

  let body: React.ReactNode;
  if (loading) body = <LoadingSpinner fullScreen={false} />;
  else if (failed || !list) body = <View style={styles.notice}><GrayNotice text="불러오지 못했어요." action="다시 시도" onPress={() => { void refetch(); }} /></View>;
  else if (!canManageStore || !list.can_edit) body = <View style={styles.notice}><GrayNotice text="사장·점장만 순서를 바꿀 수 있어요." /></View>;
  else body = <DraggableFlatList keyboardShouldPersistTaps="handled" data={rows} keyExtractor={row => row.id} renderItem={renderItem} activationDistance={0} autoscrollThreshold={60}
    onDragEnd={({ data }) => { void saveOrder(data.map(row => row.id)); }} containerStyle={styles.flex} contentContainerStyle={styles.list}
    ListHeaderComponent={<Text style={styles.hint}>≡를 끌어 순서를 바꿔요. 놓으면 바로 저장해요.</Text>}
    ListEmptyComponent={<Text style={styles.empty}>{activeTab === TOPICS_TAB ? '아직 주제가 없어요.' : '이 주제에는 질문이 없어요.'}</Text>} />;

  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <BoardAppBar title="주제·순서 바꾸기" onBack={backToFaq} />
    {!!list && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.tabs} contentContainerStyle={styles.tabsContent}>
      <TextTabs tabs={tabs} value={activeTab} onChange={setTab} disabled={busy} />
    </ScrollView>}
    {body}
    <BoardMenuSheet visible={!!menuTopic} onClose={() => setMenuTopic(null)} items={menuTopic ? [
      { key: 'rename', label: '이름 바꾸기', onPress: () => { const topic = menuTopic; setMenuTopic(null); setTimeout(() => setRenaming({ topic, name: topic.name }), 350); } },
      { key: 'delete', label: '지우기', danger: true, onPress: () => { const topic = menuTopic; setMenuTopic(null); setTimeout(() => askRemove(topic), 350); } },
    ] : []} />
    <TitledSheet visible={!!renaming} title="주제 이름 바꾸기" onClose={() => setRenaming(null)} dirty={!!renaming && renaming.name.trim() !== renaming.topic.name}
      footer={<Button label="바꾸기" onPress={() => { void submitRename(); }} loading={busy} disabled={!renaming?.name.trim()} />}>
      <TextInput style={styles.renameInput} value={renaming?.name ?? ''} onChangeText={name => setRenaming(previous => previous && { ...previous, name })}
        maxLength={FAQ_TOPIC_MAX} autoFocus accessibilityLabel="주제 이름" returnKeyType="done" onSubmitEditing={() => { void submitRename(); }} editable={!busy} />
    </TitledSheet>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  notice: { paddingHorizontal: Spacing.screenX, paddingTop: 8 },
  tabs: { flexGrow: 0 },
  tabsContent: { paddingHorizontal: Spacing.screenX - 4 },
  list: { paddingHorizontal: Spacing.screenX, paddingTop: 4, paddingBottom: 40 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, paddingHorizontal: 4, paddingBottom: 10 },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, paddingHorizontal: 4, paddingTop: 12 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 56, paddingLeft: 16, paddingRight: 4, backgroundColor: Colors.white,
    borderRadius: 14, marginBottom: 6,
  },
  rowActive: { shadowColor: Colors.black, shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  rowName: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedSemiBold, fontSize: 15, lineHeight: 22, color: Colors.black },
  rowCount: { fontFamily: Fonts.geistMedium, fontSize: 13, color: Colors.gray400 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  renameInput: {
    minHeight: 52, borderRadius: 14, backgroundColor: Colors.gray100, paddingHorizontal: 16, fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black,
  },
});
