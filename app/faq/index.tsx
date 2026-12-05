/**
 * S60 자주 묻는 질문 목록 (확정 시안 faq-v1 A안 · 2026-12-05): 찾기 칸 → 주제 글자 탭(전체·주제들) → 질문 줄 목록.
 * 찾는 중에는 탭을 숨기고 질문·답 본문에서 찾은 줄만 보여 준다. 사장·점장만 '질문 쓰기'·'주제·순서 바꾸기'·처음 채우기가 보인다.
 * 누가 보는지는 서버가 정한다(매장 현재 멤버만). 화면은 쓰기 버튼을 숨기기만 하고 서버가 다시 막는다.
 */
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useFaqImportSources, useFaqList } from '../../lib/hooks/useFaq';
import { normalizeFaqQuery, searchFaq, visibleFaqTopics } from '../../lib/faq/search';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { TextTabs, type TextTab } from '../../lib/components/cleaning/cleaningUi';
import { BoardAppBar, BoardCard } from '../../lib/components/board/boardUi';
import { FaqLinkRow, FaqQuestionRow, FaqSearchField, FaqTopicCaption } from '../../lib/components/faq/faqUi';
import { FaqEmpty } from '../../lib/components/faq/FaqEmpty';
import { openFaqItem as openItem, openFaqOrder, openFaqWrite } from '../../lib/faq/navigation';
import type { FaqTopic } from '../../lib/types/faq';

const ALL = 'all';


function TopicCard({ topic, onOpen }: { topic: FaqTopic; onOpen: (id: string) => void }) {
  return <BoardCard>
    {topic.items.map((item, index) => <FaqQuestionRow key={item.id} question={item.question} hasPhoto={item.photos.length > 0}
      first={index === 0} onPress={() => onOpen(item.id)} />)}
  </BoardCard>;
}

export default function FaqListScreen() {
  const { store, canManageStore } = useAuth();
  const { list, loading, failed, refetch } = useFaqList();
  // 역할 미리보기 중에는 직원 화면으로 보인다(canManageStore가 미리보기를 반영한다).
  const canEdit = !!list?.can_edit && canManageStore;
  const topics = useMemo(() => visibleFaqTopics(list?.topics ?? []), [list]);
  const empty = !!list && topics.length === 0;
  const { sources } = useFaqImportSources(canEdit && empty);
  const [tab, setTab] = useState<string>(ALL);
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const searching = normalizeFaqQuery(query).length > 0;
  const hits = useMemo(() => searchFaq(topics, query), [topics, query]);
  // 고른 주제가 사라졌으면(다른 기기에서 지움) 전체로 돌아간다.
  const activeTab = tab === ALL || topics.some(topic => topic.id === tab) ? tab : ALL;
  const tabs = useMemo<TextTab<string>[]>(() => [{ key: ALL, label: '전체' }, ...topics.map(topic => ({ key: topic.id, label: topic.name }))], [topics]);

  async function onRefresh() {
    setRefreshing(true);
    try { await refetch(); } finally { setRefreshing(false); }
  }

  let body: React.ReactNode;
  if (loading) {
    body = <SkeletonGroup label="자주 묻는 질문 불러오는 중">
      <BoardCard>{[0, 1, 2, 3, 4].map(index => <View key={index} style={[styles.skeletonRow, index > 0 && styles.skeletonBorder]}>
        <Skeleton width="72%" height={15} />
      </View>)}</BoardCard>
    </SkeletonGroup>;
  } else if (failed || !list) {
    body = <GrayNotice text="자주 묻는 질문을 불러오지 못했어요." action="다시 시도" onPress={() => { void refetch(); }} />;
  } else if (empty) {
    body = <FaqEmpty canEdit={canEdit} sources={sources} />;
  } else if (searching) {
    body = hits.length > 0
      ? <BoardCard>{hits.map((hit, index) => <FaqQuestionRow key={hit.item.id} question={hit.item.question} hasPhoto={hit.item.photos.length > 0}
          first={index === 0} query={query} topicName={hit.topicName} snippet={hit.snippet} onPress={() => openItem(hit.item.id)} />)}</BoardCard>
      : <BoardCard style={styles.noResult}>
          <Text style={styles.noResultTitle}>‘{normalizeFaqQuery(query)}’에 맞는 질문이 없어요</Text>
          {canEdit
            ? <FaqLinkRow icon="add" label="이 질문 새로 쓰기" onPress={() => openFaqWrite({ question: normalizeFaqQuery(query) })} />
            : <Text style={styles.noResultHint}>사장·점장에게 물어봐 주세요.</Text>}
        </BoardCard>;
  } else {
    const shown = activeTab === ALL ? topics : topics.filter(topic => topic.id === activeTab);
    body = <>
      {shown.map(topic => <View key={topic.id} style={styles.group}>
        {activeTab === ALL && <FaqTopicCaption name={topic.name} count={topic.items.length} />}
        <TopicCard topic={topic} onOpen={openItem} />
      </View>)}
      {canEdit && <BoardCard><FaqLinkRow icon="reorder-three-outline" label="주제·순서 바꾸기" onPress={openFaqOrder} /></BoardCard>}
    </>;
  }

  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <BoardAppBar trail={store?.name} title="자주 묻는 질문" onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)'); }}
      action={canEdit ? { label: '질문 쓰기', onPress: () => openFaqWrite() } : undefined} />
    {!!list && !empty && <View style={styles.searchWrap}><FaqSearchField value={query} onChangeText={setQuery} /></View>}
    {!!list && !empty && !searching && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      style={styles.tabs} contentContainerStyle={styles.tabsContent}>
      <TextTabs tabs={tabs} value={activeTab} onChange={setTab} />
    </ScrollView>}
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void onRefresh(); }} tintColor={Colors.primary} />}>
      {body}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  searchWrap: { paddingHorizontal: Spacing.screenX, paddingBottom: 4 },
  tabs: { flexGrow: 0 },
  tabsContent: { paddingHorizontal: Spacing.screenX - 4 },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 8, paddingBottom: 40, gap: 12 },
  group: { gap: 8 },
  skeletonRow: { minHeight: 56, paddingHorizontal: 16, justifyContent: 'center' },
  skeletonBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  noResult: { paddingTop: 20 },
  noResultTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black, paddingHorizontal: 16, paddingBottom: 8 },
  noResultHint: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, paddingHorizontal: 16, paddingBottom: 20 },
});
