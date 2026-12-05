/* design-system: 확정 시안 board-v2 A안(2026-12-05) — 목록의 고정 공지 줄과 글 줄. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { BOARD_KIND_LABELS, type BoardPostSummary } from '../../types/board';
import { BoardChip, BoardKindChip, formatBoardTime } from './boardUi';
import { boardPhotoSource } from './boardPhotoSource';

function readLabel(post: BoardPostSummary): string {
  if (post.needs_confirm) return '확인이 필요해요';
  return post.is_read ? '읽은 글' : '새 글';
}

/** 맨 위 고정 공지 한 줄. */
export function BoardPinnedRow({ post, first, onPress }: { post: BoardPostSummary; first: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress}
    accessibilityLabel={`고정 공지, ${post.title}, ${readLabel(post)}`}
    style={({ pressed }) => [styles.pinRow, !first && styles.border, pressed && styles.pressed]}>
    <AppIcon name="pin" size={16} color={Colors.action} accessible={false} />
    <Text style={[styles.pinTitle, post.is_read && styles.readTitle]} numberOfLines={1}>{post.title}</Text>
    {post.needs_confirm && <BoardChip label="꼭 확인" tone="must" />}
    {!post.is_read && !post.needs_confirm && <View style={styles.dot} />}
    <AppIcon name="chevron-forward" size={16} color={Colors.gray400} accessible={false} />
  </Pressable>;
}

/** 글 한 줄: 종류 칩 · 제목 · 글쓴이 · 시각 · 댓글 수 · 첫 사진. */
export function BoardPostRow({ post, first, photoUrl, onPress }: { post: BoardPostSummary; first: boolean; photoUrl?: string; onPress: () => void }) {
  const meta = [post.author_name, formatBoardTime(post.created_at)].filter(Boolean).join(' · ');
  const label = [
    post.hidden ? '숨긴 글' : null, BOARD_KIND_LABELS[post.kind], post.title, meta,
    post.comment_count > 0 ? `댓글 ${post.comment_count}개` : null, post.photo_count > 0 ? `사진 ${post.photo_count}장` : null, readLabel(post),
  ].filter(Boolean).join(', ');
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.row, !first && styles.border, pressed && styles.pressed]}>
    <View style={styles.text}>
      <View style={styles.titleLine}>
        <BoardKindChip kind={post.kind} />
        <Text style={[styles.title, post.is_read && styles.readTitle, post.hidden && styles.hiddenTitle]} numberOfLines={1}>{post.title}</Text>
        {!post.is_read && !post.hidden && <View style={styles.dot} />}
      </View>
      <View style={styles.meta}>
        {post.hidden && <BoardChip label="숨긴 글" tone="hidden" />}
        {post.admin_only && <AppIcon name="lock-closed" size={12} color={Colors.gray500} accessible={false} />}
        <Text style={styles.metaText} numberOfLines={1}>{meta}</Text>
        {post.comment_count > 0 && <View style={styles.count}>
          <AppIcon name="chatbubble-outline" size={12} color={Colors.gray500} accessible={false} />
          <Text style={styles.countText}>{post.comment_count}</Text>
        </View>}
      </View>
    </View>
    {post.photo_count > 0 && <View style={styles.thumb}>
      {!!photoUrl && !!post.first_photo_path && <Image source={boardPhotoSource(post.first_photo_path, photoUrl)} style={StyleSheet.absoluteFill} contentFit="cover" transition={120}
        cachePolicy="memory-disk" recyclingKey={post.first_photo_path ?? post.id} accessible={false} />}
      {post.photo_count > 1 && <View style={styles.thumbCount}><Text style={styles.thumbCountText}>{post.photo_count}</Text></View>}
    </View>}
  </Pressable>;
}

const styles = StyleSheet.create({
  pinRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingVertical: 8, paddingLeft: 16, paddingRight: 12 },
  pinTitle: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72, paddingVertical: 12, paddingHorizontal: 16 },
  border: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  pressed: { backgroundColor: Colors.gray50 },
  text: { flex: 1, minWidth: 0 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flexShrink: 1, minWidth: 0, fontFamily: Fonts.wantedSemiBold, fontSize: 15, lineHeight: 21, color: Colors.black },
  readTitle: { fontFamily: Fonts.wantedMedium, color: Colors.gray700 },
  hiddenTitle: { color: Colors.gray400 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.action, flexShrink: 0 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5 },
  metaText: { flexShrink: 1, minWidth: 0, fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  count: { flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 0 },
  countText: { fontFamily: Fonts.geistMedium, fontSize: 13, color: Colors.gray500 },
  thumb: { width: 48, height: 48, borderRadius: 10, overflow: 'hidden', backgroundColor: Colors.gray100, flexShrink: 0 },
  thumbCount: { position: 'absolute', right: 3, bottom: 3, borderRadius: 6, paddingHorizontal: 4, backgroundColor: Colors.scrimStrong },
  thumbCountText: { fontFamily: Fonts.geistSemiBold, fontSize: 11, color: Colors.white },
});
