/**
 * S57 게시판 목록 (확정 시안 board-v2 A안 · 2026-12-05): 글자 탭(전체·공지·매장 변경·건의·자유) → 맨 위 고정 공지 → 글 줄 목록.
 * 누가 어떤 글을 보는지는 서버가 정한다(받는 사람이 아닌 공지·'사장·점장만' 건의·남이 숨긴 글은 오지 않는다).
 */
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useBoardList, useBoardPhotoUrls, useBoardWriteBlock } from '../../lib/hooks/useBoard';
import { EmptyState } from '../../lib/components/ui';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { TextTabs, type TextTab } from '../../lib/components/cleaning/cleaningUi';
import { BoardAppBar, BoardCard, boardWriteBlockMessage } from '../../lib/components/board/boardUi';
import { BoardPinnedRow, BoardPostRow } from '../../lib/components/board/BoardPostRows';
import type { BoardFilter, BoardPostSummary } from '../../lib/types/board';

const TABS: readonly TextTab<BoardFilter>[] = [
  { key: 'all', label: '전체' }, { key: 'notice', label: '공지' }, { key: 'change', label: '매장 변경' },
  { key: 'suggest', label: '건의' }, { key: 'free', label: '자유' },
];
const EMPTY: readonly BoardPostSummary[] = [];

function openPost(id: string) {
  router.push({ pathname: '/board/[id]', params: { id } } as never);
}

export default function BoardListScreen() {
  const { store } = useAuth();
  const [filter, setFilter] = useState<BoardFilter>('all');
  const { page, loading, failed, refetch, loadMore, loadingMore, moreFailed } = useBoardList(filter);
  const [refreshing, setRefreshing] = useState(false);
  const pinned = page?.pinned ?? EMPTY;
  const posts = page?.posts ?? EMPTY;
  const photoPaths = useMemo(() => posts.map(post => post.first_photo_path).filter((path): path is string => !!path), [posts]);
  const photoUrls = useBoardPhotoUrls(photoPaths);
  const writeBlock = useBoardWriteBlock();

  /** 운영자가 쓰기를 막은 계정이면 글쓰기 화면으로 옮기지 않고 안내한다(실제로 막는 쪽은 서버다). */
  function startWrite() {
    if (writeBlock.blocked) { Alert.alert('게시판 글쓰기가 제한됐어요', boardWriteBlockMessage(writeBlock.until)); return; }
    router.push('/board/new');
  }

  async function onRefresh() {
    setRefreshing(true);
    try { await refetch(); } finally { setRefreshing(false); }
  }

  let body: React.ReactNode;
  if (loading) {
    body = <SkeletonGroup label="게시판 불러오는 중">
      <BoardCard>{[0, 1, 2, 3, 4].map(index => <View key={index} style={[styles.skeletonRow, index > 0 && styles.skeletonBorder]}>
        <Skeleton width="70%" height={15} /><Skeleton width="40%" height={13} radius={6} />
      </View>)}</BoardCard>
    </SkeletonGroup>;
  } else if (failed || !page) {
    body = <GrayNotice text="게시판을 불러오지 못했어요." action="다시 시도" onPress={() => { void refetch(); }} />;
  } else if (pinned.length === 0 && posts.length === 0) {
    body = filter === 'all'
      ? <EmptyState icon="chatbubbles-outline" illustration={null} title="아직 글이 없어요" description="매장에서 바뀐 것, 건의할 것을 올려 보세요."
          ctaLabel="글쓰기" onCtaPress={startWrite} />
      : <EmptyState icon="chatbubbles-outline" illustration={null} title={`${TABS.find(tab => tab.key === filter)?.label ?? ''} 글이 아직 없어요`} />;
  } else {
    body = <>
      {pinned.length > 0 && <BoardCard>
        {pinned.map((post, index) => <BoardPinnedRow key={post.id} post={post} first={index === 0} onPress={() => openPost(post.id)} />)}
      </BoardCard>}
      {posts.length > 0 && <BoardCard>
        {posts.map((post, index) => <BoardPostRow key={post.id} post={post} first={index === 0}
          photoUrl={post.first_photo_path ? photoUrls[post.first_photo_path] : undefined} onPress={() => openPost(post.id)} />)}
      </BoardCard>}
      {page.has_more && <Pressable accessibilityRole="button" accessibilityLabel="글 더 보기" disabled={loadingMore}
        accessibilityState={{ disabled: loadingMore, busy: loadingMore }} onPress={() => { void loadMore(); }}
        style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
        {loadingMore ? <ActivityIndicator color={Colors.gray500} /> : <Text style={styles.moreText}>{moreFailed ? '더 불러오지 못했어요 · 다시 시도' : '더 보기'}</Text>}
      </Pressable>}
    </>;
  }

  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <BoardAppBar trail={store?.name} title="게시판" onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)'); }}
      action={{ label: '글쓰기', onPress: startWrite }} />
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.tabs} contentContainerStyle={styles.tabsContent}>
      <TextTabs tabs={TABS} value={filter} onChange={setFilter} />
    </ScrollView>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void onRefresh(); }} tintColor={Colors.primary} />}>
      {body}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  tabs: { flexGrow: 0 },
  tabsContent: { paddingHorizontal: Spacing.screenX - 4 },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 8, paddingBottom: 40, gap: 12 },
  skeletonRow: { minHeight: 72, paddingHorizontal: 16, justifyContent: 'center', gap: 8 },
  skeletonBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  more: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
  moreText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray600 },
  pressed: { opacity: 0.6 },
});
