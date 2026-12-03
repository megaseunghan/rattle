/* design-system: DESIGN.md · S27 상세 손익(2026-12-02 확정 B안 v4). 상단 바 '매장 이름 › 상세 손익', 바탕 회색·흰 카드. */
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../../constants/colors';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useNotifications } from '../../lib/hooks/useNotifications';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { StoreAppBar } from '../../lib/components/StoreAppBar';
import { ProfitLossScreen } from '../../lib/components/profitLoss/ProfitLossScreen';

export default function ProfitLossRoute() {
  const insets = useSafeAreaInsets();
  const { store, canManageStore } = useAuth();
  const { unreadCount } = useNotifications();
  return <View style={[styles.shell, { paddingTop: insets.top }]}>
    <StoreAppBar name={store?.name ?? '매장'} title="상세 손익" unreadCount={unreadCount}
      onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)'); }}
      onNotifications={() => router.push('/notifications')} />
    {canManageStore ? <ProfitLossScreen /> : <ErrorMessage message="관리자만 확인할 수 있어요." />}
  </View>;
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: Colors.homeCanvas },
});
