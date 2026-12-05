/* design-system: DESIGN.md(회색 바탕·흰 카드) · 확정 시안 faq-v1(2026-12-05) — FAQ 화면 공통 조각(찾기 칸, 질문 줄, 주제 머리). */
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { splitFaqHighlight } from '../../faq/search';
import { BoardChip } from '../board/boardUi';
import type { FaqItem } from '../../types/faq';

/** 마지막으로 고친 날·사람: '12월 3일 고쳤어요 · 김래틀'(처음 쓴 그대로면 '썼어요'). */
export function formatFaqEdited(item: Pick<FaqItem, 'created_at' | 'updated_at' | 'updated_by_name'>): string {
  const date = new Date(item.updated_at);
  if (!Number.isFinite(date.getTime())) return item.updated_by_name;
  const edited = new Date(item.created_at).getTime() !== date.getTime();
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${edited ? '고쳤어요' : '썼어요'} · ${item.updated_by_name}`;
}

interface HighlightProps {
  text: string;
  query: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}

/** 찾은 글자를 파랗게. */
export function FaqHighlight({ text, query, style, numberOfLines }: HighlightProps) {
  return <Text style={style} numberOfLines={numberOfLines}>
    {splitFaqHighlight(text, query).map((part, index) => (part.hit
      ? <Text key={index} style={styles.hit}>{part.text}</Text>
      : part.text))}
  </Text>;
}

export function FaqSearchField({ value, onChangeText }: { value: string; onChangeText: (value: string) => void }) {
  return <View style={styles.search}>
    <AppIcon name="search-outline" size={20} color={Colors.gray400} accessible={false} />
    <TextInput style={styles.searchInput} value={value} onChangeText={onChangeText} placeholder="질문이나 답에서 찾기"
      placeholderTextColor={Colors.gray400} accessibilityLabel="질문이나 답에서 찾기" returnKeyType="search" autoCorrect={false} clearButtonMode="never" />
    {value.length > 0 && <Pressable accessibilityRole="button" accessibilityLabel="찾는 말 지우기" onPress={() => onChangeText('')} style={styles.clear}>
      <View style={styles.clearDot}><AppIcon name="close" size={12} color={Colors.white} accessible={false} /></View>
    </Pressable>}
  </View>;
}

interface RowProps {
  question: string;
  hasPhoto: boolean;
  first: boolean;
  onPress: () => void;
  /** 찾는 중이면 찾는 말(강조), 주제 칩, 답 일부를 같이 보여 준다. */
  query?: string;
  topicName?: string;
  snippet?: string | null;
}

/** 질문 한 줄. */
export function FaqQuestionRow({ question, hasPhoto, first, onPress, query = '', topicName, snippet }: RowProps) {
  const label = [topicName, question, snippet, hasPhoto ? '사진 있음' : null].filter(Boolean).join(', ');
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.row, !first && styles.border, pressed && styles.pressed]}>
    <View style={styles.rowText}>
      {!!topicName && <View style={styles.rowChip}><BoardChip label={topicName} /></View>}
      <FaqHighlight text={question} query={query} style={styles.rowTitle} />
      {!!snippet && <FaqHighlight text={snippet} query={query} style={styles.rowSnippet} numberOfLines={1} />}
    </View>
    {hasPhoto && <AppIcon name="image-outline" size={16} color={Colors.gray400} accessible={false} />}
    <AppIcon name="chevron-forward" size={16} color={Colors.gray400} accessible={false} />
  </Pressable>;
}

/** '전체' 탭의 주제 이름과 질문 수. */
export function FaqTopicCaption({ name, count }: { name: string; count: number }) {
  return <View style={styles.caption} accessible accessibilityRole="header" accessibilityLabel={`${name}, 질문 ${count}개`}>
    <Text style={styles.captionName}>{name}</Text>
    <Text style={styles.captionCount}>{count}</Text>
  </View>;
}

/** 목록 맨 아래처럼 카드 안 한 줄짜리 이동 버튼(예: 주제·순서 바꾸기, 다른 매장에서 가져오기). */
export function FaqLinkRow({ icon, label, sub, onPress }: { icon: ComponentProps<typeof AppIcon>['name']; label: string; sub?: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={sub ? `${label}, ${sub}` : label} onPress={onPress}
    style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
    <View style={styles.linkIcon}><AppIcon name={icon} size={20} color={Colors.action} accessible={false} /></View>
    <View style={styles.rowText}>
      <Text style={styles.linkLabel}>{label}</Text>
      {!!sub && <Text style={styles.linkSub} numberOfLines={1}>{sub}</Text>}
    </View>
    <AppIcon name="chevron-forward" size={16} color={Colors.gray400} accessible={false} />
  </Pressable>;
}

const styles = StyleSheet.create({
  hit: { color: Colors.action, fontFamily: Fonts.wantedBold },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, borderRadius: 14, backgroundColor: Colors.white, paddingLeft: 14, paddingRight: 2 },
  searchInput: { flex: 1, minWidth: 0, minHeight: 48, fontFamily: Fonts.wantedRegular, fontSize: 16, color: Colors.black, paddingVertical: 0 },
  clear: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  clearDot: { width: 20, height: 20, borderRadius: 10, backgroundColor: Colors.gray300, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingVertical: 10, paddingLeft: 16, paddingRight: 12 },
  border: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  pressed: { backgroundColor: Colors.gray50 },
  rowText: { flex: 1, minWidth: 0 },
  rowChip: { flexDirection: 'row', marginBottom: 6 },
  rowTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, lineHeight: 22, color: Colors.black },
  rowSnippet: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, marginTop: 3 },
  caption: { flexDirection: 'row', alignItems: 'baseline', gap: 6, paddingTop: 10, paddingHorizontal: 4 },
  captionName: { fontFamily: Fonts.wantedBold, fontSize: 14, color: Colors.gray700 },
  captionCount: { fontFamily: Fonts.geistMedium, fontSize: 13, color: Colors.gray400 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 10, paddingLeft: 16, paddingRight: 12 },
  linkIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: Colors.bg, alignItems: 'center', justifyContent: 'center' },
  linkLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  linkSub: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, marginTop: 2 },
});
