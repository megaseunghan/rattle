import { StoreAppBar } from '../../lib/components/StoreAppBar';
import Constants from 'expo-constants';
import { isQaLoginEnabled } from '../../lib/services/qaLogin';
import { useNotifications } from '../../lib/hooks/useNotifications';
/* Hallmark · genre: modern-minimal · macrostructure: Workbench · design-system: DESIGN.md · designed-as-app */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, AppState } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { AppIcon } from '../../lib/icons/AppIcon';
import PagerView from 'react-native-pager-view';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassBackdrop } from '../../lib/components/GlassBackdrop';
import { Colors } from '../../constants/colors';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { TabPagerContext, TabName, HomeMode, ScopeTarget, useTabPager } from '../../lib/contexts/TabPagerContext';
import { StoreScopePicker } from '../../lib/components/StoreScopeHeader';
import { useScopedWriteGuard } from '../../lib/hooks/useScopedWriteGuard';
import { isSectionName, isTabName, openSection } from '../../lib/navigation/sections';
import { MoreTab } from '../../lib/components/more/MoreTab';
import { MyWorkPanel } from '../../lib/components/work/MyWorkPanel';
import { HomeScreen } from './index';
import { AdminDashboardScreen } from '../admin/index';

/** 하단 탭 3개 '홈 | 내 근무 | 더보기'(DESIGN.md 2026-11-30). 매출·매입·재고 등은 더보기 바로가기 화면(lib/navigation/sections.ts). */
const TABS: TabName[] = ['home', 'work', 'more'];
const TAB_CONFIG: Record<TabName, { label: string; title?: string; icon: keyof typeof AppIcon.glyphMap; iconActive: keyof typeof AppIcon.glyphMap }> = {
  home: { label: '홈', icon: 'home-outline', iconActive: 'home' },
  work: { label: '내 근무', title: '내 근무', icon: 'time-outline', iconActive: 'time-outline' },
  more: { label: '더보기', icon: 'grid-outline', iconActive: 'grid' },
};

