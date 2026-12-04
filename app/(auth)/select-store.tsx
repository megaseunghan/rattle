/* design-system: 확정 시안 2026-12-04 「더보기 정리 + 매장 목록 화면」(노션 '홈·마이페이지·더보기').
 * 매장이 있으면 '매장 목록'(더보기 '매장 변경'·상단 바 매장 시트에서 오면 ‹ 뒤로), 매장이 하나도 없으면 뒤로 없이
 * '환영해요'(처음) 또는 '들어갈 수 있는 매장이 없어요'(삭제한 매장이 남아 있을 때). 로그아웃·회원 탈퇴는 맨 아래 작은 회색 글자. */
import { useScopedWriteGuard } from '../../lib/hooks/useScopedWriteGuard';
import { useState, useCallback } from 'react';
import { View, Text, StyleSheet, Alert, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StoreSetupWizard } from '../../lib/components/StoreSetupWizard';
import { useAuth } from '../../lib/contexts/AuthContext';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { getErrorMessage } from '../../lib/utils/error';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { AppBar } from '../../lib/components/ui';
import { listMyDeletedStores, restoreDeletedStore, type DeletedStore } from '../../lib/services/stores';
import { formatRestoreDeadline } from '../../lib/utils/storeDeletion';
import { deleteAccount } from '../../lib/services/account';
import { isAuthCancelled } from '../../lib/services/socialAuth';
import { DeletedStoreRows, FooterLinks, SectionCaption, StoreActionRows, StoreRows, orderStoresForList } from '../../lib/components/store-list/StoreListParts';

