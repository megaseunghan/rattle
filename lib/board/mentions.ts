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

/**
 * 고른 사람의 '@이름' 자리를 찾는다(body는 이미 trim한 본문). 이름이 긴 사람부터 잡고, 이미 잡힌 범위와 겹치면 다음 자리로 간다.
 * 앞뒤가 빈칸(또는 글 처음·끝)인 자리를 먼저 고른다('@김민지' 안의 '@김민'보다 '@김민 '을). 못 찾은 사람은 뺀다.
 */
export function resolveMentions(body: string, picked: readonly MentionPick[]): ResolvedMention[] {
  const people = uniquePicks(picked).sort((a, b) => codePointLength(b.name) - codePointLength(a.name));
  const taken: { from: number; to: number }[] = [];
  const found: (ResolvedMention & { index: number })[] = [];
  for (const person of people) {
    const token = `@${person.name}`;
    const free = positionsOf(body, token).filter(index => taken.every(range => index + token.length <= range.from || index >= range.to));
    const bounded = free.find(index => isWhitespace(body[index - 1]) && isWhitespace(body[index + token.length]));
    const index = bounded ?? free[0];
    if (index === undefined) continue;
    taken.push({ from: index, to: index + token.length });
    found.push({ user_id: person.userId, name: person.name, start: codePointLength(body.slice(0, index)), index });
  }
  return found
    .sort((a, b) => a.start - b.start)
    .slice(0, BOARD_MENTION_MAX)
    .map(({ user_id, name, start }) => ({ user_id, name, start }));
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