function TabIcon({ tab, focused, badge }: { tab: TabName; focused: boolean; badge?: number }) {
  const cfg = TAB_CONFIG[tab];
  const showBadge = !!badge && badge > 0;
  return (
    <View style={styles.iconWrap}>
      {focused && <View style={styles.indicator} />}
      <AppIcon name={focused ? cfg.iconActive : cfg.icon} size={22} color={focused ? Colors.primary : Colors.gray400} />
      <View style={styles.labelRow}>
        <Text style={[styles.label, focused && styles.labelActive]} numberOfLines={1} adjustsFontSizeToFit>{cfg.label}</Text>
        {showBadge && (
          <View style={styles.badge}>
            <Text style={styles.badgeText} numberOfLines={1}>{badge > 99 ? '99+' : badge}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const { store, stores, switchStore, currentRole, canViewOwnerDashboard, devPreviewMode } = useAuth();
  const { refetch } = useEmployees();
  const { unreadCount } = useNotifications();
  const canWrite = useScopedWriteGuard([]);

  useEffect(() => { refetch(); }, [refetch]);

  // 사장님 본인(미리보기 아님)일 때만 홈 탭이 통합 대시보드/매장 홈을 오갈 수 있음
  const insets = useSafeAreaInsets();
  const [tabBarHeight, setTabBarHeight] = useState(66 + Math.max(insets.bottom, 8));
  const isOwnerAdminSelf = canViewOwnerDashboard && devPreviewMode === 'self';
  const [homeMode, setHomeModeState] = useState<HomeMode>(() => isQaLoginEnabled() && Constants.platform?.ios?.buildNumber === '900001' ? 'dashboard' : 'store');
  const effectiveHomeMode: HomeMode = isOwnerAdminSelf ? homeMode : 'store';
  const setHomeMode = useCallback((mode: HomeMode) => { requestedPage.current = null; setHomeModeState(mode); if (mode === 'dashboard') { setActiveIndex(0); pagerRef.current?.setPageWithoutAnimation(0); } }, []);

  // 세 탭은 모든 역할에 같다. 역할별 차이는 각 탭 안(더보기 바로가기·내 근무 메뉴)에서 난다.
  const tabs = TABS;

  const tabRouter = useRouter();
  const pagerRef = useRef<PagerView>(null);
  const requestedPage = useRef<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [visited, setVisited] = useState<Set<number>>(new Set([0]));
  const [pickerVisible, setPickerVisible] = useState(false);
  const [pendingTab, setPendingTab] = useState<ScopeTarget | undefined>();
  const [containerHeight, setContainerHeight] = useState<number>();
  const [switching, setSwitching] = useState(false);
  const [innerGestureActive, setInnerGestureActive] = useState(false);
  const gestureOwners = useRef(new Set<string>());
  const pagerCanScroll = effectiveHomeMode !== 'dashboard' && !switching;
  const pagerCanScrollRef = useRef(pagerCanScroll); pagerCanScrollRef.current = pagerCanScroll;
  const setPagerGestureActive = useCallback((owner: string, active: boolean, allTouchesEnded = false) => {
    if (allTouchesEnded) gestureOwners.current.clear();
    else if (active) gestureOwners.current.add(owner);
    else gestureOwners.current.delete(owner);
    const locked = gestureOwners.current.size > 0;
    // Stop native page capture immediately, without waiting for a React render.
    pagerRef.current?.setScrollEnabled(!locked && pagerCanScrollRef.current);
    setInnerGestureActive(locked);
  }, []);
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => { if (state !== 'active') setPagerGestureActive('', false, true); });
    return () => listener.remove();
  }, [setPagerGestureActive]);
  useEffect(() => { setPagerGestureActive('', false, true); }, [store?.id, currentRole, setPagerGestureActive]);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [returnScope, setReturnScope] = useState<'all' | 'store'>('store');
  const [viewState, setViewStateData] = useState<Record<string, string>>({});
  const setViewState = useCallback((key: string, value: string) => {
    setViewStateData(previous => previous[key] === value ? previous : { ...previous, [key]: value });
  }, []);
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  });
  const showTab = useCallback((index: number) => {
    setVisited(prev => prev.has(index) ? prev : new Set(prev).add(index)); setActiveIndex(index); pagerRef.current?.setPageWithoutAnimation(index);
  }, []);
  const openStorePicker = useCallback((targetTab?: ScopeTarget) => {
    setPendingTab(targetTab); setSwitchError(null); setPickerVisible(true);
  }, []);
  const selectStoreScope = useCallback(async (storeId: string, targetTab?: ScopeTarget) => {
    if (switching) return;
    setSwitching(true); setSwitchError(null);
    try {
      await switchStore(storeId);
      setReturnScope(effectiveHomeMode === 'dashboard' && targetTab === 'payroll' ? 'all' : 'store');
      setHomeMode('store');
      setPickerVisible(false);
      const destination = targetTab ?? pendingTab;
      if (isTabName(destination)) showTab(tabs.indexOf(destination));
      else if (isSectionName(destination)) openSection(destination);
      setPendingTab(undefined);
    } catch (error) {
      setSwitchError('매장을 바꾸지 못했어요. 다시 선택해 주세요.');
      throw error;
    } finally { setSwitching(false); }
  }, [switching, switchStore, effectiveHomeMode, setHomeMode, pendingTab, tabs, showTab]);
  const routeParams = useLocalSearchParams<{ targetTab?: string; homeScope?: string; month?: string }>();
  useEffect(() => {
    if (!routeParams.targetTab) return;
    if (routeParams.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(routeParams.month)) setSelectedMonth(routeParams.month);
    const restoringAll = routeParams.homeScope === 'all' && isOwnerAdminSelf;
    if (restoringAll) setHomeMode('dashboard');
    else if (routeParams.homeScope === 'store') setHomeMode('store');
    // 예전 탭 이름(stock·purchases·payroll·sales)은 이제 바로가기 화면이라 그 화면을 연다.
    const target = routeParams.targetTab;
    const needsStore = (isSectionName(target) || (isTabName(target) && target !== 'home')) && effectiveHomeMode === 'dashboard' && routeParams.homeScope !== 'store';
    if (needsStore) openStorePicker(target as ScopeTarget);
    else if (isTabName(target)) showTab(tabs.indexOf(target));
    else if (isSectionName(target)) openSection(target, routeParams.month);
    tabRouter.setParams({ targetTab: undefined, homeScope: undefined, month: undefined });
  }, [routeParams.targetTab, tabs, tabRouter]);

  const goToTab = useCallback((tab: TabName) => {
    if (tab !== 'home' && effectiveHomeMode === 'dashboard') { openStorePicker(tab); return; }
    setReturnScope('store');
    const idx = tabs.indexOf(tab);
    if (idx === -1) return;
    if (idx === activeIndex) return;
    requestedPage.current = idx;
    setActiveIndex(idx);
    setVisited(previous => previous.has(idx) ? previous : new Set(previous).add(idx));
    pagerRef.current?.setPageWithoutAnimation(idx);
  }, [effectiveHomeMode, openStorePicker, tabs, activeIndex]);

  function handlePageSelected(idx: number) {
    if (requestedPage.current !== null) {
      if (idx !== requestedPage.current) return;
      requestedPage.current = null;
    }
    if (idx > 0 && effectiveHomeMode === 'dashboard') { pagerRef.current?.setPageWithoutAnimation(0); openStorePicker(tabs[idx]); return; }
    setActiveIndex(idx);
    setVisited(prev => prev.has(idx) ? prev : new Set(prev).add(idx));
  }

  const activeTab = tabs[activeIndex] ?? 'home';
  const pagerValue = useMemo(() => ({ activeTab, goToTab, homeMode: effectiveHomeMode, setHomeMode, openStorePicker, selectStoreScope, selectedMonth, setSelectedMonth, returnScope, viewState, setViewState, innerGestureActive, setPagerGestureActive, setAlertGestureActive: setPagerGestureActive }), [activeTab, goToTab, effectiveHomeMode, setHomeMode, openStorePicker, selectStoreScope, selectedMonth, returnScope, viewState, setViewState, innerGestureActive, setPagerGestureActive]);

  return (
    <TabPagerContext.Provider value={pagerValue}>
      <View style={styles.shell} testID="tab-shell" onLayout={event => setContainerHeight(event.nativeEvent.layout.height)}
        onTouchEnd={event => { if (event.nativeEvent.touches.length === 0) setPagerGestureActive('', false, true); }}
        onTouchCancel={event => { if (event.nativeEvent.touches.length === 0) setPagerGestureActive('', false, true); }}>
        <GlassBackdrop />
        <View style={{ paddingTop: insets.top }}>
          <StoreAppBar name={effectiveHomeMode === 'dashboard' ? '전체 매장' : store?.name ?? '매장 선택'} unreadCount={unreadCount}
            title={TAB_CONFIG[activeTab].title}
            onStorePress={activeTab === 'more' ? () => openStorePicker() : undefined}
            onNotifications={() => tabRouter.push('/notifications')} />
        </View>
        <PagerView
          ref={pagerRef}
          style={styles.flex}
          initialPage={0}
          scrollEnabled={pagerCanScroll && !innerGestureActive}
          onPageSelected={e => handlePageSelected(e.nativeEvent.position)}
        >
          {tabs.map((tab, idx) => (
            <View key={tab} style={styles.flex}>
              {visited.has(idx) ? <TabPage key={store?.id} tab={tab} active={activeIndex === idx} /> : null}
            </View>
          ))}
        </PagerView>

        <View onLayout={event => setTabBarHeight(event.nativeEvent.layout.height)}>
        {/* 하단 탭: S04 확정 시안처럼 화면 끝까지 닿는 흰 줄 + 위 얇은 선(떠 있는 글래스 없음). */}
        <View style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
          {tabs.map((tab) => (
            <Pressable key={tab} style={styles.tabBarItem} accessibilityRole="tab" accessibilityLabel={TAB_CONFIG[tab].label} accessibilityState={{ selected: activeTab === tab }} onPress={() => goToTab(tab)}>
              <TabIcon tab={tab} focused={activeTab === tab} />
            </Pressable>
          ))}
        </View>
        </View>

        <StoreScopePicker key={pickerVisible ? 'open' : 'closed'} visible={pickerVisible} stores={stores} selectedId={store?.id} allSelected={effectiveHomeMode === 'dashboard'} allowAll={isOwnerAdminSelf} required={!!pendingTab} busy={switching} error={switchError}
          onSelect={id => { void selectStoreScope(id).catch(() => {}); }}
          onAll={() => { setHomeMode('dashboard'); setPickerVisible(false); goToTab('home'); }}
          onAddStore={canWrite() ? () => { setPickerVisible(false); tabRouter.push('/(auth)/select-store'); } : undefined}
          onClose={() => { if (!switching) { setPickerVisible(false); setPendingTab(undefined); } }} />
      </View>
    </TabPagerContext.Provider>
  );
}

function TabPage({ tab, active }: { tab: TabName; active: boolean }) {
  const { homeMode } = useTabPager();
  switch (tab) {
    case 'home': return homeMode === 'dashboard' ? <AdminDashboardScreen embedded /> : <HomeScreen active={active} />;
    case 'work': return <MyWorkPanel active={active} />;
    case 'more': return <MoreTab active={active} />;
  }
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  tabBar: { flexDirection: 'row', paddingTop: 6, minHeight: 66, backgroundColor: Colors.white, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.gray200 },
  tabBarItem: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  iconWrap: { alignItems: 'center' },
  indicator: {
    position: 'absolute',
    top: -10,
    width: 20,
    height: 3,
    borderRadius: 2,
    backgroundColor: Colors.primary,
  },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  // 꺼진 탭 이름도 읽어야 하는 글자라 gray500(흰 바탕 대비 4.8:1). 꺼진 아이콘은 이름이 함께 있어 gray400 유지(UX 검토 11번).
  label: { fontSize: 13, fontWeight: '500', color: Colors.gray500 },
  labelActive: { color: Colors.action, fontWeight: '700' },
  badge: {
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    backgroundColor: Colors.danger,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badgeText: { fontSize: 9, fontWeight: '700', color: Colors.white },
});
