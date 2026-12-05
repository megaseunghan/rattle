/**
 * S01 로그인 (확정 2026-12-03): 로고는 앱 아이콘 그림 그대로, 해요체, 약관 한 문장(밑줄 링크·13pt).
 * 카카오·Google·Apple 공식 버튼 모양은 그대로, Apple은 iOS만. QA 로그인은 isQaLoginEnabled() 안에서만.
 * 로그인 실패는 창 대신 버튼 아래 회색 안내로 알린다.
 */
import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Image, Pressable, ScrollView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AntDesign } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { signInWithSocialProvider, SocialProvider } from '../../lib/services/socialAuth';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Button } from '../../lib/components/ui';
import { isQaLoginEnabled, signInForQa, getInitialQaRole, QaRole } from '../../lib/services/qaLogin';
import { getErrorMessage } from '../../lib/utils/error';

import { GrayNotice } from '../../lib/components/notifications/GrayNotice';

const PROVIDER_NAMES: Record<SocialProvider, string> = { kakao: '카카오', google: 'Google', apple: 'Apple' };

export default function LoginScreen() {
  const [loading, setLoading] = useState<SocialProvider | QaRole | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);
  const { qaRole } = useLocalSearchParams<{ qaRole?: string }>();
  const autoQaAttempted = useRef(false);
  useEffect(() => {
    if (autoQaAttempted.current || !isQaLoginEnabled()) return;
    autoQaAttempted.current = true;
    let mounted = true;
    void (async () => {
      try {
        const role = ['admin', 'regular', 'part_time'].includes(qaRole ?? '') ? qaRole as QaRole : await getInitialQaRole();
        if (mounted && role) await handleQaLogin(role);
      } catch { if (mounted) setNotice('아래에서 테스트 역할을 골라 주세요.'); }
    })();
    return () => { mounted = false; };
  }, [qaRole]);

  async function handleLogin(provider: SocialProvider) {
    if (busy.current) return;
    busy.current = true;
    setLoading(provider); setNotice(null);
    try {
      await signInWithSocialProvider(provider);
      // AuthContext의 onAuthStateChange가 이후 라우팅을 처리함
    } catch {
      setNotice(`${PROVIDER_NAMES[provider]} 로그인을 마치지 못했어요. 다시 시도해 주세요.`);
    } finally {
      busy.current = false;
      setLoading(null);
    }
  }

  async function handleQaLogin(role: QaRole) {
    if (busy.current) return;
    busy.current = true;
    setLoading(role); setNotice(null);
    try { await signInForQa(role); }
    catch (error) { setNotice(getErrorMessage(error, '로컬 테스트 로그인 서버를 켜 주세요.')); }
    finally { busy.current = false; setLoading(null); }
  }

  const locked = loading !== null;
  return (
    <SafeAreaView style={styles.container}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.inner} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <Image source={require('../../assets/images/icon.png')} style={styles.logo} accessibilityLabel="Rattle" />
          <Text accessibilityRole="header" style={styles.headline}>매장별 매출부터{'\n'}손익까지</Text>
          <Text style={styles.subheadline}>매출·매입·인건비를 모아{'\n'}이번 달 매장 손익을 한눈에 봐요.</Text>
        </View>

        <View style={styles.buttonWrap}>
          <Button label="카카오로 시작하기" variant="kakao" onPress={() => handleLogin('kakao')} loading={loading === 'kakao'} disabled={locked} />
          <Pressable accessibilityRole="button" accessibilityLabel="Google로 계속하기" accessibilityState={{ disabled: locked, busy: loading === 'google' }}
            disabled={locked} onPress={() => handleLogin('google')} style={({ pressed }) => [styles.googleButton, pressed && styles.pressed]}>
            {loading === 'google' ? <ActivityIndicator color={Colors.gray600} /> : <>
              <Image source={require('../../assets/google-g.png')} style={styles.googleLogo} resizeMode="contain" />
              <Text style={styles.googleLabel}>Google로 계속하기</Text>
            </>}
          </Pressable>
          {Platform.OS === 'ios' && <Pressable accessibilityRole="button" accessibilityLabel="Apple로 계속하기" accessibilityState={{ disabled: locked, busy: loading === 'apple' }}
            disabled={locked} onPress={() => handleLogin('apple')} style={({ pressed }) => [styles.appleButton, pressed && styles.pressed]}>
            {loading === 'apple' ? <ActivityIndicator color={Colors.white} /> : <>
              <AntDesign name="apple" size={20} color={Colors.white} />
              <Text style={styles.appleLabel}>Apple로 계속하기</Text>
            </>}
          </Pressable>}
          {notice && <View accessibilityLiveRegion="polite"><GrayNotice text={notice} /></View>}

          {isQaLoginEnabled() && <View style={styles.qaPanel}>
            <Text style={styles.qaTitle}>래틀 테스트 로그인</Text>
            <View style={styles.qaButtons}>
              {([['admin', '관리자'], ['regular', '직원'], ['part_time', '파트타이머']] as const).map(([role, label]) =>
                <Pressable key={role} accessibilityRole="button" accessibilityLabel={`${label} 테스트 로그인`}
                  accessibilityState={{ disabled: locked, busy: loading === role }} disabled={locked}
                  onPress={() => void handleQaLogin(role)} style={({ pressed }) => [styles.qaButton, pressed && styles.pressed]}>
                  <Text style={styles.qaLabel}>{loading === role ? '로그인 중…' : label}</Text>
                </Pressable>)}
            </View>
          </View>}

          <Pressable accessibilityRole="button" disabled={locked} onPress={() => router.push('/attendance/scanner')}
            style={({ pressed }) => [styles.scannerEntry, pressed && styles.pressed]}><Text style={styles.scannerLabel}>매장폰으로 쓰기</Text></Pressable>

          <Text style={styles.legal}>
            계속하면{' '}
            <Text accessibilityRole="link" onPress={() => router.push('/legal/terms')} style={styles.legalLink} suppressHighlighting>이용약관</Text>
            과{' '}
            <Text accessibilityRole="link" onPress={() => router.push('/legal/privacy')} style={styles.legalLink} suppressHighlighting>개인정보처리방침</Text>
            에{'\n'}동의한 것으로 봐요.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.white },
  inner: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 24, paddingBottom: 16 },
  hero: { flex: 1, justifyContent: 'center', alignItems: 'flex-start', paddingHorizontal: 4, paddingVertical: 32 },
  // 새 앱 아이콘은 아래쪽이 흰 언덕이라 흰 바탕에 묻힌다: 얇은 테두리로 아이콘 모양을 보인다.
  logo: { width: 64, height: 64, borderRadius: 16, borderWidth: 1, borderColor: Colors.homeBorder },
  headline: { fontFamily: Fonts.wantedBold, fontSize: 28, lineHeight: 38, color: Colors.black, marginTop: 24, letterSpacing: -0.3 },
  subheadline: { fontFamily: Fonts.wantedRegular, fontSize: 16, lineHeight: 25, color: Colors.gray600, marginTop: 10 },
  buttonWrap: { width: '100%', gap: 8 },
  googleButton: {
    minHeight: 52, width: '100%', borderWidth: 1, borderColor: Colors.gray300, borderRadius: 14, backgroundColor: Colors.white,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 12,
  },
  googleLogo: { width: 20, height: 20 },
  googleLabel: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.gray700 },
  appleButton: { minHeight: 52, width: '100%', borderRadius: 14, backgroundColor: '#000', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  appleLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  qaPanel: { marginTop: 4, padding: 12, borderRadius: 14, backgroundColor: Colors.gray100, gap: 8 },
  qaTitle: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  qaButtons: { flexDirection: 'row', gap: 6 },
  qaButton: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: Colors.white },
  qaLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: 13, color: Colors.action },
  scannerEntry: { minHeight: 44, alignSelf: 'center', paddingHorizontal: 12, justifyContent: 'center' },
  scannerLabel: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500 },
  legal: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 22, color: Colors.gray600, textAlign: 'center', marginTop: 4 },
  legalLink: { fontFamily: Fonts.wantedMedium, color: Colors.gray700, textDecorationLine: 'underline' },
  pressed: { opacity: 0.85 },
});
