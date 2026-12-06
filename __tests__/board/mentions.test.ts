import {
  activeMentionQuery, filterMentionCandidates, insertMention, resolveMentions, splitByMentions,
} from '../../lib/board/mentions';
import type { BoardCommentMention, BoardMentionCandidate } from '../../lib/types/board';

const pick = (userId: string, name: string) => ({ userId, name });

describe('activeMentionQuery — 커서 바로 앞의 @검색어', () => {
  test('글 처음이나 빈칸 뒤의 @부터 커서까지를 검색어로 돌려준다', () => {
    // Arrange
    const text = '안녕 @김민';
    // Act
    const query = activeMentionQuery(text, text.length);
    // Assert
    expect(query).toEqual({ start: 3, query: '김민' });
    expect(activeMentionQuery('@', 1)).toEqual({ start: 0, query: '' });
  });

  test('글자 뒤에 바로 붙은 @(메일 주소 등)·빈칸이 낀 검색어·커서가 다른 곳이면 없다', () => {
    expect(activeMentionQuery('mail@kim', 8)).toBeNull();
    expect(activeMentionQuery('@김 민', 4)).toBeNull();
    expect(activeMentionQuery('@김민 안녕', 6)).toBeNull();
  });

  test('검색어는 20자까지만 본다', () => {
    const long = `@${'가'.repeat(21)}`;
    expect(activeMentionQuery(long, long.length)).toBeNull();
    const ok = `@${'가'.repeat(20)}`;
    expect(activeMentionQuery(ok, ok.length)).toEqual({ start: 0, query: '가'.repeat(20) });
  });

  test('글 중간에 커서가 있어도 커서 앞까지만 본다(줄바꿈 뒤 @도 된다)', () => {
    const text = '첫 줄\n@박 그리고';
    expect(activeMentionQuery(text, 6)).toEqual({ start: 4, query: '박' });
  });

  test('이모지 뒤에서도 @ 위치를 글 인덱스(UTF-16)로 돌려준다', () => {
    const text = '😀 @김';
    expect(activeMentionQuery(text, text.length)).toEqual({ start: 3, query: '김' });
  });
});

describe('insertMention — @검색어를 @이름 으로 바꾼다', () => {
  test('끝에서 고르면 뒤에 빈칸을 붙이고 커서를 그 뒤로 옮긴다', () => {
    const result = insertMention('안녕 @김', { start: 3, end: 5 }, '김민지');
    expect(result).toEqual({ text: '안녕 @김민지 ', cursor: 8 });
  });

  test('글 중간에서 고르면 뒷글은 그대로 두고, 뒤가 이미 빈칸이면 빈칸을 더 넣지 않는다', () => {
    const middle = insertMention('@김 고마워요', { start: 0, end: 2 }, '김민');
    expect(middle).toEqual({ text: '@김민 고마워요', cursor: 4 });
    const glued = insertMention('@김고마워요', { start: 0, end: 2 }, '김민');
    expect(glued).toEqual({ text: '@김민 고마워요', cursor: 4 });
  });
});

describe('resolveMentions — 보낼 때 한 번 태그 위치를 계산한다', () => {
  test('본문 안 @이름 자리를 글자(코드 포인트) 단위로 돌려준다', () => {
    const result = resolveMentions('@김민 확인 부탁해요', [pick('u1', '김민')]);
    expect(result).toEqual([{ user_id: 'u1', name: '김민', start: 0 }]);
  });

  test('이모지 앞뒤에서도 코드 포인트 위치다(UTF-16 위치가 아니다)', () => {
    // '😀'는 JS에서 두 칸이지만 서버(Postgres)에서는 한 글자다.
    const body = '😀😀 @김민 그리고 @박';
    const result = resolveMentions(body, [pick('u1', '김민'), pick('u2', '박')]);
    expect(result).toEqual([{ user_id: 'u1', name: '김민', start: 3 }, { user_id: 'u2', name: '박', start: 11 }]);
    expect(Array.from(body).slice(3, 6).join('')).toBe('@김민');
  });

  test('이름이 겹치면(김민·김민지) 긴 이름부터 자리를 잡고 짧은 이름은 다음 자리로 간다', () => {
    const body = '@김민지 @김민 둘 다 봐 주세요';
    const result = resolveMentions(body, [pick('u1', '김민'), pick('u2', '김민지')]);
    expect(result).toEqual([{ user_id: 'u2', name: '김민지', start: 0 }, { user_id: 'u1', name: '김민', start: 5 }]);
  });

  test('짧은 이름만 골랐으면 긴 이름 안보다 이름이 끝나는 자리를 먼저 잡는다', () => {
    const body = '@김민지 말고 @김민 님';
    expect(resolveMentions(body, [pick('u1', '김민')])).toEqual([{ user_id: 'u1', name: '김민', start: 8 }]);
  });

  test('겹치는 자리밖에 없으면 그 사람은 뺀다', () => {
    expect(resolveMentions('@김민지', [pick('u1', '김민'), pick('u2', '김민지')])).toEqual([{ user_id: 'u2', name: '김민지', start: 0 }]);
  });

  test('같은 사람은 한 번만(첫 자리), 같은 사람을 두 번 골라도 한 번이다', () => {
    const body = '@김민 그리고 또 @김민';
    expect(resolveMentions(body, [pick('u1', '김민'), pick('u1', '김민')])).toEqual([{ user_id: 'u1', name: '김민', start: 0 }]);
  });

  test('지운 태그(본문에 @이름이 없는 사람)는 뺀다', () => {
    expect(resolveMentions('고마워요', [pick('u1', '김민')])).toEqual([]);
    expect(resolveMentions('김민 고마워요', [pick('u1', '김민')])).toEqual([]);
  });

  test('10명까지만 돌려주고 시작 위치 순으로 정렬한다', () => {
    const people = Array.from({ length: 11 }, (_, index) => pick(`u${index}`, `사람${String.fromCharCode(0xac00 + index)}`));
    const body = [...people].reverse().map(person => `@${person.name}`).join(' ');
    const result = resolveMentions(body, people);
    expect(result).toHaveLength(10);
    expect(result.map(item => item.start)).toEqual([...result.map(item => item.start)].sort((a, b) => a - b));
    expect(result[0].start).toBe(0);
  });
});

