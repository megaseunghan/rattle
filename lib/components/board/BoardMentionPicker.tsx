/* design-system: 게시판 2차 설계 5-1(2026-12-06) — 댓글 입력칸 바로 위 '부를 사람' 목록. 검색어로 좁히고 이미 부른 사람은 뺀다. */
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { useAvatarSources } from '../../hooks/useAvatars';
import { filterMentionCandidates } from '../../board/mentions';
import { BOARD_ROLE_LABELS, type BoardMentionCandidate } from '../../types/board';
import { BoardAvatar } from './boardUi';

/** 목록 최대 높이(약 4줄 반 — 입력칸과 댓글이 함께 보이게). */
const PICKER_MAX_HEIGHT = 220;
const NO_IDS: readonly string[] = [];

export interface BoardMentionPickerProps {
  candidates: readonly BoardMentionCandidate[];
  /** '@' 뒤에 친 글자. */
  query: string;
  /** 이 댓글에서 이미 부른 사람. */
  pickedIds: readonly string[];
  /** 이미 최대 인원을 불렀으면 목록 대신 한 줄 안내. */
  limitReached: boolean;
  onPick: (candidate: BoardMentionCandidate) => void;
}

export function BoardMentionPicker({ candidates, query, pickedIds, limitReached, onPick }: BoardMentionPickerProps) {
  const people = limitReached ? [] : filterMentionCandidates(candidates, query, pickedIds);
  const avatarOf = useAvatarSources(people.length ? people.map(person => person.user_id) : NO_IDS);
  if (limitReached) {
    return <View style={styles.card}>
      <Text style={styles.limit} accessibilityLiveRegion="polite">한 댓글에 10명까지 부를 수 있어요.</Text>
    </View>;
  }
  if (!people.length) return null;
  return <View style={styles.card}>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} showsVerticalScrollIndicator={false}>
      {people.map((person, index) => <Pressable key={person.user_id} accessibilityRole="button"
        accessibilityLabel={`${person.name}, ${BOARD_ROLE_LABELS[person.role]}`} onPress={() => onPick(person)}
        style={({ pressed }) => [styles.row, index > 0 && styles.rowBorder, pressed && styles.pressed]}>
        <BoardAvatar name={person.name} source={avatarOf(person.user_id)} />
        <Text style={styles.name} numberOfLines={1}>{person.name}</Text>
        <Text style={styles.role}>{BOARD_ROLE_LABELS[person.role]}</Text>
      </Pressable>)}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: Colors.white, borderTopWidth: 1, borderTopColor: Colors.homeBorder },
  scroll: { maxHeight: PICKER_MAX_HEIGHT },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 16 },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  pressed: { backgroundColor: Colors.gray50 },
  name: { flexShrink: 1, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.black },
  role: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  limit: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, paddingHorizontal: 16, paddingVertical: 14 },
});