export default function SelectStoreScreen() {
  const [showForm, setShowForm] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deletedStores, setDeletedStores] = useState<DeletedStore[]>([]);
  const [deletedError, setDeletedError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const { user, store, stores, storesLoaded, storeRole, storeRoles = {}, switchStore, refreshStore, signOut } = useAuth();
  const router = useRouter();
  // 매장을 지운 뒤처럼 다른 화면이 강제로 보낸 경우(forced=1)엔 뒤로가기를 두지 않는다.
  const { forced } = useLocalSearchParams<{ forced?: string }>();
  const canWrite = useScopedWriteGuard([]);

  /** 홈으로. 아래에 탭 셸이 있으면 그 셸로 돌아가 쌓이지 않게 하고(더보기 '매장 변경' 등), 없으면 바꿔 넣는다. */
  function goHome() {
    if (router.canGoBack?.()) router.dismissTo({ pathname: '/(tabs)', params: { targetTab: 'home', homeScope: 'store' } } as never);
    else router.replace('/(tabs)');
  }

  function handleLogout() {
    Alert.alert('로그아웃', '로그아웃 하시겠습니까?', [
      { text: '취소', style: 'cancel' },
      { text: '로그아웃', style: 'destructive', onPress: () => signOut() },
    ]);
  }

  function handleDeleteAccount() {
    if (!canWrite()) return;
    Alert.alert('회원 탈퇴', '계정을 삭제할까요? 매장의 급여·매입 기록은 보존돼요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '탈퇴하기',
        style: 'destructive',
        onPress: async () => {
          try {
            if (!canWrite()) return;
            await deleteAccount();
            await signOut();
          } catch (error) {
            if (isAuthCancelled(error)) return;
            Alert.alert('탈퇴 확인', getErrorMessage(error));
          }
        },
      },
    ]);
  }

  const reload = useCallback(async () => {
    setIsRefreshing(true);
    setLoadError(null);
    setDeletedError(null);
    const [storesResult, deletedResult] = await Promise.allSettled([refreshStore(), listMyDeletedStores()]);
    if (storesResult.status === 'rejected') setLoadError(getErrorMessage(storesResult.reason, '매장 목록을 불러오지 못했어요.'));
    if (deletedResult.status === 'fulfilled') setDeletedStores(deletedResult.value);
    else { setDeletedStores([]); setDeletedError('삭제한 매장 목록을 불러오지 못했어요.'); }
    setIsRefreshing(false);
  }, [refreshStore]);
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  async function handleSelectStore(storeId: string) {
    // 지금 매장을 다시 누르면 전환(캐시 비우기·미리보기 해제) 없이 홈으로만 간다.
    if (storeId === store?.id) { goHome(); return; }
    try {
      await switchStore(storeId);
      goHome();
    } catch (e) {
      Alert.alert('매장 전환', getErrorMessage(e, '매장을 바꾸지 못했어요. 다시 시도해주세요.'));
    }
  }

  function handleRestore(target: DeletedStore) {
    if (!canWrite() || restoringId) return;
    Alert.alert('매장 복구', `‘${target.name}’ 매장을 복구할까요? 구성원들도 다시 매장을 볼 수 있게 돼요.`, [
      { text: '취소', style: 'cancel' },
      { text: '복구', onPress: () => { void restore(target); } },
    ]);
  }

  async function restore(target: DeletedStore) {
    setRestoringId(target.id);
    try {
      if (!canWrite()) return;
      await restoreDeletedStore(target.id);
      await reload();
      Alert.alert('복구 완료', `‘${target.name}’ 매장을 복구했어요.`);
    } catch (e) {
      Alert.alert('복구 실패', getErrorMessage(e, '매장을 복구하지 못했어요. 다시 시도해주세요.'));
    } finally {
      setRestoringId(null);
    }
  }

  const hasStores = stores.length > 0;
  // 지금 매장이 있고 돌아갈 화면이 있을 때만 뒤로(더보기 '매장 변경'·상단 바 매장 시트). 매장이 없어 강제로 온 경우엔 뒤로 없음.
  const showBack = hasStores && !!store && forced !== '1' && !!router.canGoBack?.();
  const openSetup = () => { if (canWrite()) setShowForm(true); };
  const openJoin = () => { if (canWrite()) router.push('/(auth)/join-store'); };
  const listItems = orderStoresForList(stores, store?.id).map(item => ({
    id: item.id,
    name: item.name,
    // 지금 매장은 화면 전체와 같은 역할(역할 미리보기 반영), 다른 매장은 서버가 알려 준 내 역할.
    role: item.id === store?.id ? storeRole : storeRoles[item.id] ?? null,
    current: item.id === store?.id,
  }));

  if (showForm && user && canWrite()) return <SafeAreaView style={[styles.container, { backgroundColor: Colors.white }]}>
    <StoreSetupWizard knownRequestIds={stores.flatMap(s => s.setup_request_id ? [s.setup_request_id] : [])} userId={user.id} onCancel={() => setShowForm(false)} onCreated={async (id, choice) => {
      await refreshStore(id);
      if (choice === 'now') router.replace('/settings/pos-sync?setup=1');
      else goHome();
    }} />
  </SafeAreaView>;

  // 매장이 없어져 온 경우: 다른 화면이 강제로 보냈거나(매장 삭제) 되살릴 수 있는 삭제한 매장이 남아 있을 때. 멤버에서 빠진 경우는 구분할 근거가 없어 '환영해요'.
  const lostStores = !hasStores && (forced === '1' || deletedStores.length > 0);
  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {hasStores && <AppBar title="매장 목록" onBack={showBack ? () => router.back() : undefined} />}

      {isRefreshing ? (
        <SkeletonGroup label="매장 목록 불러오는 중" style={styles.scroll}>
          <View style={styles.skeletonCard}>
            {[0, 1, 2].map(i => <View key={i} style={styles.skeletonRow}><Skeleton width={i % 2 ? '42%' : '56%'} height={16} /></View>)}
          </View>
        </SkeletonGroup>
      ) : (
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {!hasStores && <View style={styles.lead}>
          <Text style={styles.leadTitle} accessibilityRole="header">{lostStores ? '들어갈 수 있는 매장이 없어요' : '환영해요'}</Text>
          <Text style={styles.leadSub}>{lostStores ? '새로 만들거나 참여코드로 들어가요.' : '어떻게 시작할지 골라 주세요.'}</Text>
        </View>}
        {loadError && <ErrorMessage message={loadError} onRetry={() => { void reload(); }} />}

        {hasStores && <StoreRows items={listItems} onSelect={id => { void handleSelectStore(id); }} />}

        {hasStores && <SectionCaption>매장 추가</SectionCaption>}
        {(hasStores || storesLoaded) && <StoreActionRows large={!hasStores} rows={hasStores ? [
          { key: 'new', title: '새 매장 추가', description: '새로운 매장을 등록해요', icon: 'add', primary: true, onPress: openSetup },
          { key: 'join', title: '기존 매장 참여', description: '참여코드로 참여를 신청해요', icon: 'people-outline', onPress: openJoin },
        ] : [
          { key: 'new', title: '매장 등록', description: '사장님이라면 직접 매장을 만들어 시작해요', icon: 'storefront-outline', primary: true, onPress: openSetup },
          { key: 'join', title: '기존 매장 참여', description: '관리자에게 받은 참여코드로 신청해요', icon: 'people-outline', onPress: openJoin },
        ]} />}

        {(deletedStores.length > 0 || deletedError) && <>
          <SectionCaption>삭제한 매장</SectionCaption>
          {deletedError && <Text style={styles.help}>{deletedError}</Text>}
          {deletedStores.length > 0 && <DeletedStoreRows stores={deletedStores} deadline={formatRestoreDeadline} restoringId={restoringId} canRestore={canWrite()}
            onRestore={id => { const target = deletedStores.find(item => item.id === id); if (target) handleRestore(target); }} />}
        </>}

        <FooterLinks links={[{ label: '로그아웃', onPress: handleLogout }, { label: '회원 탈퇴', onPress: handleDeleteAccount }]} />
      </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 12, paddingBottom: 32, gap: 16 },
  lead: { paddingTop: 16, paddingHorizontal: 4, gap: 6 },
  leadTitle: { fontSize: 22, lineHeight: 30, fontFamily: Fonts.wantedBold, color: Colors.black },
  leadSub: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.wantedRegular, color: Colors.gray500 },
  help: { fontSize: 13, lineHeight: 18, fontFamily: Fonts.wantedRegular, color: Colors.gray500, paddingHorizontal: 4 },
  skeletonCard: { backgroundColor: Colors.white, borderRadius: 20, paddingHorizontal: 16 },
  skeletonRow: { minHeight: 68, justifyContent: 'center' },
});
