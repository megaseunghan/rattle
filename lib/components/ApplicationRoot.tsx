import { SplashScreen, Stack, useRouter, useSegments, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { AuthProvider, useAuth } from '../contexts/AuthContext';
import { DevRoleSwitcher } from './DevRoleSwitcher';
import { completeAuthCallback } from '../services/authCallback';
import { SplashAnimation } from './SplashAnimation';
import { usePosForegroundSync } from '../hooks/usePosForegroundSync';
import { Colors } from '../../constants/colors';
import { isBlockedFinancialRoute } from '../utils/financialSharing';
import { RattleQueryProvider } from '../query';
import { useAppVersionGate } from '../hooks/useAppVersionGate';
import { UpdateRequiredScreen } from './UpdateRequiredScreen';
import { usePushSetup } from '../push/usePushSetup';
import { isFaqEditorRoute } from '../faq/navigation';

WebBrowser.maybeCompleteAuthSession();

function RootNavigator() {
  const { user, store, loading, canReadFinancials, canManageStore, storeRole, currentRole, permissionsPending } = useAuth();
  const router = useRouter();
  const segments = useSegments();
  const pathname = usePathname();
  const financialRouteBlocked = isBlockedFinancialRoute(pathname, { canReadFinancials, canManageStore, storeRole });
  usePosForegroundSync(!loading && !!user && !!store);
  usePushSetup();
  const [showIntro, setShowIntro] = useState(true);
  const [introReady, setIntroReady] = useState(false);
  const finishIntro = useCallback(() => setShowIntro(false), []);
  const versionGate = useAppVersionGate();

  useEffect(() => {
    let mounted = true;
    const start = () => { if (mounted) setIntroReady(true); };
    SplashScreen.hideAsync().then(start).catch(start);
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (loading) return;
    const inAuth = segments[0] === '(auth)';
    const onLoginFlow = segments.includes('login');

    if (!user) {
      // 로그인 화면이 아니면 로그인으로 (select-store에서 로그아웃 시 빈 화면 방지)
      if (!onLoginFlow) router.replace('/(auth)/login');
    } else if (!store) {
      if (!segments.includes('select-store') && !segments.includes('join-store')) router.replace('/(auth)/select-store');
    } else {
      if (inAuth && !segments.includes('select-store') && !segments.includes('join-store')) router.replace('/(tabs)');
    }
  }, [loading, user, store]);

  useEffect(() => {
    if (!loading && !permissionsPending && user && store && (financialRouteBlocked ||
      (currentRole !== 'admin' && (pathname.startsWith('/admin') || pathname.startsWith('/profit-loss') || pathname.startsWith('/settings/pos-sync') || pathname.startsWith('/payroll/daily-laborers') || pathname.startsWith('/payroll/settlement') || pathname.startsWith('/store-fill') || pathname.startsWith('/schedule-edit') || isFaqEditorRoute(pathname))))) router.replace('/(tabs)');
  }, [loading, user?.id, store?.id, financialRouteBlocked, currentRole, pathname, permissionsPending]);

  // 브라우저 OAuth 콜백 딥링크 처리 (Google, 웹의 카카오. iOS·Android 카카오는 네이티브 SDK)
  useEffect(() => {
    let active = true;
    const handleUrl = async ({ url }: { url: string }) => {
      if (!active) return;
      try {
        await completeAuthCallback(url, Linking.createURL('/'));
      } catch {
        if (active) Alert.alert('로그인 오류', '인증을 완료하지 못했습니다. 다시 로그인해주세요.');
      }
    };

    const subscription = Linking.addEventListener('url', handleUrl);
    Linking.getInitialURL().then(url => { if (url) void handleUrl({ url }); }).catch(() => {});
    return () => { active = false; subscription.remove(); };
  }, []);

  if (!loading && user && store && (financialRouteBlocked ||
    (currentRole !== 'admin' && (pathname.startsWith('/admin') || pathname.startsWith('/profit-loss') || pathname.startsWith('/settings/pos-sync') || pathname.startsWith('/payroll/daily-laborers') || pathname.startsWith('/payroll/settlement') || pathname.startsWith('/store-fill') || pathname.startsWith('/schedule-edit') || isFaqEditorRoute(pathname))))) return null;

  return (
    <>
    <Stack
      screenOptions={{
        headerShown: false,
        freezeOnBlur: true,
        contentStyle: { backgroundColor: Colors.white },
      }}
    >
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="recipes/new" />
      <Stack.Screen name="settings/account" options={{ headerShown: false }} />
      <Stack.Screen name="settings/password" options={{ headerShown: false }} />
      <Stack.Screen name="settings/store" options={{ headerShown: false }} />
      <Stack.Screen name="settings/members" options={{ headerShown: false }} />
      <Stack.Screen name="pos/[date]" options={{ headerShown: false }} />
      <Stack.Screen name="profit-loss/index" options={{ headerShown: false }} />
      <Stack.Screen name="mypage/index" options={{ headerShown: false }} />
      <Stack.Screen name="mypage/requests" options={{ headerShown: false }} />
      <Stack.Screen name="mypage/schedule" options={{ headerShown: false }} />
      <Stack.Screen name="schedule-edit" options={{ headerShown: false }} />
      <Stack.Screen name="mypage/payslip" options={{ headerShown: false }} />
      <Stack.Screen name="payroll/settlement" options={{ headerShown: false }} />
      <Stack.Screen name="notifications/index" options={{ headerShown: false }} />
      <Stack.Screen name="notifications/settings" options={{ headerShown: false }} />
      <Stack.Screen name="legal/terms" options={{ headerShown: false }} />
      <Stack.Screen name="legal/privacy" options={{ headerShown: false }} />
    </Stack>
    {__DEV__ && !loading && user && store && segments[0] !== '(auth)' && <DevRoleSwitcher />}
    {/* 최소 버전보다 낮은 빌드는 앱 위를 업데이트 안내로 덮는다(묶음 1-11, 조회 실패 시에는 막지 않음).
        Stack은 내리지 않는다: 내리면 인증 흐름의 router.replace가 마운트되지 않은 네비게이터를 가리킨다. */}
    {versionGate.status === 'update_required' && (
      <View style={StyleSheet.absoluteFill} accessibilityViewIsModal importantForAccessibility="yes">
        <UpdateRequiredScreen storeUrl={versionGate.storeUrl} />
      </View>
    )}
    {showIntro && <SplashAnimation ready={introReady} canExit={!loading} onDone={finishIntro} />}
    </>
  );
}

export default function ApplicationRoot() {
  return <RattleQueryProvider><AuthProvider><StatusBar style="dark" /><RootNavigator /></AuthProvider></RattleQueryProvider>;
}
