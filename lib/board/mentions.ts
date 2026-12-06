/**
 * 댓글 '@이름' 태그 순수 함수(게시판 2차 설계 5-1).
 * - 입력 중에는 커서 앞 '@검색어'만 본다(activeMentionQuery·insertMention, 위치는 JS 글 인덱스 = UTF-16).
 * - 태그 위치는 보낼 때 한 번 계산한다(resolveMentions). 서버(Postgres)는 글자를 코드 포인트로 세므로 보내는 start도 코드 포인트다.
 * - 그릴 때는 서버가 준 태그를 본문과 맞춰 보고 맞는 것만 색 조각으로 나눈다(splitByMentions).
 */
import { BOARD_MENTION_MAX, type BoardCommentMention, type BoardMentionCandidate } from '../types/board';

export interface MentionQuery {
  /** '@'의 글 인덱스(UTF-16). */
  start: number;
  query: string;
}
/** 사람 고르기에서 고른 사람. */
export interface MentionPick {
  userId: string;
  name: string;
}
export interface ResolvedMention {
  user_id: string;
  name: string;
  /** 본문에서 '@'의 코드 포인트 위치. */
  start: number;
}
export interface MentionPart {
  text: string;
  mention: boolean;
}

/** 검색어로 보는 최대 글자 수. */
const QUERY_MAX = 20;
const ACTIVE_QUERY = new RegExp(`(?:^|\\s)@([^\\s@]{0,${QUERY_MAX}})$`, 'u');

function codePointLength(text: string): number {
  return Array.from(text).length;
}

/** 커서 바로 앞이 (글 처음 또는 빈칸 뒤) '@검색어'면 그 '@' 위치와 검색어. */
export function activeMentionQuery(text: string, cursor: number): MentionQuery | null {
  const before = text.slice(0, Math.max(0, Math.min(cursor, text.length)));
  const match = ACTIVE_QUERY.exec(before);
  if (!match) return null;
  const query = match[1];
  return { start: before.length - query.length - 1, query };
}

/** text의 [start, end) '@검색어'를 '@이름 '으로 바꾼다. 뒤가 이미 빈칸이면 빈칸을 더 넣지 않고 그 뒤로 커서를 둔다. */
export function insertMention(text: string, range: { start: number; end: number }, name: string): { text: string; cursor: number } {
  const before = text.slice(0, range.start);
  const after = text.slice(range.end);
  const token = `@${name}`;
  const spaced = after.startsWith(' ') ? token : `${token} `;
  return { text: `${before}${spaced}${after}`, cursor: before.length + token.length + 1 };
}

function isWhitespace(char: string | undefined): boolean {
  return char === undefined || /\s/u.test(char);
}

/** token이 나오는 모든 자리(UTF-16). */
function positionsOf(body: string, token: string): number[] {
  const found: number[] = [];
  for (let index = body.indexOf(token); index >= 0; index = body.indexOf(token, index + 1)) found.push(index);
  return found;
}

function uniquePicks(picked: readonly MentionPick[]): MentionPick[] {
  const seen = new Set<string>();
  return picked.filter(person => {
    if (!person.userId || !person.name || seen.has(person.userId)) return false;
    seen.add(person.userId);
    return true;
  });
}

interface LocatedMention extends ResolvedMention {
  /** '@'의 글 인덱스(UTF-16)와 '@이름' 길이. */
  index: number;
  length: number;
}

/**
 * 고른 사람의 '@이름' 자리를 찾는다(body는 이미 trim한 본문). 이름이 긴 사람부터 잡고, 이미 잡힌 범위와 겹치면 다음 자리로 간다.
 * 앞뒤가 빈칸(또는 글 처음·끝)인 자리를 먼저 고른다('@김민지' 안의 '@김민'보다 '@김민 '을). 못 찾은 사람은 뺀다.
 * 이름이 같은 사람은 picked 순서대로 앞자리부터 가져간다 — 그래서 picked는 같은 이름끼리 글 순서를 지켜야 한다(orderedPicks).
 */
function locateMentions(body: string, picked: readonly MentionPick[]): LocatedMention[] {
  const people = uniquePicks(picked).sort((a, b) => codePointLength(b.name) - codePointLength(a.name));
  const taken: { from: number; to: number }[] = [];
  const found: LocatedMention[] = [];
  for (const person of people) {
    const token = `@${person.name}`;
    const free = positionsOf(body, token).filter(index => taken.every(range => index + token.length <= range.from || index >= range.to));
    const bounded = free.find(index => isWhitespace(body[index - 1]) && isWhitespace(body[index + token.length]));
    const index = bounded ?? free[0];
    if (index === undefined) continue;
    taken.push({ from: index, to: index + token.length });
    found.push({ user_id: person.userId, name: person.name, start: codePointLength(body.slice(0, index)), index, length: token.length });
  }
  return found.sort((a, b) => a.start - b.start);
}