describe('splitByMentions — 본문을 태그 조각과 나머지로 나눈다', () => {
  const mention = (start: number, name: string, userId: string | null = 'u'): BoardCommentMention => ({ user_id: userId, name, start });

  test('태그 자리는 mention 조각, 나머지는 보통 조각이다', () => {
    expect(splitByMentions('안녕 @김민 고마워요', [mention(3, '김민')])).toEqual([
      { text: '안녕 ', mention: false }, { text: '@김민', mention: true }, { text: ' 고마워요', mention: false },
    ]);
  });

  test('이모지가 앞에 있어도 코드 포인트 위치로 자른다', () => {
    expect(splitByMentions('😀@김민😀', [mention(1, '김민')])).toEqual([
      { text: '😀', mention: false }, { text: '@김민', mention: true }, { text: '😀', mention: false },
    ]);
  });

  test('본문과 맞지 않거나 겹치거나 범위를 벗어난 태그는 무시한다', () => {
    const body = '@김민 @박';
    expect(splitByMentions(body, [mention(1, '김민'), mention(0, '김민'), mention(0, '김'), mention(4, '박'), mention(4, '박하사탕'), mention(-1, '김민')])).toEqual([
      { text: '@김민', mention: true }, { text: ' ', mention: false }, { text: '@박', mention: true },
    ]);
  });

  test('탈퇴한 사람(user_id 없음)도 이름 자리는 태그로 그린다', () => {
    expect(splitByMentions('@탈퇴한 사용자 확인', [mention(0, '탈퇴한 사용자', null)])).toEqual([
      { text: '@탈퇴한 사용자', mention: true }, { text: ' 확인', mention: false },
    ]);
  });

  test('태그가 없으면 본문 한 조각이다', () => {
    expect(splitByMentions('그냥 댓글', [])).toEqual([{ text: '그냥 댓글', mention: false }]);
  });
});

describe('filterMentionCandidates — 사람 고르기 목록 좁히기', () => {
  const people: BoardMentionCandidate[] = [
    { user_id: 'u1', name: '김민', role: 'employee' },
    { user_id: 'u2', name: '박김민', role: 'manager' },
    { user_id: 'u3', name: '김민지', role: 'part_timer' },
    { user_id: 'u4', name: '이수', role: 'owner' },
  ];

  test('검색어가 든 이름만 남기고 앞에서 맞는 이름을 먼저 둔다', () => {
    expect(filterMentionCandidates(people, '김민', []).map(person => person.user_id)).toEqual(['u1', 'u3', 'u2']);
  });

  test('이미 고른 사람은 뺀다', () => {
    expect(filterMentionCandidates(people, '', ['u1', 'u4']).map(person => person.user_id)).toEqual(['u2', 'u3']);
  });
});

describe('이름이 같은 사람 태그 추적', () => {
  const a = { userId: 'a', name: '김민지' };
  const b = { userId: 'b', name: '김민지' };
  const { dropEditedDuplicates, orderedPicks } = jest.requireActual('../../lib/board/mentions') as typeof import('../../lib/board/mentions');

  test('이름이 겹치지 않으면 고른 사람을 그대로 둔다(같은 배열)', () => {
    const picked = [a, { userId: 'c', name: '박' }];
    expect(dropEditedDuplicates('@김민지 @박 ', '@김민 @박 ', picked, 4)).toBe(picked);
  });

  test('이름이 같은 두 사람 중 건드린 자리의 사람만 뺀다', () => {
    expect(dropEditedDuplicates('@김민지 @김민지 ', '@김민 @김민지 ', [a, b], 4)).toEqual([b]);
    expect(dropEditedDuplicates('@김민지 @김민지 ', '@김민지 @김민 ', [a, b], 9)).toEqual([a]);
  });

  test('태그 바로 뒤에 글자를 붙이거나 태그 밖을 고치면 아무도 빼지 않는다', () => {
    const picked = [a, b];
    expect(dropEditedDuplicates('@김민지 @김민지 ', '@김민지 @김민지 안녕', picked, 10)).toBe(picked);
    expect(dropEditedDuplicates('@김민지 @김민지 ', '@김민지님 @김민지 ', picked, 4)).toBe(picked);
  });

  test('새로 고른 사람은 같은 이름끼리 글 순서에 맞는 자리에 넣고, 태그가 지워진 같은 이름 사람은 뺀다', () => {
    expect(orderedPicks('@김민지 ', [a], b, 5).map(item => item.userId)).toEqual(['a', 'b']);
    expect(orderedPicks('안녕 @김민지 ', [a], b, 0).map(item => item.userId)).toEqual(['b', 'a']);
    expect(orderedPicks('안녕 ', [a], b, 3).map(item => item.userId)).toEqual(['b']);
  });
});
