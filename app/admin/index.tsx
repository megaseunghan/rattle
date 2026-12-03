/**
 * S09 전체 매장(사장님 홈 탭 '전체 매장' 범위). 2026-12-02 확정 B안.
 * 기간 한 줄 → 좌우로 넘기는 카드(전체 → 매장별) → 매장 카드일 때 바로 가기 → 인건비 확인 안내 → 매장별 추이.
 * 의도: docs/intent/전체매장-대시보드.md
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useTabPager } from '../../lib/contexts/TabPagerContext';
import { useAllStoresDashboard } from '../../lib/hooks/useAllStoresDashboard';
import { FailCard, GrayNote, LinkRow, NoPermission, PeriodRow } from '../../lib/components/allStores/AllStoresParts';
import { StoreCarousel, type StoreCarouselHandle } from '../../lib/components/allStores/StoreCarousel';
import { StoreTrendCard } from '../../lib/components/allStores/StoreTrendCard';
import { buildDashboardView } from '../../lib/components/allStores/allStoresView';
import { josa, periodName, periodTitle, seriesFor, type SeriesItem, type TrendMetric } from '../../lib/components/allStores/allStoresModel';
import { getErrorMessage } from '../../lib/utils/error';

function josaSubject(name: string, count: number): string {
  const subject = count > 1 ? `${name} 외 ${count - 1}곳` : name;
  return `${subject}${josa(subject, '은', '는')}`;
}

export function AdminDashboardScreen({ embedded = false }: { embedded?: boolean }) {
  const { canViewOwnerDashboard, switchStore } = useAuth();
  const { selectStoreScope, selectedMonth, setSelectedMonth, setHomeMode } = useTabPager();
  const data = useAllStoresDashboard(selectedMonth, setSelectedMonth);
  const [position, setPosition] = useState({ key: '', index: 0 });
  const [metric, setMetric] = useState<TrendMetric>('profit');
  const [refreshing, setRefreshing] = useState(false);
  const carousel = useRef<StoreCarouselHandle>(null);
  const { ownedStores, period, currentMonth } = data;
  const storeKey = ownedStores.map(store => store.id).join(',');
  // 매장 목록이 바뀌면 카드 위치를 처음으로 본다(순번이 다른 매장을 가리키지 않게, 그리는 중에 바로).
  const pageIndex = position.key === storeKey ? position.index : 0;
  const setPageIndex = useCallback((index: number) => setPosition({ key: storeKey, index }), [storeKey]);

  const view = useMemo(() => buildDashboardView(data.grid, ownedStores, period, currentMonth),
    [data.grid, ownedStores, period.kind, period.kind === 'month' ? period.month : period.year, currentMonth]);
  const series = useMemo(() => seriesFor(period), [period.kind, period.kind === 'month' ? period.month : period.year]);
  const index = Math.min(pageIndex, view.pages.length - 1);
  const selectedStore = index > 0 ? ownedStores[index - 1] : undefined;
  const loading = data.loading && !data.grid;
  const title = periodName(period, currentMonth);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try { await data.refetch(); } finally { setRefreshing(false); }
  }, [data.refetch]);
  const onBar = useCallback((item: SeriesItem) => data.choose(item.period), [data.choose]);
  const goToStore = useCallback((id: string) => {
    const next = ownedStores.findIndex(store => store.id === id) + 1;
    if (next > 0) carousel.current?.goTo(next);
  }, [ownedStores]);

  // 권한 거절을 '기록 없음'으로 보이지 않게, 서버가 거절했거나 볼 매장이 없으면 권한 안내를 보인다.
  if (!canViewOwnerDashboard || data.denied || !data.enabled) {
    return <SafeAreaView style={[styles.container, embedded && styles.embedded]} edges={embedded ? ['left', 'right'] : undefined}>
      <NoPermission onHome={() => { if (embedded) setHomeMode('store'); else router.replace('/(tabs)'); }}
        onRetry={data.denied ? () => { void data.refetch(); } : undefined} />
    </SafeAreaView>;
  }

  const detailMonth = period.kind === 'month' ? period.month
    : period.year === Number(currentMonth.slice(0, 4)) ? currentMonth : `${period.year}-12`;
  async function openDetail(storeId: string) {
    try {
      await switchStore(storeId);
      router.push({ pathname: '/profit-loss', params: { yearMonth: detailMonth } });
    } catch (error) { Alert.alert('매장 전환', getErrorMessage(error, '매장을 바꾸지 못했어요. 다시 시도해 주세요.')); }
  }
  function openStore(storeId: string, target: 'home' | 'payroll') {
    void selectStoreScope(storeId, target).catch(() => Alert.alert('매장 전환', '매장을 바꾸지 못했어요. 다시 시도해 주세요.'));
  }
  const unknown = view.unknownLabor;

  return <SafeAreaView style={[styles.container, embedded && styles.embedded]} edges={embedded ? ['left', 'right'] : ['top', 'left', 'right']}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}>
      <PeriodRow title={periodTitle(period, currentMonth)} kind={period.kind} canPrev canNext={data.canGoNext} onStep={data.step} onKind={data.changeKind} />
      {data.error && !data.grid ? <FailCard onRetry={() => { void data.refetch(); }} /> : <>
        <StoreCarousel key={storeKey} ref={carousel} pages={view.pages} index={index} loading={loading} onIndex={setPageIndex} onBar={onBar} />
        {selectedStore && <View style={styles.links}>
          <LinkRow title={`${selectedStore.name} 손익 자세히 보기`} sub="매입·인건비·비용 세부와 손익계산서" onPress={() => void openDetail(selectedStore.id)} />
          <LinkRow title={`${selectedStore.name} 홈으로 가기`} sub="오늘 할 일·근무표·알림" onPress={() => openStore(selectedStore.id, 'home')} />
        </View>}
        {unknown.length > 0 && <GrayNote
          text={`${josaSubject(unknown[0].name, unknown.length)} ${title} 급여 명세를 확인할 직원이 있어 인건비와 이익을 아직 몰라요`}
          action={period.kind === 'month' ? '확인하기' : '월별로 보기'}
          onAction={() => { if (period.kind === 'month') openStore(unknown[0].id, 'payroll'); else data.changeKind('month', view.unknownMonth ?? undefined); }} />}
        {ownedStores.length > 0 && <StoreTrendCard rows={view.trendRows} series={series} metric={metric} selectedId={selectedStore?.id ?? null}
          loading={loading} onMetric={setMetric} onRow={goToStore} />}
        {data.error && data.grid && <GrayNote text="최신 손익을 불러오지 못했어요" action="다시 불러오기" onAction={() => { void data.refetch(); }} />}
      </>}
    </ScrollView>
  </SafeAreaView>;
}

export default AdminDashboardScreen;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  embedded: { backgroundColor: 'transparent' },
  scroll: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 90, gap: 12 },
  links: { gap: 8 },
});
