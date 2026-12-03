/* S27 '나눠 보기' 줄을 누르면 뜨는 세부 시트: 합계·비율, 한 단계 아래 줄(매입 거래처·비용 항목), 관련 화면으로 가기. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { TitledSheet } from '../ui/TitledSheet';
import { wonText, type PlItem } from './plModel';

export interface PlItemSheetContent {
  title: string;
  subtitle: string;
  amount: number | null;
  items: PlItem[] | null;
  /** 아래 줄이 없을 때 안내 */
  hint: string;
  linkLabel: string;
  onLink: () => void;
}

export function PlItemSheet({ content, onClose }: { content: PlItemSheetContent | null; onClose: () => void }) {
  return <TitledSheet visible={!!content} title={content?.title ?? ''} onClose={onClose}>
    {content && <>
      <Text style={styles.sub}>{content.subtitle}</Text>
      <View style={styles.sum} accessible accessibilityLabel={`합계 ${wonText(content.amount)}`}>
        <Text style={styles.sumLabel}>합계</Text><NumericText style={styles.sumValue}>{wonText(content.amount)}</NumericText>
      </View>
      {content.items?.length ? content.items.map(item => <View key={item.key} style={styles.item} accessible accessibilityLabel={`${item.label} ${wonText(item.amount)}`}>
        <Text style={styles.itemLabel} numberOfLines={1}>{item.label}</Text><NumericText style={styles.itemValue}>{wonText(item.amount)}</NumericText>
      </View>) : <Text style={styles.hint}>{content.hint}</Text>}
      <Pressable onPress={() => { onClose(); content.onLink(); }} accessibilityRole="button" style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
        <Text style={styles.linkText}>{content.linkLabel}</Text>
        <AppIcon name="chevron-forward" size={16} color={Colors.action} accessible={false} />
      </Pressable>
    </>}
  </TitledSheet>;
}

const styles = StyleSheet.create({
  sub: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, marginBottom: 8 },
  sum: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48, borderBottomWidth: 1, borderBottomColor: Colors.hairline },
  sumLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  sumValue: { fontSize: Type.lg, fontWeight: '700', color: Colors.black },
  item: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44, gap: 12 },
  itemLabel: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray700 },
  itemValue: { fontSize: Type.base, fontWeight: '500', color: Colors.black },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 20, color: Colors.gray500, paddingVertical: 12 },
  link: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, marginTop: 8, marginBottom: 8 },
  linkText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  pressed: { opacity: 0.65 },
});
