/* design-system: S07 v2 확정(2026-11-30) — 상단 바 '매장 › 재고' + 작은 +(품목 추가, 정규직 이상).
 * 맨 위 7일 안내 → '품목 25개 · 적은 품목 5개' → 분류별 흰 카드(마지막 확인·적어요·더 보기·다 확인했어요). 회색 바탕, 막대·정상 재고율·탭 없음.
 * 장소 보기는 다음 작업(docs/intent/재고-레시피-화면.md 「정한 것」 1). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { useAuth } from '../../lib/contexts/AuthContext';
import { SectionShell } from '../../lib/components/section/SectionShell';
import { useStorePermissions } from '../../lib/hooks/useStorePermissions';
import { useStockOverview } from '../../lib/hooks/useStockOverview';
import { useRefreshOnReturn } from '../../lib/query/useRefreshOnReturn';
import { StockCategoryCard } from '../../lib/components/stock/StockCategoryCard';
import { StockCheckSheet } from '../../lib/components/stock/StockCheckSheet';
import { CategoryManageModal } from '../../lib/components/CategoryManageModal';
import { InlineToast } from '../../lib/components/purchase/PurchaseUi';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { EmptyState } from '../../lib/components/ui';
import { AppIcon } from '../../lib/icons/AppIcon';
import {
  groupByCategory, isLowOrOut, josa, staleCategories, staleNotice, type StockItem,
} from '../../lib/utils/stockCheck';

const TOAST_MS = 2600;
const REFRESH_DOMAINS = ['ingredients', 'ingredient-checks', 'store-taxonomies'] as const;

export function StockScreen({ active = true }: { active?: boolean }) {
  const insets = useSafeAreaInsets();
  const { store } = useAuth();
  const { canAdjustStock, canManageStock, isAdmin } = useStorePermissions();
  const overview = useStockOverview(active);
  useRefreshOnReturn({ active, storeId: store?.id, domains: REFRESH_DOMAINS });
  const [now, setNow] = useState(() => new Date());
  const [sheetCategory, setSheetCategory] = useState<string | null>(null);
  const afterSheetClose = useRef<(() => void) | null>(null);
  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  // '오늘·어제·N일 전'과 7일 안내의 기준 시각: 앱으로 돌아오거나 자료를 새로 받으면 다시 잡는다.
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state === 'active') setNow(new Date()); });
    return () => sub.remove();
  }, []);
  useEffect(() => { if (overview.updatedAt) setNow(new Date()); }, [overview.updatedAt]);
  // 매장이 바뀌면 열린 시트를 닫는다(다른 매장 품목을 고치지 않게).
  useEffect(() => { setSheetCategory(null); afterSheetClose.current = null; }, [store?.id]);

  const groups = useMemo(() => groupByCategory(overview.items, overview.categoryOrder), [overview.items, overview.categoryOrder]);
  const lowCount = useMemo(() => overview.items.filter(isLowOrOut).length, [overview.items]);
  const stale = useMemo(() => staleCategories(groups, overview.checks, now), [groups, overview.checks, now]);
  const notice = staleNotice(stale);
  const sheetGroup = groups.find(group => group.category === sheetCategory);

  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  const openSheet = useCallback((category: string) => { setNow(new Date()); setSheetCategory(category); }, []);
  const openItem = useCallback((item: StockItem) => router.push(`/stock/${item.id}`), []);
  function closeSheetThen(next: () => void) { afterSheetClose.current = next; setSheetCategory(null); }

  async function onRefresh() {
    setRefreshing(true);
    try { await overview.refetch(); setNow(new Date()); } finally { setRefreshing(false); }
  }
  async function confirm(category: string, counts: { id: string; current_stock: number }[]) {
    const saved = await overview.confirm({ category, counts, items: sheetGroup?.items ?? [] });
    setNow(new Date());
    setSheetCategory(null);
    showToast(saved.cacheRefreshFailed
      ? `${category}${josa(category, '을', '를')} 확인했다고 남겼어요. 당겨서 새로고침해 주세요.`
      : `${category}${josa(category, '을', '를')} 지금 확인했다고 남겼어요`);
  }

  const categoryManager = {
    ...overview.categoryManager,
    rename: async (oldName: string, newName: string) => { await overview.categoryManager.rename(oldName, newName); await overview.refetch(); },
    remove: async (name: string) => { await overview.categoryManager.remove(name); await overview.refetch(); },
  };

  let body: React.ReactNode;
  if (overview.loading) {
    body = <SkeletonGroup label="재고 불러오는 중" style={s.cards}>
      {[0, 1].map(card => <View key={card} style={s.skeletonCard}>
        <Skeleton width="34%" height={20} />
        {(['58%', '44%', '52%'] as const).map((width, row) => <Skeleton key={row} width={width} height={15} />)}
      </View>)}
    </SkeletonGroup>;
  } else if (overview.error && !overview.items.length) {
    body = <EmptyState illustration="load-error" icon="alert-circle-outline" title="재고를 불러오지 못했어요"
      description="잠시 뒤 다시 불러와 주세요." ctaLabel="다시 불러오기" onCtaPress={() => { void overview.refetch(); }} />;
  } else if (!groups.length) {
    body = <EmptyState icon="cube-outline" illustration="inventory" title="등록된 재고가 없어요"
      description={canManageStock ? '품목을 추가하면 분류별로 남은 양을 확인할 수 있어요.' : '정규직이나 점장님이 품목을 등록하면 여기에서 확인할 수 있어요.'}
      ctaLabel={canManageStock ? '품목 추가하기' : undefined} onCtaPress={canManageStock ? () => router.push('/stock/new') : undefined} />;
  } else {
    body = <>
      {notice && <View style={s.notice} accessible={false}>
        <AppIcon name="information-circle-outline" size={20} color={Colors.gray600} accessible={false} />
        <Text style={s.noticeText} accessibilityLiveRegion="polite">{notice}</Text>
        {canAdjustStock && <Pressable onPress={() => openSheet(stale[0].category)} accessibilityRole="button"
          accessibilityLabel={`${stale[0].category} 확인하기`} style={({ pressed }) => [s.noticeAction, pressed && s.pressed]}>
          <Text style={s.noticeActionText}>확인하기</Text>
        </Pressable>}
      </View>}
      <Text style={s.summary} accessibilityLabel={`품목 ${overview.items.length}개, 적은 품목 ${lowCount}개`}>
        품목 <Text style={s.summaryStrong}>{overview.items.length}</Text>개 · 적은 품목 <Text style={s.summaryStrong}>{lowCount}</Text>개
      </Text>
      <View style={s.cards}>
        {groups.map(group => <StockCategoryCard key={group.category} group={group} check={overview.checks.get(group.category)}
          checksFailed={overview.checksFailed} now={now} onOpenItem={openItem} onCheck={openSheet} canCheck={canAdjustStock} />)}
      </View>
    </>;
  }

  return <View style={s.container}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 40 }]} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}>
      {body}
    </ScrollView>
    <StockCheckSheet category={sheetCategory} items={sheetGroup?.items ?? []} check={sheetCategory ? overview.checks.get(sheetCategory) : undefined}
      checksFailed={overview.checksFailed} now={now} canAddItem={canManageStock} canEditCategories={isAdmin}
      onClose={() => setSheetCategory(null)}
      onDismiss={() => { const next = afterSheetClose.current; afterSheetClose.current = null; next?.(); }}
      onAddItem={category => closeSheetThen(() => router.push({ pathname: '/stock/new', params: { category } }))}
      onOpenItem={item => closeSheetThen(() => openItem(item))}
      onEditCategories={() => closeSheetThen(() => setCategoryModalVisible(true))}
      onConfirm={confirm} />
    <CategoryManageModal visible={categoryModalVisible && isAdmin} onClose={() => setCategoryModalVisible(false)}
      title="재고 분류 고치기" removeConfirmHint="이 분류의 품목은 '기타'로 옮겨져요."
      categories={categoryManager.categories} loading={categoryManager.loading}
      add={categoryManager.add} rename={categoryManager.rename} remove={categoryManager.remove} />
    {toast && <InlineToast message={toast} bottom={insets.bottom + 24} />}
  </View>;
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  content: { paddingHorizontal: 16, paddingTop: 8, gap: 16 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingLeft: 16, paddingRight: 6, borderRadius: 16, backgroundColor: Colors.gray100 },
  noticeText: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedMedium, fontSize: 14, lineHeight: 20, color: Colors.gray700 },
  noticeAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 10 },
  noticeActionText: { fontFamily: Fonts.wantedBold, fontSize: 15, color: Colors.action },
  summary: { paddingHorizontal: 4, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray500 },
  summaryStrong: { fontFamily: Fonts.geistSemiBold, color: Colors.gray800 },
  cards: { gap: 12 },
  skeletonCard: { backgroundColor: Colors.white, borderRadius: 24, padding: 20, gap: 14 },
  pressed: { opacity: 0.7 },
});

/** 더보기 바로가기 화면(상단 바 '매장 › 재고', 정규직 이상은 + 로 품목 추가). */
export default function StockScreenRoute() {
  const { canManageStock } = useStorePermissions();
  return <SectionShell title="재고" action={canManageStock ? { label: '품목 추가하기', onPress: () => router.push('/stock/new') } : undefined}>
    <StockScreen />
  </SectionShell>;
}
