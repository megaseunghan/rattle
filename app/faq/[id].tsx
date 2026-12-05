/**
 * S61 질문 보기 (확정 시안 faq-v1 · 2026-12-05): 주제 칩 → 질문 → 답(흰 카드) → 사진 → 마지막으로 고친 날·사람 → 같은 주제 다른 질문.
 * 매장 FAQ 목록 캐시(list_faq)를 같이 쓴다. 사장·점장만 오른쪽 위 '고치기'.
 */
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useFaqList, useFaqPhotoUrls } from '../../lib/hooks/useFaq';
import { findFaqItem } from '../../lib/faq/search';
import { backToFaq, openFaqEdit, openFaqItem } from '../../lib/faq/navigation';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { LoadingSpinner } from '../../lib/components/LoadingSpinner';
import { BoardAppBar, BoardCard, BoardChip } from '../../lib/components/board/boardUi';
import { BoardPhotoStrip } from '../../lib/components/board/BoardPhotos';
import { FaqQuestionRow, formatFaqEdited } from '../../lib/components/faq/faqUi';

export default function FaqItemScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const itemId = typeof params.id === 'string' ? params.id : '';
  const { store, canManageStore } = useAuth();
  const { list, loading, failed, refetch } = useFaqList();
  const found = useMemo(() => (list ? findFaqItem(list.topics, itemId) : null), [list, itemId]);
  const photoPaths = useMemo(() => found?.item.photos.map(photo => photo.path) ?? [], [found]);
  const urls = useFaqPhotoUrls(photoPaths);
  const canEdit = !!list?.can_edit && canManageStore;
  const [refreshing, setRefreshing] = useState(false);

  async function onRefresh() {
    setRefreshing(true);
    try { await refetch(); } finally { setRefreshing(false); }
  }

  const header = <BoardAppBar trail={store?.name} title="자주 묻는 질문" onBack={backToFaq}
    action={canEdit && found ? { label: '고치기', onPress: () => openFaqEdit(found.item.id) } : undefined} />;

  if (loading) return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>{header}<LoadingSpinner fullScreen={false} /></SafeAreaView>;
  if (failed || !list || !found) {
    return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {header}
      <View style={styles.notice}>
        {failed || !list
          ? <GrayNotice text="질문을 불러오지 못했어요." action="다시 시도" onPress={() => { void refetch(); }} />
          : <GrayNotice text="지웠거나 찾을 수 없는 질문이에요." action="목록으로" onPress={backToFaq} />}
      </View>
    </SafeAreaView>;
  }

  const { item, topic } = found;
  const others = topic.items.filter(entry => entry.id !== item.id);
  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    {header}
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void onRefresh(); }} tintColor={Colors.primary} />}>
      <View style={styles.head}>
        <View style={styles.chipLine}><BoardChip label={topic.name} /></View>
        <Text style={styles.question} accessibilityRole="header">{item.question}</Text>
      </View>
      <BoardCard style={styles.answerCard}><Text style={styles.answer} selectable>{item.answer}</Text></BoardCard>
      <BoardPhotoStrip photos={item.photos} urls={urls} />
      <Text style={styles.edited}>{formatFaqEdited(item)}</Text>
      {others.length > 0 && <View style={styles.others}>
        <Text style={styles.othersTitle} accessibilityRole="header">{topic.name} 다른 질문</Text>
        <BoardCard>
          {others.map((entry, index) => <FaqQuestionRow key={entry.id} question={entry.question} hasPhoto={entry.photos.length > 0}
            first={index === 0} onPress={() => openFaqItem(entry.id)} />)}
        </BoardCard>
      </View>}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  notice: { paddingHorizontal: Spacing.screenX, paddingTop: 8 },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 4, paddingBottom: 40, gap: 14 },
  head: { paddingHorizontal: 4, gap: 10 },
  chipLine: { flexDirection: 'row' },
  question: { fontFamily: Fonts.wantedBold, fontSize: 22, lineHeight: 31, color: Colors.black },
  answerCard: { paddingVertical: 18, paddingHorizontal: 20 },
  answer: { fontFamily: Fonts.wantedRegular, fontSize: 16, lineHeight: 27, color: Colors.gray700 },
  edited: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, paddingHorizontal: 4 },
  others: { gap: 8, marginTop: 8 },
  othersTitle: { fontFamily: Fonts.wantedBold, fontSize: 14, color: Colors.gray700, paddingHorizontal: 4 },
});
