/** S08 잘못된 경로 (확정 2026-12-03): 회색 바탕, 아이콘·제목·설명, 뒤로 갈 곳이 있으면 ‹ 뒤로, 하단 '홈으로 가기'. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../constants/colors';
import { Fonts } from '../constants/fonts';
import { Spacing } from '../constants/designTokens';
import { AppBar } from '../lib/components/ui';
import { AppIcon } from '../lib/icons/AppIcon';
import { useAuth } from '../lib/contexts/AuthContext';

export default function NotFoundScreen() {
  const { user, store, loading } = useAuth();
  const canBack = router.canGoBack();
  const goHome = () => { if (!loading) router.replace(!user ? '/(auth)/login' : !store ? '/(auth)/select-store' : '/(tabs)'); };
  return <SafeAreaView style={styles.page}>
    <AppBar title="" onBack={canBack ? () => router.back() : undefined} />
    <View style={styles.content}>
      <View style={styles.icon}><AppIcon name="map-outline" size={30} color={Colors.gray500} accessible={false} /></View>
      <Text accessibilityRole="header" style={styles.title}>화면을 찾을 수 없어요</Text>
      <Text style={styles.body}>주소가 바뀌었거나 없어진 화면이에요.</Text>
    </View>
    <View style={styles.bottom}>
      <Pressable accessibilityRole="button" disabled={loading} accessibilityState={{ disabled: loading }} onPress={goHome}
        style={({ pressed }) => [styles.button, loading && styles.disabled, pressed && styles.pressed]}>
        <Text style={styles.buttonText}>홈으로 가기</Text>
      </Pressable>
    </View>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: Colors.homeCanvas },
  content: { flex: 1, alignItems: 'center', paddingTop: 96, paddingHorizontal: 28, gap: 12 },
  icon: { width: 64, height: 64, borderRadius: 20, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: Fonts.wantedBold, fontSize: 20, color: Colors.black, marginTop: 8, textAlign: 'center' },
  body: { fontFamily: Fonts.wantedRegular, fontSize: 15, lineHeight: 23, color: Colors.gray600, textAlign: 'center' },
  bottom: { paddingHorizontal: Spacing.screenX, paddingTop: 12, paddingBottom: 16 },
  button: { minHeight: 52, borderRadius: 14, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.8 },
});
