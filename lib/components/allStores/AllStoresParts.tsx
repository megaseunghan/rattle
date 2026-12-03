/* S09 전체 매장의 작은 조각: 기간 한 줄, 글 안내 문장, 회색 안내, 실패 칸, 권한 없음, 바로 가기 줄. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle, Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import type { Sentence } from './allStoresModel';

export function SentenceText({ sentence, style }: { sentence: Sentence; style?: object }) {
  return <Text style={style}>{sentence.map((part, i) => <Text key={i} style={part.tone === 'b' ? styles.bold : part.tone === 'pos' ? styles.pos : part.tone === 'neg' ? styles.neg : undefined}>{part.t}</Text>)}</Text>;
}

interface PeriodRowProps {
  title: string; kind: 'month' | 'year'; canPrev: boolean; canNext: boolean;
  onStep: (delta: number) => void; onKind: (kind: 'month' | 'year') => void;
}
export function PeriodRow({ title, kind, canPrev, canNext, onStep, onKind }: PeriodRowProps) {
  return <View style={styles.periodRow}>
    <Pressable accessibilityRole="button" accessibilityLabel="이전 기간" accessibilityState={{ disabled: !canPrev }} disabled={!canPrev} onPress={() => onStep(-1)} style={styles.iconButton}>
      <AppIcon name="chevron-back" size={20} color={canPrev ? Colors.gray700 : Colors.gray300} accessible={false} />
    </Pressable>
    <Text style={styles.periodTitle} accessibilityRole="header">{title}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="다음 기간" accessibilityState={{ disabled: !canNext }} disabled={!canNext} onPress={() => onStep(1)} style={styles.iconButton}>
      <AppIcon name="chevron-forward" size={20} color={canNext ? Colors.gray700 : Colors.gray300} accessible={false} />
    </Pressable>
    <View style={styles.kindTabs} accessibilityRole="tablist">
      {(['month', 'year'] as const).map(value => <Pressable key={value} accessibilityRole="tab" accessibilityLabel={value === 'month' ? '월별' : '연도별'} accessibilityState={{ selected: kind === value }}
        onPress={() => onKind(value)} style={styles.kindTab}>
        <Text style={[styles.kindText, kind === value && styles.kindTextOn]}>{value === 'month' ? '월' : '연'}</Text>
      </Pressable>)}
    </View>
  </View>;
}

export function GrayNote({ text, action, onAction }: { text: string; action: string; onAction: () => void }) {
  return <View style={styles.note}>
    <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} accessible={false} />
    <Text style={styles.noteText}>{text}</Text>
    <Pressable accessibilityRole="button" onPress={onAction} style={styles.noteAction}><Text style={styles.action}>{action}</Text></Pressable>
  </View>;
}

export function FailCard({ onRetry }: { onRetry: () => void }) {
  return <View style={[styles.card, styles.fail]}>
    <Text style={styles.failTitle}>매장 손익을 불러오지 못했어요</Text>
    <Text style={styles.failText}>잠시 뒤 다시 불러와 주세요</Text>
    <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}><Text style={styles.action}>다시 불러오기</Text></Pressable>
  </View>;
}

export function NoPermission({ onHome, onRetry }: { onHome: () => void; onRetry?: () => void }) {
  return <View style={styles.noperm}>
    <View style={styles.lock}><AppIcon name="lock-closed-outline" size={26} color={Colors.gray500} accessible={false} /></View>
    <Text style={styles.nopermTitle}>전체 매장 손익은 사장님만 볼 수 있어요</Text>
    <Text style={styles.nopermText}>매장 손익은 손익 공유 설정에 따라{'\n'}각 매장 홈에서 볼 수 있어요</Text>
    <Pressable accessibilityRole="button" onPress={onHome} style={styles.homeButton}><Text style={styles.homeButtonText}>매장 홈으로 가기</Text></Pressable>
    {onRetry && <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retryLink} hitSlop={8}><Text style={styles.retryLinkText}>다시 불러오기</Text></Pressable>}
  </View>;
}

export function LinkRow({ title, sub, onPress }: { title: string; sub: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => [styles.card, styles.linkRow, pressed && styles.pressed]}>
    <View style={styles.linkBody}><Text style={styles.linkTitle} numberOfLines={1}>{title}</Text><Text style={styles.linkSub}>{sub}</Text></View>
    <AppIcon name="chevron-forward" size={16} color={Colors.gray400} accessible={false} />
  </Pressable>;
}

const styles = StyleSheet.create({
  bold: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  pos: { fontFamily: Fonts.wantedSemiBold, color: Colors.positive },
  neg: { fontFamily: Fonts.wantedSemiBold, color: Colors.negative },
  periodRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: -8 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  periodTitle: { minWidth: 96, textAlign: 'center', fontFamily: Fonts.wantedBold, fontSize: 16, color: Colors.black },
  kindTabs: { flexDirection: 'row', marginLeft: 'auto' },
  kindTab: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  kindText: { fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray400 },
  kindTextOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingLeft: 12, paddingRight: 6, paddingVertical: 4, borderRadius: 14, backgroundColor: Colors.gray100 },
  noteText: { flex: 1, minWidth: 0, paddingVertical: 6, fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 20, color: Colors.gray600 },
  noteAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  action: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  card: { ...CardStyle, padding: 20 },
  fail: { alignItems: 'center', gap: 4, paddingVertical: 28 },
  failTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  failText: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  noperm: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, paddingTop: 80, gap: 8 },
  lock: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.gray100, marginBottom: 8 },
  nopermTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black, textAlign: 'center' },
  nopermText: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray500, textAlign: 'center' },
  homeButton: { marginTop: 16, minHeight: 48, paddingHorizontal: 20, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.action },
  homeButtonText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.white },
  retryLink: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  retryLinkText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.gray600 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 14 },
  linkBody: { flex: 1, minWidth: 0, gap: 2 },
  linkTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  linkSub: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  pressed: { opacity: 0.7 },
});
