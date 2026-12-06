/**
 * S58 글 보기 (확정 시안 board-v2 · 2026-12-05): 글 머리 → (사장·점장) 확인 현황 → 본문·사진 → '확인했어요' → 댓글, 맨 아래 댓글 입력칸.
 * 열면 서버가 읽음으로 적는다. 볼 수 없는 글과 없는 글은 같은 안내를 보인다(서버가 구분해 주지 않는다).
 * 2차(2026-12-06): 댓글 '@이름' 부르기, 남의 글·댓글 신고하기, 쓰기가 막힌 계정은 입력칸 대신 한 줄 안내.
 */
import { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useBoardPhotoUrls, useBoardPost, useBoardWriteBlock } from '../../lib/hooks/useBoard';
import { useBoardMentionInput } from '../../lib/hooks/useBoardMentionInput';
import { useAvatarSources, type AvatarLookup } from '../../lib/hooks/useAvatars';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { getErrorMessage } from '../../lib/utils/error';
import { Button, EmptyState } from '../../lib/components/ui';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { AppIcon } from '../../lib/icons/AppIcon';
import {
  BoardAppBar, BoardAvatar, BoardCard, BoardChip, BoardKindChip, BoardMenuSheet, formatBoardDateTime, type BoardMenuItem,
} from '../../lib/components/board/boardUi';
import { BoardComments } from '../../lib/components/board/BoardComments';
import { BoardCommentBar, type BoardCommentMode } from '../../lib/components/board/BoardCommentBar';
import { BoardPhotoStrip } from '../../lib/components/board/BoardPhotos';
import { BoardReadersRow, BoardReadersSheet } from '../../lib/components/board/BoardReaders';
import { BoardMentionPicker } from '../../lib/components/board/BoardMentionPicker';
import { BoardReportSheet } from '../../lib/components/board/BoardReportSheet';
import { BOARD_AUDIENCE_LABELS, BOARD_ROLE_LABELS, type BoardPostDetail, type BoardVisibleComment } from '../../lib/types/board';

/** 글쓴이와 댓글·답글 쓴 사람(탈퇴해 ID가 없으면 빠지고 이름 첫 글자로 보인다). */
function authorIds(post: BoardPostDetail | null): (string | null)[] {
  if (!post) return [];
  const ids: (string | null)[] = [post.author_id];
  for (const thread of post.comments) {
    if (thread.state === 'visible') ids.push(thread.author_id);
    for (const reply of thread.replies) ids.push(reply.author_id);
  }
  return ids;
}

const EMPTY_PATHS: readonly string[] = [];
type Draft = { replyTo: BoardVisibleComment | null; editing: BoardVisibleComment | null };
const NO_DRAFT: Draft = { replyTo: null, editing: null };

function isNotFound(error: unknown): boolean {
  const message = (error as { message?: unknown } | null)?.message;
  return message === 'BOARD_POST_NOT_FOUND' || message === 'BOARD_ACCESS_DENIED';
}

function goBack() {
  if (router.canGoBack()) router.back(); else router.replace('/board');
}

/** ⋯ 메뉴 항목이 부르는 화면 동작. */
interface MenuActions {
  board: ReturnType<typeof useBoardPost>;
  /** 시트가 닫힌 뒤에 실행한다(iOS는 시트 위에 알림 창·새 시트를 못 띄운다). */
  afterMenu: (action: () => void) => void;
  run: (action: () => Promise<void>, failure: string, after?: () => void) => Promise<void>;
  startEdit: (comment: BoardVisibleComment) => void;
  report: (commentId: string | null) => void;
  /** 게시판 쓰기가 막힌 계정은 고치기를 보이지 않는다(다 적은 뒤에야 막히지 않게). 지우기·숨기기는 그대로 된다. */
  writeBlocked: boolean;
}

