/* 회색 바탕 + 정보 아이콘 안내 한 줄과 오른쪽 파랑 글자 동작(노란색 없음, S27 확정). */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';

export function PlNotice({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
  return <View style={styles.notice}>
    <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} accessible={false} />
    <Text style={styles.text}>{text}</Text>
    {!!action && !!onAction && <Pressable accessibilityRole="button" onPress={onAction} style={styles.action} hitSlop={4}>
      <Text style={styles.actionText}>{action}</Text>
    </Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 14, paddingRight: 6, paddingVertical: 4, minHeight: 52, borderRadius: 16, backgroundColor: Colors.contextBg },
  text: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 20, color: Colors.gray600 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 8 },
  actionText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
});
