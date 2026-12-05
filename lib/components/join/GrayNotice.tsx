/* design-system: DESIGN.md — 주의 표시는 노란색 대신 회색 바탕 + 정보 아이콘(막지 않는 안내). */
import { StyleSheet, Text, View } from 'react-native';
import { AppIcon } from '../../icons/AppIcon';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Type } from '../../../constants/designTokens';

/** title이 있으면 굵은 첫 줄로 보인다(시안 O7 '수습 시급이 최저임금보다 적어요'). */
export function GrayNotice({ message, title }: { message: string; title?: string }) {
  return <View style={styles.box} accessible accessibilityRole="text" accessibilityLabel={title ? `${title}. ${message}` : message}>
    <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} />
    <View style={styles.body}>
      {!!title && <Text style={styles.title}>{title}</Text>}
      <Text style={styles.text}>{message}</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: Colors.contextBg, borderRadius: 12, padding: 12, marginTop: 10 },
  body: { flex: 1, gap: 2 },
  title: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, lineHeight: 20, color: Colors.black },
  text: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray700 },
});
