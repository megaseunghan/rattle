import { Navigator, router, SplashScreen, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useFonts } from 'expo-font';
import { FONT_ASSETS } from '../constants/fonts';
import { applyGlobalFont } from '../lib/utils/applyGlobalFont';
import { useScannerLaunch } from '../lib/hooks/useScannerLaunch';
import AttendanceScannerScreen from './attendance/scanner';
import { LoadingSpinner } from '../lib/components/LoadingSpinner';
import { ErrorMessage } from '../lib/components/ErrorMessage';
import { AnimatedSplash } from '../lib/components/brand/AnimatedSplash';

SplashScreen.preventAutoHideAsync();
applyGlobalFont();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_ASSETS);
  const pathname = usePathname();
  const scannerLaunch = useScannerLaunch(pathname);
  // 시작 화면(AnimatedSplash)은 콜드 스타트에 한 번만 보이고, 네이티브 스플래시도 그 안에서만 숨긴다.
  const [showSplash, setShowSplash] = useState(true);
  const [appRootReady, setAppRootReady] = useState(false);
  const markAppRootReady = useCallback(() => setAppRootReady(true), []);
  const hideSplash = useCallback(() => setShowSplash(false), []);
  const fontsReady = fontsLoaded || !!fontError;
  // 준비 조건은 예전과 같다: 폰트 + 매장폰 판별, 일반 앱이면 세션 확인(AuthContext loading 끝)까지.
  const launchReady = !scannerLaunch.checking && (scannerLaunch.scanner || scannerLaunch.error || appRootReady);
  const ready = fontsReady && launchReady;

  return <View style={styles.root}>
    {renderLaunchContent({ fontsReady, scannerLaunch, onAppReady: markAppRootReady })}
    {showSplash && <AnimatedSplash ready={ready} onFinish={hideSplash} />}
  </View>;
}

interface LaunchContentArgs {
  fontsReady: boolean;
  scannerLaunch: ReturnType<typeof useScannerLaunch>;
  onAppReady: () => void;
}

function renderLaunchContent({ fontsReady, scannerLaunch, onAppReady }: LaunchContentArgs): ReactNode {
  // 시작 화면이 덮고 있는 동안 로드되므로 별도 로딩 화면 불필요
  if (!fontsReady) return null;

  if (scannerLaunch.checking) return <LoadingSpinner />;
  if (scannerLaunch.error) return <ErrorMessage message={"매장폰 등록 상태를 확인하지 못했어요.\n잠시 뒤 다시 시도해 주세요."} onRetry={() => { void scannerLaunch.refetch(); }} />;
  // Scanner mode has a navigator for replace(), with no route slot or app sync effects.
  // Rendering this surface for every incoming path also blocks links into other screens.
  if (scannerLaunch.scanner) {
    return <GestureHandlerRootView style={styles.root}>
      <StatusBar style="light" />
      <Navigator>
        <AttendanceScannerScreen onLeft={() => {
          router.replace('/(auth)/login');
          scannerLaunch.afterLeave();
        }} />
      </Navigator>
    </GestureHandlerRootView>;
  }

  // Metro defers evaluating this branch: scanner startup never imports app auth/query clients.
  const ApplicationRoot = (require('../lib/components/ApplicationRoot') as typeof import('../lib/components/ApplicationRoot')).default;
  return <GestureHandlerRootView style={styles.root}><ApplicationRoot onReady={onAppReady} /></GestureHandlerRootView>;
}

const styles = StyleSheet.create({ root: { flex: 1 } });
