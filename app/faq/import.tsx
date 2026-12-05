/**
 * S64 다른 매장에서 가져오기 (확정 시안 faq-v1 · 2026-12-05, 사장·점장).
 * 내가 사장·점장인 다른 매장을 고르고 → 그 매장 질문을 주제별로 체크(처음엔 모두) → 가져오기.
 * 가져온 질문은 이 매장의 복사본이다. 같은 주제·같은 질문이 이미 있으면 서버가 건너뛴다. 권한은 서버가 두 매장 모두 다시 확인한다.
 */
import { useMemo, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useFaqImport, useFaqImportSources, useFaqList } from '../../lib/hooks/useFaq';
import { backToFaq } from '../../lib/faq/navigation';
import { faqImportDoneMessage } from '../../lib/faq/format';
import { getErrorMessage } from '../../lib/utils/error';
import { Button } from '../../lib/components/ui';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { LoadingSpinner } from '../../lib/components/LoadingSpinner';
import { AppIcon } from '../../lib/icons/AppIcon';
import { BoardAppBar, BoardCard } from '../../lib/components/board/boardUi';
import { FaqTopicCaption } from '../../lib/components/faq/faqUi';

function Check({ checked }: { checked: boolean }) {
  return <View style={[styles.checkbox, checked && styles.checkboxOn]}>
    {checked && <AppIcon name="checkmark" size={14} color={Colors.white} accessible={false} />}
  </View>;
}

export default function FaqImportScreen() {
  const { store, canManageStore } = useAuth();
  const insets = useSafeAreaInsets();
  const { sources, loading: sourcesLoading, failed: sourcesFailed, refetch: refetchSources } = useFaqImportSources(canManageStore);
  const [picked, setPicked] = useState<string | null>(null);
  const fromId = picked && sources.some(source => source.store_id === picked) ? picked : sources[0]?.store_id ?? '';
  const from = sources.find(source => source.store_id === fromId);
  const { list, loading, failed, refetch } = useFaqList(fromId || undefined, !!fromId);
  // 뺀 것만 기억한다: 처음엔 모두 고른 상태이고, 다시 받아 새 질문이 생겨도 고른 쪽에 들어간다.
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const { run } = useFaqImport();
  const topics = useMemo(() => (list?.topics ?? []).filter(topic => topic.items.length > 0), [list]);
  const allIds = useMemo(() => topics.flatMap(topic => topic.items.map(item => item.id)), [topics]);
  const chosen = allIds.filter(id => !excluded.has(id));
  const allOn = chosen.length === allIds.length && allIds.length > 0;

  function toggle(id: string) {
    setExcluded(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  async function onRefresh() {
    setRefreshing(true);
    try { await Promise.all([refetchSources(), refetch()]); } finally { setRefreshing(false); }
  }

  async function submit() {
    if (!fromId || chosen.length === 0 || busy) return;
    setBusy(true);
    try {
      const result = await run(fromId, chosen);
      Alert.alert(faqImportDoneMessage(result.item_ids.length, result.skipped), undefined, [{ text: '확인', onPress: () => router.dismissTo('/faq' as never) }]);
    } catch (error) {
      // 원본 매장 질문이 그 사이 바뀌었을 수 있다(FAQ_STALE). 다시 받아 고를 목록을 새로 보여 준다.
      void refetch();
      Alert.alert(getErrorMessage(error, '가져오지 못했어요. 다시 시도해 주세요.'));
    } finally { setBusy(false); }
  }

  const header = <BoardAppBar trail={store?.name} title="다른 매장에서 가져오기" onBack={backToFaq} />;
  let body: React.ReactNode;
  if (!canManageStore) body = <GrayNotice text="사장·점장만 가져올 수 있어요." />;
  else if (sourcesLoading) body = <LoadingSpinner fullScreen={false} />;
  else if (sourcesFailed) body = <GrayNotice text="가져올 매장을 불러오지 못했어요." action="다시 시도" onPress={() => { void refetchSources(); }} />;
  else if (sources.length === 0) body = <GrayNotice text="가져올 질문이 있는 다른 매장이 없어요." action="목록으로" onPress={backToFaq} />;
  else body = <>
    <Text style={styles.label}>어느 매장에서</Text>
    <BoardCard>
      {sources.map((source, index) => {
        const selected = source.store_id === fromId;
        return <Pressable key={source.store_id} accessibilityRole="radio" accessibilityLabel={`${source.name}, 질문 ${source.count}개`}
          accessibilityState={{ selected, disabled: busy }} disabled={busy}
          onPress={() => { setPicked(source.store_id); setExcluded(new Set()); }}
          style={({ pressed }) => [styles.row, index > 0 && styles.border, pressed && styles.pressed]}>
          <View style={[styles.radio, selected && styles.radioOn]}>{selected && <View style={styles.radioDot} />}</View>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>{source.name}</Text>
            <Text style={styles.rowSub}>질문 {source.count}개</Text>
          </View>
        </Pressable>;
      })}
    </BoardCard>
    {loading ? <LoadingSpinner fullScreen={false} />
      : failed || !list ? <GrayNotice text="질문을 불러오지 못했어요." action="다시 시도" onPress={() => { void refetch(); }} />
      : <>
        <BoardCard>
          <Pressable accessibilityRole="checkbox" accessibilityLabel="모두 고르기" accessibilityState={{ checked: allOn, disabled: busy }} disabled={busy}
            onPress={() => setExcluded(allOn ? new Set(allIds) : new Set())} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
            <Check checked={allOn} />
            <Text style={[styles.rowTitle, styles.flex]}>모두 고르기</Text>
          </Pressable>
        </BoardCard>
        {topics.map(topic => <View key={topic.id} style={styles.group}>
          <FaqTopicCaption name={topic.name} count={topic.items.length} />
          <BoardCard>
            {topic.items.map((item, index) => {
              const checked = !excluded.has(item.id);
              return <Pressable key={item.id} accessibilityRole="checkbox" accessibilityLabel={item.question} accessibilityState={{ checked, disabled: busy }}
                disabled={busy} onPress={() => toggle(item.id)} style={({ pressed }) => [styles.row, index > 0 && styles.border, pressed && styles.pressed]}>
                <Check checked={checked} />
                <Text style={[styles.rowTitle, styles.flex]}>{item.question}</Text>
              </Pressable>;
            })}
          </BoardCard>
        </View>)}
        {!!from && <Text style={styles.hint}>가져온 질문은 이 매장 것이 돼요. 고쳐도 {from.name}은 그대로예요.</Text>}
      </>}
  </>;

  const ready = canManageStore && !!list && sources.length > 0;
  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    {header}
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void onRefresh(); }} tintColor={Colors.primary} />}>{body}</ScrollView>
    {ready && <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      <Button label={chosen.length > 0 ? `질문 ${chosen.length}개 가져오기` : '가져올 질문을 골라 주세요'} onPress={() => { void submit(); }}
        disabled={chosen.length === 0} loading={busy} />
    </View>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1, minWidth: 0 },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 8, paddingBottom: 24, gap: 12 },
  label: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black, paddingHorizontal: 4 },
  group: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10, paddingHorizontal: 16 },
  border: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  pressed: { backgroundColor: Colors.gray50 },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, lineHeight: 22, color: Colors.black },
  rowSub: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, marginTop: 2 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: Colors.gray300, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: Colors.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: Colors.primary },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: Colors.gray300, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, paddingHorizontal: 4 },
  bottom: { paddingHorizontal: Spacing.screenX, paddingTop: 12, backgroundColor: Colors.homeCanvas },
});
