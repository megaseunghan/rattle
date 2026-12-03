/* design-system: S07 v2 확정(2026-11-30) — 상단 바 '매장 › 레시피' + 작은 +(관리 시트, 정규직 이상).
 * '음료 5개' + 오른쪽 글자 탭(매장 카테고리, 좌우로 밀어도 바뀜) → 2열 4:3 갤러리(사진·'사진 없어요' + 이름) → 누르면 레시피 시트.
 * 원가는 파트타이머에게만 숨김(권한 표 2026-12-03). 정렬·목록 휴지통 없음. 관리 기능은 + 시트(docs/intent/재고-레시피-화면.md 「정한 것」 3·4). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, PanResponder, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { useAuth } from '../../lib/contexts/AuthContext';
import { SectionShell } from '../../lib/components/section/SectionShell';
import { useRecipes } from '../../lib/hooks/useRecipes';
import { useStorePermissions } from '../../lib/hooks/useStorePermissions';
import { useTossSync } from '../../lib/hooks/useTossSync';
import { useRecipePhotoUrls } from '../../lib/hooks/useRecipePhotoUrls';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { CatalogImportModal } from '../../lib/components/CatalogImportModal';
import { BulkCategoryModal } from '../../lib/components/BulkCategoryModal';
import { InlineToast } from '../../lib/components/purchase/PurchaseUi';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { EmptyState } from '../../lib/components/ui';
import { RecipePhoto } from '../../lib/components/recipe/RecipePhoto';
import { RecipeSheet } from '../../lib/components/recipe/RecipeSheet';
import { RecipeCategorySheet, RecipeManageSheet, type RecipeManageAction } from '../../lib/components/recipe/RecipeManageSheets';
import {
  deleteRecipeCategory, getRecipesByCategory, renameRecipeCategory, upsertRecipesFromCatalog, type RecipeWithIngredients,
} from '../../lib/services/recipes';
import { getErrorMessage } from '../../lib/utils/error';
import type { TossCatalogItem } from '../../types';

const UNCLASSIFIED = '미분류';
const TOAST_MS = 2600;
/** 좌우로 이만큼 밀면 옆 카테고리로 */
const SWIPE_DISTANCE = 56;

type Modal = 'manage' | 'categories' | 'bulk' | 'catalog' | null;

export function recipeCategoryTabs(recipes: readonly RecipeWithIngredients[]): string[] {
  const names = [...new Set(recipes.map(recipe => recipe.category || UNCLASSIFIED))];
  return names.sort((a, b) => (a === UNCLASSIFIED ? 1 : b === UNCLASSIFIED ? -1 : a.localeCompare(b, 'ko')));
}

const RecipeTile = function RecipeTile({ recipe, url, failed, onPress }: { recipe: RecipeWithIngredients; url: string | undefined; failed: boolean; onPress: (recipe: RecipeWithIngredients) => void }) {
  return <Pressable onPress={() => onPress(recipe)} accessibilityRole="button" accessibilityLabel={`${recipe.name} 레시피 보기`}
    style={({ pressed }) => [s.tile, pressed && s.tilePressed]}>
    <RecipePhoto path={recipe.photo_path} url={recipe.photo_path ? url : undefined} failed={failed} compact />
    <Text style={s.tileName} numberOfLines={2}>{recipe.name}</Text>
  </Pressable>;
};

export interface RecipesScreenProps {
  /** + 를 눌러 관리 시트를 열지(상단 바가 화면 밖에 있어 경로 화면이 들고 있다). */
  menuOpen?: boolean;
  onMenuClose?: () => void;
}

