/* design-system: 확정 시안 board-v2(2026-12-05) — 공지 확인 현황: 글 머리 아래 한 줄(사장·점장) + 사람별 시트. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { TitledSheet } from '../ui/TitledSheet';
import { GrayNotice } from '../notifications/GrayNotice';
import { Skeleton, SkeletonGroup } from '../skeleton';
import { useBoardReaders } from '../../hooks/useBoard';
import { useAvatarSources } from '../../hooks/useAvatars';
import { BOARD_ROLE_LABELS, type BoardReader, type BoardReadersCount } from '../../types/board';
import { BoardAvatar, BoardCard, formatBoardTime } from './boardUi';

/** 꼭 확인 공지는 '확인했어요' 기준, 그 밖의 공지는 '읽음' 기준으로 센다. */
function countsOf(count: BoardReadersCount, mustConfirm: boolean): { done: number; left: number; doneLabel: string } {
  const done = mustConfirm ? count.confirmed : count.read;
  return { done, left: Math.max(0, count.total - done), doneLabel: mustConfirm ? '확인했어요' : '읽었어요' };
}

export function BoardReadersRow({ count, mustConfirm, onPress }: { count: BoardReadersCount; mustConfirm: boolean; onPress: () => void }) {
  const { done, left, doneLabel } = countsOf(count, mustConfirm);
  const ratio = count.total > 0 ? done / count.total : 0;
  return <BoardCard>
    <Pressable accessibilityRole="button" accessibilityLabel={`받는 사람 ${count.total}명, ${doneLabel} ${done}명, 아직 ${left}명, 누가 봤는지 보기`}
      onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{doneLabel} <Text style={styles.num}>{done}</Text> · 아직 <Text style={styles.num}>{left}</Text></Text>
        <Text style={styles.rowSub}>받는 사람 {count.total}명</Text>
      </View>
      <AppIcon name="chevron-forward" size={18} color={Colors.gray400} accessible={false} />
    </Pressable>
    <View style={styles.bar}><View style={[styles.barFill, { width: `${Math.round(ratio * 100)}%` }]} /></View>
  </BoardCard>;
}

function statusOf(reader: BoardReader, mustConfirm: boolean): { label: string; done: boolean } {
  if (reader.confirmed_at) return { label: `확인했어요 · ${formatBoardTime(reader.confirmed_at)}`, done: true };
  if (reader.read_at) return { label: mustConfirm ? '읽기만 했어요' : `읽었어요 · ${formatBoardTime(reader.read_at)}`, done: !mustConfirm };
  return { label: '아직 안 읽었어요', done: false };
}

export function BoardReadersSheet({ postId, visible, mustConfirm, onClose }: { postId: string; visible: boolean; mustConfirm: boolean; onClose: () => void }) {
  const { readers, loading, failed, refetch } = useBoardReaders(postId, visible);
  // 아직 안 본 사람을 위에 둔다(챙길 사람이 먼저 보이게).
  const sorted = readers ? [...readers].sort((a, b) => Number(statusOf(a, mustConfirm).done) - Number(statusOf(b, mustConfirm).done)) : [];
  const avatarOf = useAvatarSources(visible ? sorted.map(reader => reader.user_id) : []);
  return <TitledSheet visible={visible} title="누가 봤는지" onClose={onClose}>
    {failed ? <GrayNotice text="불러오지 못했어요." action="다시 시도" onPress={() => { void refetch(); }} />
      : loading || !readers ? <SkeletonGroup label="확인 현황 불러오는 중">
        {[0, 1, 2].map(index => <View key={index} style={styles.person}><Skeleton width={28} height={28} radius={14} /><Skeleton width="50%" height={15} /></View>)}
      </SkeletonGroup>
        : sorted.length === 0 ? <Text style={styles.none}>받는 사람이 없어요.</Text>
          : sorted.map((reader, index) => {
            const status = statusOf(reader, mustConfirm);
            return <View key={reader.user_id} style={[styles.person, index > 0 && styles.personBorder]} accessible
              accessibilityLabel={`${reader.name}, ${BOARD_ROLE_LABELS[reader.role]}, ${status.label}`}>
              <BoardAvatar name={reader.name} source={avatarOf(reader.user_id)} />
              <Text style={styles.personName} numberOfLines={1}>{reader.name} <Text style={styles.personRole}>{BOARD_ROLE_LABELS[reader.role]}</Text></Text>
              <Text style={[styles.personStatus, status.done && styles.personDone]}>{status.label}</Text>
            </View>;
          })}
    <View style={styles.bottom} />
  </TitledSheet>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 8, paddingHorizontal: 16 },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  num: { fontFamily: Fonts.geistSemiBold },
  rowSub: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, marginTop: 2 },
  bar: { height: 6, borderRadius: 3, backgroundColor: Colors.gray200, overflow: 'hidden', marginHorizontal: 16, marginBottom: 14 },
  barFill: { height: 6, borderRadius: 3, backgroundColor: Colors.primary },
  pressed: { opacity: 0.6 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 },
  personBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  personName: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.black },
  personRole: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  personStatus: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, flexShrink: 0 },
  personDone: { color: Colors.action },
  none: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, paddingVertical: 12 },
  bottom: { height: 8 },
});
