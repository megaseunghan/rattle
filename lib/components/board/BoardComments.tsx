/* design-system: 확정 시안 board-v2 댓글(C-01~C-11 · 2026-12-05) — 댓글 묶음: 맨 위 댓글 + 한 칸 들여 쓴 답글. */
import { Fragment } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { splitByMentions } from '../../board/mentions';
import { BOARD_ROLE_LABELS, type BoardThread, type BoardVisibleComment } from '../../types/board';
import { BoardAvatar, BoardChip, formatBoardTime } from './boardUi';
import type { AvatarLookup } from '../../hooks/useAvatars';

interface CommentActions {
  /** 답글 달기(없으면 버튼을 숨긴다: 댓글을 달 수 없는 글). */
  onReply?: (comment: BoardVisibleComment) => void;
  onMenu: (comment: BoardVisibleComment) => void;
  /** 글쓴이 대표 이미지(없으면 이름 첫 글자). */
  avatarOf?: AvatarLookup;
}

/** 남의 댓글은 누구나 '신고하기'를 할 수 있어 늘 메뉴가 있다. 내 댓글은 고치기·지우기·숨기기 권한이 있을 때만. */
function hasMenu(comment: BoardVisibleComment): boolean {
  return !comment.is_mine || comment.can_edit || comment.can_delete || comment.can_hide;
}

/** 본문 안 '@이름' 태그는 답글 머리 '@이름'과 같은 색으로 그린다(본문과 안 맞는 태그는 보통 글자). */
function CommentBody({ comment }: { comment: BoardVisibleComment }) {
  return <>{splitByMentions(comment.body, comment.mentions ?? []).map((part, index) => part.mention
    ? <Text key={index} style={styles.mention}>{part.text}</Text>
    : <Fragment key={index}>{part.text}</Fragment>)}</>;
}

function CommentItem({ comment, reply, onReply, onMenu, avatarOf }: CommentActions & { comment: BoardVisibleComment; reply: boolean }) {
  return <View style={[styles.item, reply && styles.reply]}>
    <BoardAvatar name={comment.author_name} source={avatarOf?.(comment.author_id)} />
    <View style={styles.content}>
      <View style={styles.head}>
        <Text style={styles.name} numberOfLines={1}>{comment.author_name}</Text>
        <Text style={styles.sub}>{BOARD_ROLE_LABELS[comment.author_role]} · {formatBoardTime(comment.created_at)}{comment.edited_at ? ' · 고침' : ''}</Text>
        {comment.hidden && <BoardChip label="숨긴 댓글" tone="hidden" />}
      </View>
      <Text style={[styles.body, comment.hidden && styles.bodyHidden]}>
        {!!comment.mention_name && <Text style={styles.mention}>@{comment.mention_name} </Text>}
        <CommentBody comment={comment} />
      </Text>
      {onReply && !comment.hidden && <Pressable accessibilityRole="button" accessibilityLabel={`${comment.author_name}님에게 답글 달기`}
        onPress={() => onReply(comment)} style={({ pressed }) => [styles.replyButton, pressed && styles.pressed]}>
        <Text style={styles.replyText}>답글</Text>
      </Pressable>}
    </View>
    {hasMenu(comment) ? <Pressable accessibilityRole="button" accessibilityLabel={`${comment.author_name}님 댓글 더 보기`} onPress={() => onMenu(comment)}
      style={({ pressed }) => [styles.dots, pressed && styles.pressed]}>
      <AppIcon name="ellipsis-horizontal" size={18} color={Colors.gray400} accessible={false} />
    </Pressable> : <View style={styles.dotsSpacer} />}
  </View>;
}

export function BoardComments({ threads, onReply, onMenu, avatarOf }: CommentActions & { threads: readonly BoardThread[] }) {
  return <View style={styles.list}>
    {threads.map((thread, index) => <View key={thread.id} style={index > 0 && styles.groupBorder}>
      {thread.state === 'visible'
        ? <CommentItem comment={thread} reply={false} onReply={onReply} onMenu={onMenu} avatarOf={avatarOf} />
        : <Text style={styles.gone}>{thread.state === 'deleted' ? '삭제된 댓글이에요' : '숨긴 댓글이에요'}</Text>}
      {thread.replies.map(reply => <CommentItem key={reply.id} comment={reply} reply onReply={onReply} onMenu={onMenu} avatarOf={avatarOf} />)}
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  list: { paddingVertical: 4 },
  groupBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  item: { flexDirection: 'row', gap: 10, paddingTop: 12, paddingBottom: 4, paddingLeft: 16, paddingRight: 4 },
  reply: { paddingLeft: 54, paddingTop: 6 },
  content: { flex: 1, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, minHeight: 28 },
  name: { flexShrink: 1, fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.gray700 },
  sub: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  body: { fontFamily: Fonts.wantedRegular, fontSize: 15, lineHeight: 22, color: Colors.black, marginTop: 1 },
  bodyHidden: { color: Colors.gray400 },
  mention: { fontFamily: Fonts.wantedSemiBold, color: Colors.action },
  replyButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, marginLeft: -8, marginVertical: -6 },
  replyText: { fontFamily: Fonts.wantedSemiBold, fontSize: 13, color: Colors.gray500 },
  dots: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginTop: -8, flexShrink: 0 },
  dotsSpacer: { width: 12 },
  gone: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray400, paddingTop: 16, paddingBottom: 10, paddingHorizontal: 16 },
  pressed: { opacity: 0.6 },
});
