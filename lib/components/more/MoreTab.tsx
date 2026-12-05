/* design-system: DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」 — 하단 '더보기' 탭.
 * 프로필 카드(누르면 내 정보) → 바로가기 3×2 → 매장 관리·계정·도움 묶음 다 펼침 → 맨 아래 작은 회색 글자 약관·탈퇴.
 * 빠른 매장 바꾸기는 상단 바 매장 이름 ⌄(탭 셸이 연다), 매장 목록은 묶음 맨 위 '매장 변경'(2026-12-04). */
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { AppIcon } from '../../icons/AppIcon';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { useAuth } from '../../contexts/AuthContext';
import { useEmployees } from '../../hooks/useEmployees';
import { useStoreMembers } from '../../hooks/useStoreMembers';
import { useBoardSummary } from '../../hooks/useBoard';
import { useAvatarSources } from '../../hooks/useAvatars';
import { Avatar } from '../ui/Avatar';
import { useScopedWriteGuard } from '../../hooks/useScopedWriteGuard';
import { deleteAccount } from '../../services/account';
import { isAuthCancelled } from '../../services/socialAuth';
import { getErrorMessage } from '../../utils/error';
import { resolveSelfEmployee } from '../../utils/resolveSelfEmployee';
import { SECTIONS, openSection } from '../../navigation/sections';
import type { SectionName } from '../../contexts/TabPagerContext';
import { LogoutSheet } from './LogoutSheet';
import { ACCOUNT_PATH, ROLE_LABELS, accountMenuRows, shortcutRows, storeMenuRows, visibleShortcuts, type MenuRowSpec } from './moreMenu';

const SUPPORT_MAIL = 'mailto:rattle.support@gmail.com';
type IconName = keyof typeof AppIcon.glyphMap;
const SHORTCUT_ICONS: Record<SectionName, { icon: IconName; color: string }> = {
  sales: { icon: 'stats-chart-outline', color: Colors.action },
  purchases: { icon: 'cart-outline', color: Colors.action },
  expenses: { icon: 'receipt-outline', color: Colors.action },
  stock: { icon: 'cube-outline', color: Colors.positive },
  recipes: { icon: 'restaurant-outline', color: Colors.positive },
  payroll: { icon: 'people-outline', color: Colors.action },
};