function confirmDelete(title: string, onConfirm: () => void) {
  Alert.alert(title, '지우면 되돌릴 수 없어요.', [{ text: '취소', style: 'cancel' }, { text: '지우기', style: 'destructive', onPress: onConfirm }]);
}
/** 남의 글·댓글이면 누구나 신고할 수 있다(고치기·숨기기·지우기 뒤). */
function reportItem(mine: boolean, commentId: string | null, { afterMenu, report }: MenuActions): BoardMenuItem[] {
  return mine ? [] : [{ key: 'report', label: '신고하기', onPress: () => afterMenu(() => report(commentId)) }];
}

function postMenu(current: BoardPostDetail, actions: MenuActions): BoardMenuItem[] {
  const { board, afterMenu, run, writeBlocked } = actions;
  return [
    ...(current.can_edit && !writeBlocked ? [{ key: 'edit', label: '고치기', onPress: () => afterMenu(() => router.push({ pathname: '/board/new', params: { id: current.id } } as never)) }] : []),
    ...(current.can_hide ? [{
      key: 'hide', label: current.hidden ? '되돌리기' : '숨기기',
      onPress: () => afterMenu(() => { void run(() => board.setHidden(!current.hidden), current.hidden ? '되돌리지 못했어요. 다시 시도해 주세요.' : '숨기지 못했어요. 다시 시도해 주세요.'); }),
    }] : []),
    ...(current.can_delete ? [{
      key: 'delete', label: '지우기', danger: true,
      onPress: () => afterMenu(() => confirmDelete('이 글을 지울까요?', () => { void run(board.remove, '지우지 못했어요. 다시 시도해 주세요.', goBack); })),
    }] : []),
    ...reportItem(current.is_mine, null, actions),
  ];
}

function commentMenu(comment: BoardVisibleComment, actions: MenuActions): BoardMenuItem[] {
  const { board, afterMenu, run, startEdit, writeBlocked } = actions;
  return [
    ...(comment.can_edit && !writeBlocked ? [{ key: 'edit', label: '고치기', onPress: () => afterMenu(() => startEdit(comment)) }] : []),
    ...(comment.can_hide ? [{
      key: 'hide', label: comment.hidden ? '되돌리기' : '숨기기',
      onPress: () => afterMenu(() => { void run(() => board.setCommentHidden(comment.id, !comment.hidden), comment.hidden ? '되돌리지 못했어요. 다시 시도해 주세요.' : '숨기지 못했어요. 다시 시도해 주세요.'); }),
    }] : []),
    ...(comment.can_delete ? [{
      key: 'delete', label: '지우기', danger: true,
      onPress: () => afterMenu(() => confirmDelete('이 댓글을 지울까요?', () => { void run(() => board.removeComment(comment.id), '지우지 못했어요. 다시 시도해 주세요.'); })),
    }] : []),
    ...reportItem(comment.is_mine, comment.id, actions),
  ];
}