export function RecipesScreen({ menuOpen = false, onMenuClose }: RecipesScreenProps) {
  const insets = useSafeAreaInsets();
  const { store } = useAuth();
  const { canReadRecipes, canManageRecipes, canSeeCost, isAdmin } = useStorePermissions();
  const writeAccess = useRef({ allowed: canManageRecipes, admin: isAdmin, storeId: store?.id });
  writeAccess.current = { allowed: canManageRecipes, admin: isAdmin, storeId: store?.id };
  const { data, loading, loadingMore, hasMore, loadMore, error, refetch, remove, bulkUpdateCategory, fetching, loadMoreFailed } = useRecipes();
  const { syncCatalog } = useTossSync();

  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [openRecipeId, setOpenRecipeId] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const nextModal = useRef<(() => void) | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [importingPos, setImportingPos] = useState(false);
  const [catalogItems, setCatalogItems] = useState<TossCatalogItem[]>([]);
  const [bulkItems, setBulkItems] = useState<{ id: string; name: string }[]>([]);
  const [loadingBulk, setLoadingBulk] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  useFocusEffect(useCallback(() => { void refetch(false); }, [refetch]));
  // 카테고리별로 나눠 보이려면 전부 필요하다(이름순 20개씩 이어 받기). 다음 쪽 받기가 실패하면 멈추고
  // '다시 불러오기'로만 다시 시도한다(실패를 계속 다시 부르지 않음).
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;
  const [retryNonce, setRetryNonce] = useState(0);
  const triedAt = useRef<string | null>(null);
  useEffect(() => {
    const key = `${data.length}:${retryNonce}`;
    if (!hasMore || fetching || triedAt.current === key) return;
    if (loadMoreFailed && triedAt.current?.startsWith(`${data.length}:`)) return;
    void loadMoreRef.current().then(started => { if (started) triedAt.current = key; });
  }, [hasMore, fetching, loadMoreFailed, data.length, retryNonce]);
  const retryMore = useCallback(() => { triedAt.current = null; setRetryNonce(value => value + 1); }, []);
  // 매장이 바뀌면 열린 시트를 닫는다.
  useEffect(() => { setOpenRecipeId(null); setModal(null); setActiveCategory(null); nextModal.current = null; triedAt.current = null; }, [store?.id]);
  // 상단 바 + → 관리 시트
  useEffect(() => { if (menuOpen) { setModal(current => current ?? 'manage'); onMenuClose?.(); } }, [menuOpen, onMenuClose]);

  const tabs = useMemo(() => recipeCategoryTabs(data), [data]);
  const current = activeCategory && tabs.includes(activeCategory) ? activeCategory : tabs[0] ?? null;
  const shown = useMemo(() => data.filter(recipe => (recipe.category || UNCLASSIFIED) === current), [data, current]);
  const openRecipe = openRecipeId ? data.find(recipe => recipe.id === openRecipeId) ?? null : null;
  const photoPaths = useMemo(() => [...shown.map(recipe => recipe.photo_path), openRecipe?.photo_path], [shown, openRecipe]);
  const photos = useRecipePhotoUrls(photoPaths, canReadRecipes);
  const unclassifiedCount = useMemo(() => data.filter(recipe => recipe.category === UNCLASSIFIED).length, [data]);
  const countOf = useCallback((category: string) => data.filter(recipe => recipe.category === category).length, [data]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  /** iOS는 앞 모달이 다 내려간 뒤에야 다음 모달·화면을 열 수 있다. */
  function closeThen(next: () => void) { nextModal.current = next; setModal(null); setOpenRecipeId(null); }
  function onDismissed() { const next = nextModal.current; nextModal.current = null; next?.(); }

  const moveTab = useCallback((step: number) => {
    if (!current || tabs.length < 2) return;
    const index = tabs.indexOf(current);
    const next = tabs[index + step];
    if (next) setActiveCategory(next);
  }, [current, tabs]);
  const moveRef = useRef(moveTab);
  moveRef.current = moveTab;
  const swipe = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 18 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderRelease: (_, g) => {
      if (g.dx <= -SWIPE_DISTANCE) moveRef.current(1);
      else if (g.dx >= SWIPE_DISTANCE) moveRef.current(-1);
    },
  })).current;

  async function onRefresh() {
    setRefreshing(true);
    try { await refetch(); } finally { setRefreshing(false); retryMore(); }
  }

  async function importPos() {
    if (!writeAccess.current.admin) return;
    setImportingPos(true);
    try {
      const items = await syncCatalog();
      const existing = new Set(data.map(recipe => recipe.name));
      const fresh = items.filter(item => !existing.has(item.itemName));
      if (!fresh.length) { setModal(null); showToast('새로 가져올 포스 메뉴가 없어요'); return; }
      setCatalogItems(fresh);
      if (modal === 'manage') closeThen(() => setModal('catalog'));
      else setModal('catalog');
    } catch (e) {
      Alert.alert('포스 메뉴를 가져오지 못했어요', getErrorMessage(e, '잠시 뒤 다시 해 주세요.'));
    } finally { setImportingPos(false); }
  }
  async function confirmCatalog(selected: TossCatalogItem[]) {
    if (!store || !writeAccess.current.admin || writeAccess.current.storeId !== store.id) return;
    try {
      const count = await upsertRecipesFromCatalog(store.id, selected.map(item => ({
        name: item.itemName, category: item.categoryName || UNCLASSIFIED, sellingPrice: item.price,
      })));
      setModal(null);
      await refetch();
      showToast(`레시피 ${count}개를 가져왔어요`);
    } catch (e) {
      Alert.alert('레시피를 가져오지 못했어요', getErrorMessage(e, '잠시 뒤 다시 해 주세요.'));
    }
  }
  function selectManage(action: RecipeManageAction) {
    if (action === 'add') closeThen(() => router.push('/recipes/new'));
    else if (action === 'categories') closeThen(() => setModal('categories'));
    else void importPos();
  }
  async function openUnclassified() {
    if (!store || !writeAccess.current.allowed) return;
    setLoadingBulk(true);
    try {
      const items = await getRecipesByCategory(store.id, UNCLASSIFIED);
      setBulkItems(items);
      closeThen(() => setModal('bulk'));
    } catch (e) {
      Alert.alert('미분류 레시피를 불러오지 못했어요', getErrorMessage(e, '잠시 뒤 다시 해 주세요.'));
    } finally { setLoadingBulk(false); }
  }
  async function renameCategory(from: string, to: string) {
    if (!store || !writeAccess.current.allowed) return;
    await renameRecipeCategory(store.id, from, to);
    if (activeCategory === from) setActiveCategory(to);
    await refetch();
  }
  async function removeCategory(category: string) {
    if (!store || !writeAccess.current.allowed) return;
    await deleteRecipeCategory(store.id, category);
    await refetch();
  }

  function editRecipe(recipe: RecipeWithIngredients) {
    if (!writeAccess.current.allowed) return;
    closeThen(() => router.push({ pathname: '/recipes/new', params: { id: recipe.id } }));
  }
  function deleteRecipe(recipe: RecipeWithIngredients) {
    Alert.alert(`${recipe.name} 레시피를 지울까요?`, '지우면 직원도 더 이상 볼 수 없어요.', [
      { text: '닫기', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: async () => {
        // 확인 창을 연 사이 권한·매장이 바뀌었으면 지우지 않는다.
        // 레시피 지우기는 정규직도 한다(권한 표 2026-12-03). POS 가져오기만 사장·점장.
        if (!writeAccess.current.allowed || recipe.store_id !== writeAccess.current.storeId) return;
        setDeleting(true);
        try {
          if (await remove(recipe.id, recipe.photo_path)) {
            setOpenRecipeId(null);
            showToast('레시피를 지웠어요');
          } else {
            Alert.alert('레시피를 지우지 못했어요', '잠시 뒤 다시 해 주세요.');
          }
        } finally { setDeleting(false); }
      } },
    ]);
  }

  if (!canReadRecipes) return <ErrorMessage message="매장을 선택한 뒤 레시피를 열어 주세요." />;

  let body: React.ReactNode;
  if (loading) {
    body = <SkeletonGroup label="레시피 불러오는 중" style={s.card}>
      <View style={s.grid}>{[0, 1, 2, 3].map(key => <View key={key} style={s.tile}>
        <Skeleton width="100%" height={100} radius={16} />
        <Skeleton width="60%" height={15} />
      </View>)}</View>
    </SkeletonGroup>;
  } else if (error && !data.length) {
    body = <View style={s.card}><EmptyState illustration="load-error" icon="alert-circle-outline" title="레시피를 불러오지 못했어요"
      description="잠시 뒤 다시 불러와 주세요." ctaLabel="다시 불러오기" onCtaPress={() => { void refetch(); }} /></View>;
  } else if (!data.length) {
    body = <View style={[s.card, s.empty]}>
      <Text style={s.emptyTitle}>아직 등록한 레시피가 없어요</Text>
      <Text style={s.emptyText}>{canManageRecipes ? '만드는 법과 완성 사진을 올려 두면\n직원이 보고 따라 만들 수 있어요.' : '레시피가 올라오면 여기에서\n만드는 법을 볼 수 있어요.'}</Text>
      {canManageRecipes && <Pressable onPress={() => router.push('/recipes/new')} accessibilityRole="button" style={({ pressed }) => [s.primary, pressed && s.primaryPressed]}>
        <Text style={s.primaryText}>레시피 추가하기</Text>
      </Pressable>}
      {isAdmin && <Pressable onPress={() => { void importPos(); }} disabled={importingPos} accessibilityRole="button"
        accessibilityState={{ busy: importingPos }} style={({ pressed }) => [s.secondary, pressed && s.tilePressed]}>
        {importingPos ? <ActivityIndicator color={Colors.action} /> : <Text style={s.secondaryText}>포스 메뉴 가져오기</Text>}
      </Pressable>}
    </View>;
  } else {
    body = <>
      <View style={s.viewRow}>
        <Text style={s.meta} accessibilityLabel={`${current} ${shown.length}개`}>
          {current} <Text style={s.metaStrong}>{shown.length}</Text>개
        </Text>
        <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={s.tabsScroll} contentContainerStyle={s.tabs}
          accessibilityRole="tablist" accessibilityLabel="레시피 카테고리">
          {tabs.map(tab => <Pressable key={tab} onPress={() => setActiveCategory(tab)} accessibilityRole="tab"
            accessibilityState={{ selected: tab === current }} style={s.tab}>
            <Text style={[s.tabText, tab === current && s.tabTextActive]}>{tab}</Text>
          </Pressable>)}
        </ScrollView>
      </View>
      <View style={s.card} {...swipe.panHandlers} accessibilityLabel={`${current} 레시피`}>
        <View style={s.grid}>
          {shown.map(recipe => <RecipeTile key={recipe.id} recipe={recipe} url={recipe.photo_path ? photos.urls[recipe.photo_path] : undefined}
            failed={photos.failed || photos.settled} onPress={item => setOpenRecipeId(item.id)} />)}
        </View>
        {loadMoreFailed && hasMore && !loadingMore
          ? <Pressable onPress={retryMore} accessibilityRole="button" style={({ pressed }) => [s.moreFail, pressed && s.tilePressed]}>
            <Text style={s.moreFailText}>레시피를 다 불러오지 못했어요</Text>
            <Text style={s.moreFailAction}>다시 불러오기</Text>
          </Pressable>
          : (loadingMore || hasMore) && <ActivityIndicator style={s.more} color={Colors.primary} />}
      </View>
    </>;
  }

  return <View style={s.container}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 40 }]} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}>
      {body}
    </ScrollView>
    <RecipeSheet recipe={openRecipe} photoUrl={openRecipe?.photo_path ? photos.urls[openRecipe.photo_path] : undefined} photoFailed={photos.failed || photos.settled}
      showCost={canSeeCost} canEdit={canManageRecipes} canDelete={canManageRecipes} deleting={deleting}
      onClose={() => { if (!deleting) setOpenRecipeId(null); }} onDismiss={onDismissed} onEdit={editRecipe} onDelete={deleteRecipe} />
    <RecipeManageSheet visible={modal === 'manage' && canManageRecipes} canAdd={canManageRecipes} canImportPos={isAdmin} importingPos={importingPos}
      onClose={() => { if (!importingPos) setModal(null); }} onDismiss={onDismissed} onSelect={selectManage} />
    <RecipeCategorySheet visible={modal === 'categories' && canManageRecipes} categories={tabs} countOf={countOf}
      unclassifiedCount={unclassifiedCount} loadingUnclassified={loadingBulk}
      onClose={() => setModal(null)} onDismiss={onDismissed} onOpenUnclassified={() => { void openUnclassified(); }}
      onRename={renameCategory} onRemove={removeCategory} />
    <BulkCategoryModal visible={modal === 'bulk' && canManageRecipes} items={bulkItems}
      categories={tabs.filter(tab => tab !== UNCLASSIFIED)}
      onConfirm={async (ids, category) => {
        if (!writeAccess.current.allowed) return;
        await bulkUpdateCategory(ids, category);
        setModal(null);
        await refetch();
      }}
      onClose={() => setModal(null)} />
    <CatalogImportModal visible={modal === 'catalog' && isAdmin} items={catalogItems} onConfirm={confirmCatalog} onClose={() => setModal(null)} />
    {toast && <InlineToast message={toast} bottom={insets.bottom + 24} />}
  </View>;
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  content: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
  viewRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  meta: { flexShrink: 0, paddingLeft: 4, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray500 },
  metaStrong: { fontFamily: Fonts.geistSemiBold, color: Colors.gray800 },
  tabsScroll: { flex: 1 },
  tabs: { flexGrow: 1, justifyContent: 'flex-end', gap: 2 },
  tab: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.gray400 },
  tabTextActive: { fontFamily: Fonts.wantedBold, color: Colors.black },
  card: { backgroundColor: Colors.white, borderRadius: 24, padding: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 16, columnGap: 12 },
  tile: { width: '47%', flexGrow: 1, maxWidth: '50%', gap: 8, borderRadius: 16 },
  tilePressed: { opacity: 0.75 },
  tileName: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, lineHeight: 21, color: Colors.black, paddingHorizontal: 2 },
  more: { paddingTop: 16 },
  moreFail: { minHeight: 48, marginTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  moreFailText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  moreFailAction: { fontFamily: Fonts.wantedBold, fontSize: 14, color: Colors.action },
  empty: { alignItems: 'center', paddingVertical: 32, gap: 10 },
  emptyTitle: { fontFamily: Fonts.wantedBold, fontSize: 18, color: Colors.black },
  emptyText: { fontFamily: Fonts.wantedRegular, fontSize: 15, lineHeight: 22, color: Colors.gray600, textAlign: 'center' },
  primary: { alignSelf: 'stretch', minHeight: 52, marginTop: 8, borderRadius: 16, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center' },
  primaryPressed: { opacity: 0.85 },
  primaryText: { fontFamily: Fonts.wantedBold, fontSize: 16, color: Colors.white },
  secondary: { alignSelf: 'stretch', minHeight: 52, borderRadius: 16, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray800 },
});

/** 더보기 바로가기 화면(상단 바 '매장 › 레시피', 정규직 이상은 + 로 관리 시트). */
export default function RecipesScreenRoute() {
  const { canManageRecipes } = useStorePermissions();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  return <SectionShell title="레시피" action={canManageRecipes ? { label: '레시피 관리', onPress: () => setMenuOpen(true) } : undefined}>
    <RecipesScreen menuOpen={menuOpen} onMenuClose={closeMenu} />
  </SectionShell>;
}