export function resolveMentions(body: string, picked: readonly MentionPick[]): ResolvedMention[] {
  return locateMentions(body, picked).slice(0, BOARD_MENTION_MAX).map(({ user_id, name, start }) => ({ user_id, name, start }));
}

/** prev → next에서 바뀐 prev 쪽 구간 [from, to). 지운 경우 커서(지우기 전 선택 끝)가 맞으면 그 자리를 믿는다(같은 글이 되풀이될 때 어느 쪽을 지웠는지 가리려고). */
function changedRange(prev: string, next: string, cursor: number | undefined): [number, number] {
  const removed = prev.length - next.length;
  if (removed > 0 && cursor !== undefined && cursor >= removed && cursor <= prev.length
    && prev.slice(0, cursor - removed) + prev.slice(cursor) === next) return [cursor - removed, cursor];
  const max = Math.min(prev.length, next.length);
  let from = 0;
  while (from < max && prev[from] === next[from]) from += 1;
  let tail = 0;
  while (tail < max - from && prev[prev.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1;
  return [from, prev.length - tail];
}

/**
 * 이름이 같은 사람을 여럿 불렀을 때만: 글이 바뀌며 건드린 '@이름' 자리의 사람을 고른 사람에서 뺀다.
 * (이름이 같으면 남은 '@이름'이 누구 것인지 글만으로는 알 수 없어, 지운 자리의 사람을 그때 빼 둔다.) 바뀐 것이 없으면 같은 배열을 돌려준다.
 */
export function dropEditedDuplicates(prev: string, next: string, picked: readonly MentionPick[], cursor?: number): readonly MentionPick[] {
  const counts = new Map<string, number>();
  for (const person of picked) counts.set(person.name, (counts.get(person.name) ?? 0) + 1);
  if (prev === next || ![...counts.values()].some(count => count > 1)) return picked;
  const [from, to] = changedRange(prev, next, cursor);
  const touched = (mention: LocatedMention) => (from === to
    ? from > mention.index && from < mention.index + mention.length
    : mention.index < to && mention.index + mention.length > from);
  const dropped = new Set(locateMentions(prev, picked)
    .filter(mention => (counts.get(mention.name) ?? 0) > 1 && touched(mention)).map(mention => mention.user_id));
  return dropped.size ? picked.filter(person => !dropped.has(person.userId)) : picked;
}

/**
 * 새로 고른 사람을 넣은 고른 사람 목록. 이름이 같은 사람끼리는 글에 나오는 순서를 지킨다(at = 새 '@'의 글 인덱스).
 * 같은 이름인데 지금 글에 태그가 남아 있지 않은 사람은 뺀다(그 사람이 새 '@이름' 자리를 가져가지 않게).
 */
export function orderedPicks(text: string, picked: readonly MentionPick[], person: MentionPick, at: number): MentionPick[] {
  const located = new Map(locateMentions(text, picked).map(mention => [mention.user_id, mention.index]));
  const others = picked.filter(item => item.userId !== person.userId && item.name !== person.name);
  const twins = picked.filter(item => item.userId !== person.userId && item.name === person.name && located.has(item.userId));
  const before = twins.filter(item => (located.get(item.userId) ?? 0) < at);
  return [...others, ...before, person, ...twins.filter(item => !before.includes(item))];
}

/** 본문을 태그 조각과 보통 조각으로 나눈다(코드 포인트 기준). 본문과 맞지 않거나 겹치는 태그는 무시한다. */
export function splitByMentions(body: string, mentions: readonly BoardCommentMention[]): MentionPart[] {
  const chars = Array.from(body);
  const sorted = mentions
    .filter(mention => Number.isInteger(mention.start) && mention.start >= 0 && !!mention.name)
    .sort((a, b) => a.start - b.start);
  const parts: MentionPart[] = [];
  let position = 0;
  for (const mention of sorted) {
    const token = `@${mention.name}`;
    const end = mention.start + codePointLength(token);
    if (mention.start < position || end > chars.length || chars.slice(mention.start, end).join('') !== token) continue;
    if (mention.start > position) parts.push({ text: chars.slice(position, mention.start).join(''), mention: false });
    parts.push({ text: token, mention: true });
    position = end;
  }
  if (position < chars.length) parts.push({ text: chars.slice(position).join(''), mention: false });
  return parts;
}

/** 검색어가 든 이름만 남기고(앞에서 맞는 이름 먼저) 이미 고른 사람은 뺀다. 그 밖의 순서는 서버 순서(이름순) 그대로. */
export function filterMentionCandidates(
  candidates: readonly BoardMentionCandidate[], query: string, excludeIds: readonly string[],
): BoardMentionCandidate[] {
  const needle = query.trim().toLowerCase();
  const excluded = new Set(excludeIds);
  const matches = candidates.filter(person => !excluded.has(person.user_id) && person.name.toLowerCase().includes(needle));
  const prefix = matches.filter(person => person.name.toLowerCase().startsWith(needle));
  return [...prefix, ...matches.filter(person => !person.name.toLowerCase().startsWith(needle))];
}