export default function BoardPostScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const postId = typeof params.id === 'string' ? params.id : '';
  const { store } = useAuth();
  const insets = useSafeAreaInsets();
  const board = useBoardPost(postId);
  const { post } = board;
  const photoUrls = useBoardPhotoUrls(post ? post.photos.map(photo => photo.path) : EMPTY_PATHS);
  const avatarOf = useAvatarSources(authorIds(post));
  const input = useRef<TextInput>(null);
  /** 응답을 못 받아 다시 보낼 때 같은 댓글 ID를 쓴다(두 번 남지 않게). */
  const pending = useRef<{ id: string; signature: string } | null>(null);
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<Draft>(NO_DRAFT);
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [menu, setMenu] = useState<'post' | BoardVisibleComment | null>(null);
  const [readersOpen, setReadersOpen] = useState(false);
  /** 신고할 대상(commentId null = 글). */
  const [reporting, setReporting] = useState<{ commentId: string | null } | null>(null);
  const mention = useBoardMentionInput(postId, text, setText);
  const writeBlocked = useBoardWriteBlock().blocked;
  const canComment = !!post?.can_comment && !writeBlocked;
  // 적던 댓글이 있으면 나가기 전에 묻는다.
  const dirty = draft.editing ? text.trim() !== draft.editing.body : text.trim().length > 0;
  useConfirmLeave(dirty, { blockLeave: sending });

  async function run(action: () => Promise<void>, failure: string, after?: () => void) {
    if (busy) return;
    setBusy(true);
    try { await action(); after?.(); }
    catch (error) { Alert.alert(getErrorMessage(error, failure)); }
    finally { setBusy(false); }
  }
  /** 시트가 닫힌 뒤에 알림 창을 띄운다(iOS는 시트 위에 못 띄운다). */
  function afterMenu(action: () => void) {
    setMenu(null);
    setTimeout(action, Platform.OS === 'ios' ? 350 : 0);
  }
  function startEdit(comment: BoardVisibleComment) {
    const begin = () => {
      setDraft({ replyTo: null, editing: comment }); setText(comment.body); mention.reset(comment.mentions, comment.body.length);
      setTimeout(() => input.current?.focus(), 0);
    };
    // 고치던 그 댓글이면 그대로 둔다. 적던 글이 있으면 덮기 전에 묻는다.
    if (draft.editing?.id === comment.id) { input.current?.focus(); return; }
    if (!dirty) { begin(); return; }
    Alert.alert('적던 댓글을 지우고 고칠까요?', undefined, [{ text: '취소', style: 'cancel' }, { text: '고치기', onPress: begin }]);
  }
  function startReply(comment: BoardVisibleComment) {
    // 고치던 중이면 그 글이 답글로 올라가지 않게 비운다(바꾼 내용이 있으면 먼저 묻는다). 적던 새 댓글은 답글로 이어 쓴다.
    const begin = () => { if (draft.editing) clearText(); setDraft({ replyTo: comment, editing: null }); setTimeout(() => input.current?.focus(), 0); };
    if (!draft.editing || !dirty) { begin(); return; }
    Alert.alert('고치던 댓글을 그만두고 답글을 달까요?', undefined, [{ text: '취소', style: 'cancel' }, { text: '답글 달기', onPress: begin }]);
  }
  function clearText() { setText(''); mention.reset(); }
  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      // 태그 위치는 보낼 본문에서 한 번 계산한다(서버와 같은 글자 단위).
      const mentions = mention.resolve(body);
      if (draft.editing) await board.editComment(draft.editing.id, body, mentions);
      else {
        const signature = `${draft.replyTo?.id ?? ''}:${body}`;
        if (pending.current?.signature !== signature) pending.current = { id: randomUUID().toLowerCase(), signature };
        await board.addComment(pending.current.id, body, draft.replyTo?.id ?? null, mentions);
        pending.current = null;
      }
      clearText(); setDraft(NO_DRAFT);
    } catch (error) {
      Alert.alert(getErrorMessage(error, draft.editing ? '댓글을 고치지 못했어요. 다시 시도해 주세요.' : '댓글을 올리지 못했어요. 다시 시도해 주세요.'));
    } finally { setSending(false); }
  }
  async function onRefresh() {
    setRefreshing(true);
    try { await board.refetch(); } finally { setRefreshing(false); }
  }

  const mode: BoardCommentMode = draft.editing ? { type: 'edit' } : draft.replyTo ? { type: 'reply', name: draft.replyTo.author_name } : null;
  const actions: MenuActions = { board, afterMenu, run, startEdit, report: commentId => setReporting({ commentId }), writeBlocked };
  const menuItems = menu === 'post' ? (post ? postMenu(post, actions) : []) : menu ? commentMenu(menu, actions) : [];
  // 남의 글은 누구나 신고할 수 있어 메뉴 버튼을 늘 보인다.
  const hasPostMenu = !!post && (post.can_edit || post.can_hide || post.can_delete || !post.is_mine);

  let body: React.ReactNode;
  if (board.loading) {
    body = <SkeletonGroup label="글 불러오는 중" style={styles.skeleton}>
      <Skeleton width={56} height={22} radius={8} /><Skeleton width="80%" height={24} /><Skeleton width="45%" height={14} radius={6} />
      <Skeleton width="100%" height={16} /><Skeleton width="92%" height={16} /><Skeleton width="60%" height={16} />
    </SkeletonGroup>;
  } else if (board.error || !post) {
    body = isNotFound(board.error)
      ? <EmptyState icon="document-outline" illustration={null} title="볼 수 없는 글이에요" description="지웠거나, 볼 수 있는 사람이 바뀐 글이에요." ctaLabel="게시판으로" onCtaPress={goBack} />
      : <GrayNotice text="글을 불러오지 못했어요." action="다시 시도" onPress={() => { void board.refetch(); }} />;
  } else {
    body = <PostContent post={post} photoUrls={photoUrls} avatarOf={avatarOf} busy={busy} writeBlocked={writeBlocked}
      onReaders={() => setReadersOpen(true)}
      onRestore={() => { void run(() => board.setHidden(false), '되돌리지 못했어요. 다시 시도해 주세요.'); }}
      onConfirm={() => { void run(board.confirm, '확인을 남기지 못했어요. 다시 시도해 주세요.'); }}
      onReply={canComment ? startReply : undefined}
      onCommentMenu={comment => setMenu(comment)} />;
  }

  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <BoardAppBar trail={store?.name} title="게시판" onBack={goBack} onMenu={hasPostMenu ? () => setMenu('post') : undefined} />
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.scroll, !canComment && { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false} keyboardDismissMode="interactive"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void onRefresh(); }} tintColor={Colors.primary} />}>
        {body}
      </ScrollView>
      {/* 댓글이 막힌 글이어도 고치는 중이거나 적던 글이 있으면 입력칸을 남긴다(보이지 않는 글 때문에 이탈 확인이 뜨지 않게). */}
      {(canComment || !!draft.editing || text.trim().length > 0) && <BoardCommentBar ref={input} value={text} onChangeText={mention.onChangeText} mode={mode} sending={sending}
        bottomInset={insets.bottom} selection={mention.selection} onSelectionChange={mention.onSelectionChange}
        picker={mention.picker && <BoardMentionPicker {...mention.picker} />}
        onCancelMode={() => { if (draft.editing) clearText(); setDraft(NO_DRAFT); }} onSend={() => { void send(); }} />}
    </KeyboardAvoidingView>
    <BoardMenuSheet visible={menu !== null && menuItems.length > 0} items={menuItems} onClose={() => setMenu(null)} />
    {!!post?.readers && <BoardReadersSheet postId={post.id} visible={readersOpen} mustConfirm={post.must_confirm} onClose={() => setReadersOpen(false)} />}
    <BoardReportSheet visible={reporting !== null} onClose={() => setReporting(null)}
      onSubmit={(reason, detail) => board.report(reporting?.commentId ?? null, reason, detail)} />
  </SafeAreaView>;
}

