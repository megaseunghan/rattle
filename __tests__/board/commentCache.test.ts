import { withCommentHidden, withCommentRemoved, withEditedComment, withNewComment } from '../../lib/board/commentCache';
import type { BoardPostDetail, BoardVisibleComment } from '../../lib/types/board';

const comment = (id: string, extra: Partial<BoardVisibleComment> = {}): BoardVisibleComment => ({
  id, state: 'visible', author_id: `a-${id}`, author_name: `이름${id}`, author_role: 'employee', body: `본문${id}`, mention_name: null,
  created_at: '2026-12-05T10:00:00Z', edited_at: null, hidden: false, is_mine: false, can_edit: false, can_delete: false, can_hide: false, ...extra,
});
const post = (extra: Partial<BoardPostDetail> = {}): BoardPostDetail => ({
  id: 'p1', author_name: '사장님', is_mine: false, role: 'employee', comment_count: 3,
  comments: [{ ...comment('t1'), replies: [comment('r1')] }, { ...comment('t2', { is_mine: true, author_name: '박직원' }), replies: [] }],
  ...extra,
} as BoardPostDetail);
const added = { body: '새 댓글', authorId: 'me', createdAt: '2026-12-05T11:00:00Z' };

test('새 댓글은 맨 아래 묶음으로 붙고 댓글 수가 늘며, 이름은 내가 쓴 댓글에서 빌려 온다', () => {
  const next = withNewComment(post(), { id: 'c9', replyTo: null, ...added });
  expect(next.comment_count).toBe(4);
  expect(next.comments.at(-1)).toEqual(expect.objectContaining({ id: 'c9', state: 'visible', body: '새 댓글', author_name: '박직원', is_mine: true, can_edit: true, can_hide: false, replies: [] }));
});

test('답글의 답글은 같은 묶음 끝에 @이름과 함께 붙는다(서버와 같은 자리)', () => {
  const next = withNewComment(post(), { id: 'c9', replyTo: 'r1', ...added });
  const thread = next.comments[0];
  expect(thread.replies.map(item => item.id)).toEqual(['r1', 'c9']);
  expect(thread.replies[1].mention_name).toBe('이름r1');
  const direct = withNewComment(post(), { id: 'c8', replyTo: 't1', ...added });
  expect(direct.comments[0].replies[1].mention_name).toBeNull();
});

test('이미 있는 댓글이거나 답할 댓글이 없으면 그대로 둔다(다시 받은 값을 기다린다)', () => {
  const base = post();
  expect(withNewComment(base, { id: 'r1', replyTo: null, ...added })).toBe(base);
  expect(withNewComment(base, { id: 'c9', replyTo: 'gone', ...added })).toBe(base);
});

test('내 글·댓글이 없으면 이름은 잠깐 "나"로 보이고, 사장·점장이면 숨기기도 할 수 있다', () => {
  const next = withNewComment(post({ comments: [], comment_count: 0, role: 'manager' }), { id: 'c1', replyTo: null, ...added });
  expect(next.comments[0]).toEqual(expect.objectContaining({ author_name: '나', author_role: 'manager', can_hide: true }));
});

test('고치기·숨기기·지우기를 화면 값에 먼저 반영한다', () => {
  expect(withEditedComment(post(), 'r1', '고친 글', '2026-12-05T12:00:00Z').comments[0].replies[0]).toEqual(expect.objectContaining({ body: '고친 글', edited_at: '2026-12-05T12:00:00Z' }));
  const hidden = withCommentHidden(post(), 't2', true);
  expect(hidden.comments[1]).toEqual(expect.objectContaining({ hidden: true }));
  expect(hidden.comment_count).toBe(2);
  expect(withCommentHidden(hidden, 't2', true)).toBe(hidden);
  // 답글이 달린 맨 위 댓글은 자리만 남고, 답글이 없는 댓글은 빠진다.
  const removedThread = withCommentRemoved(post(), 't1');
  expect(removedThread.comments[0]).toEqual({ id: 't1', state: 'deleted', created_at: '2026-12-05T10:00:00Z', replies: [expect.objectContaining({ id: 'r1' })] });
  expect(removedThread.comment_count).toBe(2);
  expect(withCommentRemoved(post(), 't2').comments.map(thread => thread.id)).toEqual(['t1']);
  const removedReply = withCommentRemoved(post(), 'r1');
  expect(removedReply.comments[0].replies).toEqual([]);
  // 숨긴 댓글은 이미 수에서 빠져 있다.
  expect(withCommentRemoved(hidden, 't2').comment_count).toBe(2);
});

test('자리만 남은 댓글의 마지막 답글을 지우면 그 자리도 없어진다', () => {
  const base = post({ comments: [{ id: 't0', state: 'deleted', created_at: '2026-12-05T09:00:00Z', replies: [comment('r0')] }], comment_count: 1 });
  expect(withCommentRemoved(base, 'r0').comments).toEqual([]);
});

test('댓글 묶음이 없는 응답이면 건드리지 않는다', () => {
  const odd = { id: 'p1', comment_count: 0 } as unknown as BoardPostDetail;
  expect(withNewComment(odd, { id: 'c1', replyTo: null, ...added })).toBe(odd);
  expect(withCommentRemoved(odd, 'c1')).toBe(odd);
});

test('새 댓글·답글에 태그를 먼저 넣는다(다시 받기 전에도 본문에 색이 보이게). 태그가 없으면 빈 목록이다', () => {
  // Arrange
  const mentions = [{ user_id: 'u1', name: '김민', start: 0 }];
  // Act
  const withTags = withNewComment(post(), { id: 'c9', replyTo: null, ...added, body: '@김민 봐 주세요', mentions });
  const reply = withNewComment(post(), { id: 'c8', replyTo: 'r1', ...added, mentions });
  const plain = withNewComment(post(), { id: 'c7', replyTo: null, ...added });
  // Assert
  expect(withTags.comments.at(-1)).toEqual(expect.objectContaining({ id: 'c9', mentions }));
  expect(reply.comments[0].replies.at(-1)).toEqual(expect.objectContaining({ id: 'c8', mentions }));
  expect(plain.comments.at(-1)).toEqual(expect.objectContaining({ id: 'c7', mentions: [] }));
});

test('고친 댓글의 태그를 새 태그로 바꾸고, 태그를 넘기지 않으면 예전 태그를 그대로 둔다', () => {
  const tagged = post({ comments: [{ ...comment('t1', { mentions: [{ user_id: 'u1', name: '김민', start: 0 }] }), replies: [] }] });
  const next = [{ user_id: 'u2', name: '박', start: 3 }];
  expect(withEditedComment(tagged, 't1', '고침 @박', '2026-12-05T12:00:00Z', next).comments[0]).toEqual(expect.objectContaining({ body: '고침 @박', mentions: next }));
  expect(withEditedComment(tagged, 't1', '고침', '2026-12-05T12:00:00Z', []).comments[0]).toEqual(expect.objectContaining({ mentions: [] }));
  expect(withEditedComment(tagged, 't1', '고침', '2026-12-05T12:00:00Z').comments[0]).toEqual(expect.objectContaining({ mentions: [{ user_id: 'u1', name: '김민', start: 0 }] }));
});
