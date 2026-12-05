/* design-system: 확정 시안 board-v2(2026-12-05) — 홈 '알림 받기' 안내 카드.
 * 휴대폰 알림 허용 창은 '알림 받기'를 눌렀을 때만 뜬다. '나중에'를 누르면 다시 띄우지 않는다(알림 설정에서 켠다). */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { usePushPrompt } from '../../push/usePushPrompt';

export function HomePushPrompt() {
  const { visible, accept, later } = usePushPrompt();
  if (!visible) return null;
  return <View style={styles.card} testID="home-push-prompt">
    <View style={styles.top}>
      <View style={styles.icon}><AppIcon name="notifications-outline" size={20} color={Colors.action} accessible={false} /></View>
      <Text style={styles.title} accessibilityRole="header">공지·건의 소식을{'\n'}알림으로 받을까요?</Text>
    </View>
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel="나중에" onPress={() => { void later(); }}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
        <Text style={styles.buttonText}>나중에</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="알림 받기" onPress={() => { void accept(); }}
        style={({ pressed }) => [styles.button, styles.primary, pressed && styles.pressed]}>
        <Text style={[styles.buttonText, styles.primaryText]}>알림 받기</Text>
      </Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: Colors.white, borderRadius: 20, padding: 16 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 40, height: 40, borderRadius: 14, backgroundColor: Colors.bg, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  title: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedBold, fontSize: 16, lineHeight: 22, color: Colors.black },
  actions: { flexDirection: 'row', gap: 8, marginTop: 14 },
  button: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  primary: { flex: 1.4, backgroundColor: Colors.action },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray700 },
  primaryText: { color: Colors.white },
  pressed: { opacity: 0.7 },
});