interface PostContentProps {
  post: BoardPostDetail;
  photoUrls: Record<string, string>;
  avatarOf: AvatarLookup;
  busy: boolean;
  /** 운영자가 내 게시판 쓰기를 막았는지(댓글 입력칸 대신 한 줄 안내). */
  writeBlocked: boolean;
  onReaders: () => void;
  onRestore: () => void;
  onConfirm: () => void;
  onReply?: (comment: BoardVisibleComment) => void;
  onCommentMenu: (comment: BoardVisibleComment) => void;
}

function commentNotice(post: BoardPostDetail, writeBlocked: boolean): string | null {
  if (!post.can_comment) return post.hidden ? '숨긴 글에는 댓글을 달 수 없어요.' : '댓글을 허용하지 않은 공지예요.';
  return writeBlocked ? '게시판 글쓰기가 제한됐어요.' : null;
}

function PostContent({ post, photoUrls, avatarOf, busy, writeBlocked, onReaders, onRestore, onConfirm, onReply, onCommentMenu }: PostContentProps) {
  const mustConfirmDone = post.must_confirm && !!post.confirmed_at;
  const notice = commentNotice(post, writeBlocked);
  return <>
    <View style={styles.head}>
      <View style={styles.chips}>
        <BoardKindChip kind={post.kind} />
        {post.must_confirm && <BoardChip label="꼭 확인" tone="must" />}
        {post.is_pinned && <BoardChip label="고정" tone="line" />}
        {post.kind === 'notice' && post.audience !== 'all' && <BoardChip label={BOARD_AUDIENCE_LABELS[post.audience]} tone="line" />}
        {post.admin_only && <BoardChip label="사장·점장만" tone="line" />}
        {post.hidden && <BoardChip label="숨긴 글" tone="hidden" />}
      </View>
      <Text style={styles.title} accessibilityRole="header">{post.title}</Text>
      <View style={styles.who}>
        <BoardAvatar name={post.author_name} source={avatarOf(post.author_id)} />
        <Text style={styles.whoText} numberOfLines={1}>
          <Text style={styles.whoName}>{post.author_name}</Text> {BOARD_ROLE_LABELS[post.author_role]} · {formatBoardDateTime(post.created_at)}{post.edited_at ? ' · 고침' : ''}
        </Text>
      </View>
    </View>
    {post.readers && <BoardReadersRow count={post.readers} mustConfirm={post.must_confirm} onPress={onReaders} />}
    {post.hidden && <GrayNotice text="숨긴 글이에요. 글쓴이와 사장·점장만 볼 수 있어요." action={post.can_hide ? '되돌리기' : undefined} disabled={busy} onPress={onRestore} />}
    {!!post.body && <Text style={styles.body} selectable>{post.body}</Text>}
    <BoardPhotoStrip photos={post.photos} urls={photoUrls} />
    {post.needs_confirm && <Button label="확인했어요" onPress={onConfirm} loading={busy} />}
    {mustConfirmDone && <View style={styles.acked} accessible accessibilityLabel={`확인했어요, ${formatBoardDateTime(post.confirmed_at!)}`}>
      <AppIcon name="checkmark-circle" size={16} color={Colors.gray500} accessible={false} />
      <Text style={styles.ackedText}>확인했어요 · {formatBoardDateTime(post.confirmed_at!)}</Text>
    </View>}
    <View style={styles.comments}>
      <Text style={styles.commentsTitle} accessibilityRole="header">댓글 <Text style={styles.commentsCount}>{post.comment_count}</Text></Text>
      {post.comments.length > 0
        ? <BoardCard><BoardComments threads={post.comments} onReply={onReply} onMenu={onCommentMenu} avatarOf={avatarOf} /></BoardCard>
        : !notice && <Text style={styles.commentsNone}>첫 댓글을 남겨 보세요.</Text>}
      {notice && <Text style={styles.commentsNone}>{notice}</Text>}
    </View>
  </>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1 },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 4, paddingBottom: 24, gap: 12 },
  skeleton: { gap: 12, paddingHorizontal: 4, paddingTop: 8 },
  head: { paddingHorizontal: 4, paddingTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  title: { fontFamily: Fonts.wantedBold, fontSize: 22, lineHeight: 30, color: Colors.black, marginTop: 10 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  whoText: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500 },
  whoName: { fontFamily: Fonts.wantedSemiBold, color: Colors.gray700 },
  body: { fontFamily: Fonts.wantedRegular, fontSize: 16, lineHeight: 26, color: Colors.gray700, paddingHorizontal: 4 },
  acked: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingTop: 4 },
  ackedText: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  comments: { marginTop: 4 },
  commentsTitle: { fontFamily: Fonts.wantedBold, fontSize: 15, color: Colors.black, paddingHorizontal: 4, paddingTop: 4, paddingBottom: 10 },
  commentsCount: { fontFamily: Fonts.geistMedium, color: Colors.gray500 },
  commentsNone: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, paddingHorizontal: 4, paddingBottom: 8 },
});
