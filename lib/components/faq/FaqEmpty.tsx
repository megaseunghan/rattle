/* design-system: 확정 시안 faq-v1(2026-12-05) — 아직 질문이 없을 때. 사장·점장은 예시 질문 8개와 다른 매장에서 가져오기로 시작한다. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { FAQ_EXAMPLES } from '../../faq/examples';
import { openFaqImport, openFaqWrite } from '../../faq/navigation';
import { BoardCard, BoardChip } from '../board/boardUi';
import { FaqLinkRow } from './faqUi';
import type { FaqImportSource } from '../../types/faq';

/** '신동점 질문 9개 · 팔달점 질문 5개' */
export function faqSourcesSummary(sources: readonly FaqImportSource[]): string {
  return sources.map(source => `${source.name} 질문 ${source.count}개`).join(' · ');
}

export function FaqEmpty({ canEdit, sources }: { canEdit: boolean; sources: readonly FaqImportSource[] }) {
  return <>
    <View style={styles.head}>
      <View style={styles.headIcon}><AppIcon name="help-circle-outline" size={28} color={Colors.gray500} accessible={false} /></View>
      <Text style={styles.title} accessibilityRole="header">아직 질문이 없어요</Text>
      <Text style={styles.desc}>{canEdit ? '자주 묻는 것을 적어 두면 직원이 언제든 찾아봐요.' : '사장·점장이 자주 묻는 것을 적어 두면 여기서 찾아볼 수 있어요.'}</Text>
    </View>
    {canEdit && <BoardCard style={styles.starter}>
      <Text style={styles.starterTitle}>자주 쓰는 질문으로 시작해요</Text>
      <Text style={styles.starterDesc}>누르면 질문이 채워진 채로 열려요. 답만 적으면 돼요.</Text>
      {FAQ_EXAMPLES.map((example, index) => <Pressable key={example.question} accessibilityRole="button"
        accessibilityLabel={`${example.question}, ${example.topic}, 이 질문으로 쓰기`} onPress={() => openFaqWrite({ topic: example.topic, question: example.question })}
        style={({ pressed }) => [styles.example, index > 0 && styles.border, pressed && styles.pressed]}>
        <View style={styles.plus}><AppIcon name="add" size={16} color={Colors.action} accessible={false} /></View>
        <Text style={styles.exampleText}>{example.question}</Text>
        <BoardChip label={example.topic} />
      </Pressable>)}
    </BoardCard>}
    {canEdit && sources.length > 0 && <BoardCard>
      <FaqLinkRow icon="copy-outline" label="다른 매장에서 가져오기" sub={faqSourcesSummary(sources)} onPress={openFaqImport} />
    </BoardCard>}
  </>;
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', paddingTop: 32, paddingBottom: 12, paddingHorizontal: 24, gap: 8 },
  headIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  title: { fontFamily: Fonts.wantedBold, fontSize: 17, color: Colors.black },
  desc: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray500, textAlign: 'center' },
  starter: { paddingTop: 16 },
  starterTitle: { fontFamily: Fonts.wantedBold, fontSize: 16, color: Colors.black, paddingHorizontal: 16 },
  starterDesc: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 },
  example: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingVertical: 8, paddingHorizontal: 16 },
  border: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  pressed: { backgroundColor: Colors.gray50 },
  plus: { width: 28, height: 28, borderRadius: 14, backgroundColor: Colors.tinted, alignItems: 'center', justifyContent: 'center' },
  exampleText: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.black },
});
