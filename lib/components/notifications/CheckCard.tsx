/** S20 '확인할 일' 카드 한 장: 파란 점·제목·분류와 다음 행동, 홈에서 숨긴 것은 회색 표시. 누르면 처리 화면으로 간다. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import type { CheckItem } from './useCheckItems';

export function CheckCard({ item }: { item: CheckItem }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${item.title}, ${item.description}${item.hidden ? ', 홈에서 숨김' : ''}`}
    accessibilityHint={item.actionHint} onPress={item.onPress} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
    <View style={styles.dot} />
    <View style={styles.text}>
      <Text style={styles.title}>{item.title}</Text>
      <View style={styles.descRow}>
        <Text style={styles.desc}>{item.description}</Text>
        {item.hidden && <View style={styles.tag}><Text style={styles.tagText}>홈에서 숨김</Text></View>}
      </View>
    </View>
    <View style={styles.go}><AppIcon name="chevron-forward" size={18} color={Colors.gray400} accessible={false} /></View>
  </Pressable>;
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, minHeight: 60, backgroundColor: Colors.white, borderRadius: 16, paddingLeft: 16, paddingRight: 4, paddingVertical: 4 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.action, marginTop: 18 },
  text: { flex: 1, minWidth: 0, paddingVertical: 10 },
  title: { fontFamily: Fonts.wantedBold, fontSize: 15, lineHeight: 21, color: Colors.black },
  descRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 2 },
  desc: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 20, color: Colors.gray500 },
  tag: { borderRadius: 6, backgroundColor: Colors.gray100, paddingHorizontal: 6, paddingVertical: 1 },
  tagText: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500 },
  go: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  pressed: { opacity: 0.7 },
});
