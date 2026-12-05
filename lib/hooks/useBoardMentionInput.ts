/**
 * 댓글 입력칸의 '@이름' 부르기 상태(게시판 2차 설계 5-1): 고른 사람·커서·검색어·부를 사람 목록.
 * - 입력칸은 글(value)만 쓴다. 색은 입력칸 안에 넣지 않는다(한글 조합 중 커서가 튀지 않게).
 * - 사람을 고른 직후 커서를 한 번만 옮기고(selection), 다음 입력이나 커서 이동에서 바로 풀어 준다.
 *   iOS에서 selection을 계속 강제하면 한글 조합이 깨진다.
 * - 태그 위치는 입력 도중 따라가지 않고 보낼 때 한 번 계산한다(resolve).
 */
import { useCallback, useMemo, useState } from 'react';
import type { NativeSyntheticEvent, TextInputSelectionChangeEventData } from 'react-native';
import { useBoardMentionCandidates } from './useBoard';
import {
  activeMentionQuery, dropEditedDuplicates, insertMention, orderedPicks, resolveMentions, type MentionPick, type ResolvedMention,
} from '../board/mentions';
import { BOARD_MENTION_MAX, type BoardCommentMention, type BoardMentionCandidate } from '../types/board';
import type { BoardMentionPickerProps } from '../components/board/BoardMentionPicker';

type Selection = { start: number; end: number };

export interface BoardMentionInput {
  onChangeText: (next: string) => void;
  onSelectionChange: (event: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => void;
  /** 고른 직후 한 번만 값이 있다. */
  selection: Selection | undefined;
  /** 커서 앞이 '@검색어'일 때만 있다. */
  picker: BoardMentionPickerProps | null;
  /** 보낼 본문(trim한 것)에서 태그 위치를 계산한다. */
  resolve: (body: string) => ResolvedMention[];
  /** 고른 사람을 비우거나(보낸 뒤·그만둘 때) 고칠 댓글의 태그로 채운다. cursorAt은 입력칸에 넣은 글 길이. */
  reset: (mentions?: readonly BoardCommentMention[], cursorAt?: number) => void;
}

function picksOf(mentions: readonly BoardCommentMention[]): MentionPick[] {
  return mentions.flatMap(mention => (mention.user_id ? [{ userId: mention.user_id, name: mention.name }] : []));
}

export function useBoardMentionInput(postId: string, text: string, setText: (next: string) => void): BoardMentionInput {
  const [picked, setPicked] = useState<MentionPick[]>([]);
  const [cursor, setCursor] = useState(text.length);
  const [forced, setForced] = useState<Selection | undefined>(undefined);
  const [typedAt, setTypedAt] = useState(false);
  const candidates = useBoardMentionCandidates(postId, typedAt);
  const active = activeMentionQuery(text, cursor);
  // 지금 글에 남아 있는 태그만 '부른 사람'으로 센다(태그 글자를 지우면 다시 부를 수 있다).
  const tagged = useMemo(() => resolveMentions(text, picked), [text, picked]);

  const onChangeText = useCallback((next: string) => {
    setForced(undefined);
    if (next.includes('@')) setTypedAt(true);
    // 커서 이벤트보다 글 바뀜이 먼저 올 수 있다: 끝에서 쓰던 중이면 커서도 끝으로 본다.
    setCursor(current => (current >= text.length ? next.length : Math.min(current, next.length)));
    // 이름이 같은 사람을 여럿 불렀으면, 지금 건드린 '@이름' 자리의 사람을 뺀다(cursor는 바뀌기 전 커서).
    setPicked(current => dropEditedDuplicates(text, next, current, cursor) as MentionPick[]);
    setText(next);
  }, [text, cursor, setText]);

  const onSelectionChange = useCallback((event: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => {
    const { start, end } = event.nativeEvent.selection;
    setCursor(end);
    setForced(current => (current && (current.start !== start || current.end !== end) ? undefined : current));
  }, []);

  const pick = useCallback((person: BoardMentionCandidate) => {
    if (!active) return;
    const next = insertMention(text, { start: active.start, end: Math.min(cursor, text.length) }, person.name);
    setText(next.text);
    setCursor(next.cursor);
    setForced({ start: next.cursor, end: next.cursor });
    // 이름이 같은 사람끼리는 글 순서대로 둔다(같은 이름인데 태그가 지워진 사람은 뺀다).
    setPicked(current => orderedPicks(text, current, { userId: person.user_id, name: person.name }, active.start));
  }, [active, text, cursor, setText]);

  const resolve = useCallback((body: string) => resolveMentions(body, picked), [picked]);
  const reset = useCallback((mentions: readonly BoardCommentMention[] = [], cursorAt = 0) => {
    setPicked(picksOf(mentions));
    setCursor(cursorAt);
    setForced(undefined);
  }, []);

  const picker: BoardMentionPickerProps | null = active ? {
    candidates, query: active.query, pickedIds: tagged.map(item => item.user_id), limitReached: tagged.length >= BOARD_MENTION_MAX, onPick: pick,
  } : null;
  return { onChangeText, onSelectionChange, selection: forced, picker, resolve, reset };
}