function MenuRow({ row, badge, onPress, first }: { row: { label: string; icon: string }; badge?: string; onPress: () => void; first: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={badge ? `${row.label}, ${badge}` : row.label} onPress={onPress}
    style={({ pressed }) => [styles.row, !first && styles.rowBorder, pressed && styles.pressed]}>
    <AppIcon name={row.icon as IconName} size={20} color={row.icon === 'checkmark-done-outline' ? Colors.positive : Colors.gray600} />
    <Text style={styles.rowLabel} numberOfLines={1}>{row.label}</Text>
    {!!badge && <Text style={styles.badge}>{badge}</Text>}
    <AppIcon name="chevron-forward" size={16} color={Colors.gray400} />
  </Pressable>;
}

function MenuCard({ caption, children }: { caption: string; children: React.ReactNode }) {
  return <View style={styles.card}><Text style={styles.caption}>{caption}</Text>{children}</View>;
}

export function MoreTab({ active }: { active: boolean }) {
  const { user, store, storeRole, canManageStore, canReadFinancials, realRole, devPreviewMode, devPreviewEmployeeId, signOut } = useAuth();
  const { employees } = useEmployees();
  const { summary: boardSummary } = useBoardSummary(active);
  const { members, loading: membersLoading, error: membersError, refetch: refetchMembers } = useStoreMembers();
  const canWrite = useScopedWriteGuard([]);
  const [logoutOpen, setLogoutOpen] = useState(false);
  useEffect(() => { if (active && canManageStore) void refetchMembers(); }, [active, canManageStore, refetchMembers]);

  const isPreviewing = realRole === 'admin' && devPreviewMode !== 'self';
  const myEmployee = resolveSelfEmployee(employees, user?.id, devPreviewEmployeeId);
  const meta = (user?.user_metadata ?? {}) as { full_name?: string };
  const displayName = myEmployee?.name || meta.full_name || user?.email || '';
  // 역할 미리보기 중에는 보이는 사람(미리보기 직원)의 사진을, 아니면 내 사진을 보인다.
  const shownUserId = isPreviewing ? myEmployee?.user_id ?? null : user?.id ?? null;
  const avatarOf = useAvatarSources([shownUserId]);
  const roleLabel = storeRole ? ROLE_LABELS[storeRole] ?? '' : '';
  const access = { canManageStore, isOwner: storeRole === 'owner', storeRole, canReadFinancials };
  const provider = (user?.app_metadata?.provider as string | undefined) ?? 'email';
  const pending = canManageStore && !membersLoading && !membersError ? members.filter(member => member.status === 'pending').length : 0;

  function go(path: string) {
    if (['/settings/password', ACCOUNT_PATH].includes(path) && !canWrite()) return;
    router.push(path as never);
  }
  function openSupport() {
    Linking.openURL(SUPPORT_MAIL).catch(() => Alert.alert('고객센터', 'rattle.support@gmail.com 으로 메일을 보내 주세요.'));
  }
  async function signOutAndLeave() {
    await signOut();
    setLogoutOpen(false);
    router.replace('/(auth)/login');
  }
  function handleDeleteAccount() {
    if (!canWrite()) return;
    Alert.alert('회원 탈퇴', '계정을 삭제할까요? 매장의 급여·매입 기록은 보존돼요.', [
      { text: '취소', style: 'cancel' },
      { text: '탈퇴하기', style: 'destructive', onPress: async () => {
        try {
          if (!canWrite()) return;
          await deleteAccount();
          await signOut();
          router.replace('/(auth)/login');
        } catch (error) {
          if (isAuthCancelled(error)) return;
          Alert.alert('탈퇴 확인', getErrorMessage(error));
        }
      } },
    ]);
  }

  const storeRows = storeMenuRows(access);
  const unreadPosts = boardSummary?.unread_count ?? 0;
  const accountRows: MenuRowSpec[] = accountMenuRows({ canChangePassword: provider === 'email' && canWrite() });
  const profileLabel = `${displayName}, ${roleLabel}${store?.name ? `, ${store.name}` : ''}`;
  const profileBody = <>
    <Avatar name={displayName} source={avatarOf(shownUserId)} size={48} />
    <View style={styles.profileText}>
      <Text style={styles.profileName} numberOfLines={1}>{displayName}</Text>
      <Text style={styles.profileSub} numberOfLines={1}>{[roleLabel, store?.name].filter(Boolean).join(' · ')}</Text>
    </View>
  </>;
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} testID="more-tab">
    {/* 역할 미리보기 중에는 내 정보로 가지 않는다(예전 '내 계정' 줄을 숨기던 것과 같음). */}
    {isPreviewing
      ? <View style={styles.profile} accessible accessibilityLabel={profileLabel}>{profileBody}</View>
      : <Pressable accessibilityRole="button" accessibilityLabel={profileLabel} accessibilityHint="내 정보를 열어요" onPress={() => go(ACCOUNT_PATH)}
        style={({ pressed }) => [styles.profile, pressed && styles.profilePressed]} testID="more-profile">
        {profileBody}
        <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
      </Pressable>}

    {/* 게시판 입구(확정 시안 board-v2, 2026-12-05): 내 정보 아래 가로 타일. 안 읽은 새 글이 있으면 '새 글 n'.
        자주 묻는 질문 입구(확정 시안 faq-v1 A안, 2026-12-05): 게시판 바로 아래 같은 모양 한 줄, 숫자 없음. */}
    <View style={styles.wideGroup}>
    <Pressable accessibilityRole="button" accessibilityLabel={unreadPosts > 0 ? `게시판, 새 글 ${unreadPosts}개` : '게시판'} onPress={() => router.push('/board' as never)}
      style={({ pressed }) => [styles.wide, pressed && styles.pressed]} testID="more-board">
      <AppIcon name="chatbubbles-outline" size={24} color={Colors.action} />
      <Text style={styles.wideLabel}>게시판</Text>
      {unreadPosts > 0 && <View style={styles.wideBadge}><Text style={styles.wideBadgeText}>새 글 {unreadPosts > 99 ? '99+' : unreadPosts}</Text></View>}
      <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="자주 묻는 질문" onPress={() => router.push('/faq' as never)}
      style={({ pressed }) => [styles.wide, pressed && styles.pressed]} testID="more-faq">
      <AppIcon name="help-circle-outline" size={24} color={Colors.action} />
      <Text style={styles.wideLabel}>자주 묻는 질문</Text>
      <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
    </Pressable>
    </View>

    <View style={styles.grid}>
      {shortcutRows(visibleShortcuts(access)).map((row, index) => <View key={index} style={styles.gridRow}>
        {row.map(section => <Pressable key={section} accessibilityRole="button" accessibilityLabel={SECTIONS[section].label} onPress={() => openSection(section)}
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
          <AppIcon name={SHORTCUT_ICONS[section].icon} size={24} color={SHORTCUT_ICONS[section].color} />
          <Text style={styles.tileLabel}>{SECTIONS[section].label}</Text>
        </Pressable>)}
      </View>)}
    </View>

    <MenuCard caption={canManageStore ? '매장 관리' : '내 매장'}>
      {storeRows.map((row, index) => <MenuRow key={row.id} row={row} first={index === 0} onPress={() => go(row.path)}
        badge={row.id === 'members' && pending > 0 ? `${pending}명 기다려요` : undefined} />)}
    </MenuCard>
    <MenuCard caption="계정">
      {accountRows.map((row, index) => <MenuRow key={row.id} row={row} first={index === 0} onPress={() => go(row.path)} />)}
    </MenuCard>
    <MenuCard caption="도움">
      <MenuRow row={{ label: '고객센터', icon: 'mail-outline' }} first onPress={openSupport} />
      <MenuRow row={{ label: '로그아웃', icon: 'log-out-outline' }} first={false} onPress={() => setLogoutOpen(true)} />
    </MenuCard>

    <View style={styles.links}>
      <Pressable accessibilityRole="link" onPress={() => router.push('/legal/terms')} style={styles.link}><Text style={styles.linkText}>이용약관</Text></Pressable>
      <Text style={styles.dot} accessible={false}>·</Text>
      <Pressable accessibilityRole="link" onPress={() => router.push('/legal/privacy')} style={styles.link}><Text style={styles.linkText}>개인정보처리방침</Text></Pressable>
      {canWrite() && <>
        <Text style={styles.dot} accessible={false}>·</Text>
        <Pressable accessibilityRole="button" onPress={handleDeleteAccount} style={styles.link}><Text style={styles.linkText}>회원 탈퇴</Text></Pressable>
      </>}
    </View>
    <LogoutSheet visible={logoutOpen} onClose={() => setLogoutOpen(false)} onConfirm={signOutAndLeave} />
  </ScrollView>;
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 32, gap: 16 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: Colors.white, borderRadius: 20, padding: 16 },
  profilePressed: { backgroundColor: Colors.gray100 },
  profileText: { flex: 1, minWidth: 0, gap: 4 },
  profileName: { fontSize: 17, fontFamily: Fonts.wantedBold, color: Colors.black },
  profileSub: { fontSize: 13, fontFamily: Fonts.wantedMedium, color: Colors.gray500 },
  grid: { gap: 8 },
  gridRow: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, minHeight: 88, backgroundColor: Colors.white, borderRadius: 16, padding: 14, justifyContent: 'space-between', gap: 10 },
  tileLabel: { fontSize: 15, fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  wideGroup: { gap: 8 },
  wide: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, backgroundColor: Colors.white, borderRadius: 16, paddingHorizontal: 14 },
  wideLabel: { flex: 1, fontSize: 15, fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  wideBadge: { borderRadius: 10, paddingVertical: 3, paddingHorizontal: 8, backgroundColor: Colors.tinted },
  wideBadgeText: { fontSize: 12, fontFamily: Fonts.wantedSemiBold, color: Colors.action },
  card: { backgroundColor: Colors.white, borderRadius: 20, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  caption: { fontSize: 12, fontFamily: Fonts.wantedMedium, color: Colors.gray500, marginBottom: 2 },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  rowLabel: { flex: 1, fontSize: 15, fontFamily: Fonts.wantedMedium, color: Colors.black },
  badge: { fontSize: 12, fontFamily: Fonts.wantedSemiBold, color: Colors.action, backgroundColor: Colors.tinted, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  pressed: { opacity: 0.7 },
  links: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', paddingTop: 4 },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  linkText: { fontSize: 12, fontFamily: Fonts.wantedMedium, color: Colors.gray500 },
  dot: { fontSize: 12, color: Colors.gray400 },
});
