/* design-system: DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 — 더보기 바로가기로 들어간 화면.
 * 상단 바는 ‹ 뒤로 + '매장 이름 › 화면 이름', 하단 탭은 없다. 화면 내용은 예전 탭 화면을 그대로 쓴다. */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../../../constants/colors';
import { useAuth } from '../../contexts/AuthContext';
import { useNotifications } from '../../hooks/useNotifications';
import { TabPagerContext, type ScopeTarget } from '../../contexts/TabPagerContext';
import { GlassBackdrop } from '../GlassBackdrop';
import { StoreAppBar } from '../StoreAppBar';
import { isSectionName, isTabName, openSection } from '../../navigation/sections';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function currentMonth(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** 탭 밖에서 하단 탭으로 돌아간다. */
function goToTabs(target: ScopeTarget): void {
  if (isSectionName(target)) { openSection(target); return; }
  if (isTabName(target)) router.dismissTo({ pathname: '/(tabs)', params: { targetTab: target, homeScope: 'store' } } as never);
}

/** 예전 탭 화면이 쓰던 달·보기 상태를 이 화면 안에서만 들고 있는다(다른 바로가기와 섞이지 않음). */
function useSectionScope() {
  const params = useLocalSearchParams<{ month?: string }>();
  const [selectedMonth, setSelectedMonth] = useState(() => (params.month && MONTH.test(params.month) ? params.month : currentMonth()));
  const [viewState, setViewStateData] = useState<Record<string, string>>({});
  const setViewState = useCallback((key: string, value: string) => {
    setViewStateData(previous => previous[key] === value ? previous : { ...previous, [key]: value });
  }, []);
  const noop = useCallback(() => {}, []);
  const selectStoreScope = useCallback(async () => {}, []);
  return useMemo(() => ({
    activeTab: 'home' as const, goToTab: goToTabs, homeMode: 'store' as const, setHomeMode: noop,
    openStorePicker: noop, selectStoreScope, selectedMonth, setSelectedMonth, viewState, setViewState,
  }), [noop, selectStoreScope, selectedMonth, viewState, setViewState]);
}

export function SectionShell({ title, action, children }: { title: string; action?: { label: string; onPress: () => void }; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { store } = useAuth();
  const { unreadCount } = useNotifications();
  const scope = useSectionScope();
  return <TabPagerContext.Provider value={scope}>
    <View style={[styles.shell, { paddingBottom: insets.bottom }]} testID="section-shell">
      <GlassBackdrop />
      <View style={{ paddingTop: insets.top }}>
        <StoreAppBar name={store?.name ?? '매장'} title={title} unreadCount={unreadCount} action={action}
          onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)'); }}
          onNotifications={() => router.push('/notifications')} />
      </View>
      <View style={styles.flex}>{children}</View>
    </View>
  </TabPagerContext.Provider>;
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
});
