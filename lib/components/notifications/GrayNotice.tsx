/** 알림·청소 화면의 회색 안내 줄(노란 경고 대신, DESIGN.md). 홈 알림의 안내 줄과 같은 모양이다. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Type } from '../../../constants/designTokens';
import { AppIcon } from '../../icons/AppIcon';

interface GrayNoticeProps {
  text: string;
  action?: string;
  disabled?: boolean;
  onPress?: () => void;
}

export function GrayNotice({ text, action, disabled, onPress }: GrayNoticeProps) {
  return <View style={styles.notice} accessibilityRole={action ? undefined : 'text'}>
    <AppIcon name="information-circle-outline" size={16} color={Colors.gray500} accessible={false} />
    <Text style={styles.text}>{text}</Text>
    {action && onPress ? <Pressable accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled: !!disabled }} onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Text style={styles.actionText}>{action}</Text>
    </Pressable> : <View style={styles.spacer} />}
  </View>;
}

const styles = StyleSheet.create({
  notice: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingLeft: 12, minHeight: 44, borderRadius: 12, backgroundColor: Colors.contextBg },
  text: { flexGrow: 1, flexShrink: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 19, color: Colors.gray600, paddingVertical: 10 },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  actionText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.action },
  spacer: { width: 6 },
  pressed: { opacity: 0.65 },
});
