import { useState } from 'react';
import { act, renderHook } from '@testing-library/react-native';
import { useBoardMentionInput } from '../../lib/hooks/useBoardMentionInput';

const mockCandidates = jest.fn();
jest.mock('../../lib/hooks/useBoard', () => ({ useBoardMentionCandidates: (...args: unknown[]) => mockCandidates(...args) }));

const people = [{ user_id: 'u1', name: '김민', role: 'employee' }, { user_id: 'u2', name: '박', role: 'manager' }];
const selectionEvent = (at: number) => ({ nativeEvent: { selection: { start: at, end: at } } }) as never;

function setup(initial = '') {
  return renderHook(() => {
    const [text, setText] = useState(initial);
    return { text, mention: useBoardMentionInput('p1', text, setText) };
  });
}

beforeEach(() => { jest.clearAllMocks(); mockCandidates.mockReturnValue(people); });

test('@를 치기 전에는 사람 목록을 받지 않고, 처음 @를 친 뒤부터 받는다', () => {
  // Arrange
  const { result } = setup();
  expect(mockCandidates).toHaveBeenLastCalledWith('p1', false);
  // Act
  act(() => { result.current.mention.onChangeText('안녕 @'); });
  // Assert
  expect(mockCandidates).toHaveBeenLastCalledWith('p1', true);
  expect(result.current.mention.picker).toEqual(expect.objectContaining({ query: '', pickedIds: [], limitReached: false }));
});

test('사람을 고르면 @검색어를 @이름 으로 바꾸고 커서를 한 번만 그 뒤로 옮긴 다음, 다음 입력에서 풀어 준다', () => {
  const { result } = setup();
  act(() => { result.current.mention.onChangeText('@김'); });
  act(() => { result.current.mention.picker!.onPick(people[0] as never); });
  expect(result.current.text).toBe('@김민 ');
  expect(result.current.mention.selection).toEqual({ start: 4, end: 4 });
  expect(result.current.mention.picker).toBeNull();
  // 한글을 이어 치면 커서 강제를 바로 푼다(조합이 깨지지 않게).
  act(() => { result.current.mention.onChangeText('@김민 ㅎ'); });
  expect(result.current.mention.selection).toBeUndefined();
  expect(result.current.mention.resolve('@김민 ㅎ')).toEqual([{ user_id: 'u1', name: '김민', start: 0 }]);
});

test('커서를 다른 곳으로 옮기면 강제한 커서를 푼다', () => {
  const { result } = setup();
  act(() => { result.current.mention.onChangeText('@박'); });
  act(() => { result.current.mention.picker!.onPick(people[1] as never); });
  act(() => { result.current.mention.onSelectionChange(selectionEvent(3)); });
  expect(result.current.mention.selection).toEqual({ start: 3, end: 3 });
  act(() => { result.current.mention.onSelectionChange(selectionEvent(0)); });
  expect(result.current.mention.selection).toBeUndefined();
});

test('글 중간에서 고르면 뒷글은 그대로 둔다', () => {
  const { result } = setup('고마워요');
  act(() => { result.current.mention.onSelectionChange(selectionEvent(0)); });
  act(() => { result.current.mention.onChangeText('@고마워요'); });
  act(() => { result.current.mention.onSelectionChange(selectionEvent(1)); });
  expect(result.current.mention.picker?.query).toBe('');
  act(() => { result.current.mention.picker!.onPick(people[1] as never); });
  expect(result.current.text).toBe('@박 고마워요');
});

test('이미 부른 사람은 목록에서 빠지고, 태그 글자를 지우면 다시 부를 수 있다', () => {
  const { result } = setup();
  act(() => { result.current.mention.onChangeText('@김'); });
  act(() => { result.current.mention.picker!.onPick(people[0] as never); });
  act(() => { result.current.mention.onChangeText('@김민 @'); });
  expect(result.current.mention.picker?.pickedIds).toEqual(['u1']);
  act(() => { result.current.mention.onChangeText('@'); });
  expect(result.current.mention.picker?.pickedIds).toEqual([]);
});

test('10명을 부르면 목록 대신 안내를 띄우게 한다', () => {
  const many = Array.from({ length: 10 }, (_, index) => ({ user_id: `u${index}`, name: `사람${index}`, role: 'employee' }));
  mockCandidates.mockReturnValue(many);
  const { result } = setup();
  for (const person of many) {
    act(() => { result.current.mention.onChangeText(`${result.current.text}@`); });
    act(() => { result.current.mention.picker!.onPick(person as never); });
  }
  act(() => { result.current.mention.onChangeText(`${result.current.text}@`); });
  expect(result.current.mention.picker?.limitReached).toBe(true);
});

test('고치기를 시작하면 그 댓글의 태그(탈퇴한 사람 제외)를 고른 사람으로 넣고, 비우면 모두 뺀다', () => {
  const { result } = setup();
  act(() => {
    result.current.mention.reset([{ user_id: 'u1', name: '김민', start: 0 }, { user_id: null, name: '탈퇴한 사용자', start: 4 }], 20);
  });
  expect(result.current.mention.resolve('@김민 @탈퇴한 사용자')).toEqual([{ user_id: 'u1', name: '김민', start: 0 }]);
  act(() => { result.current.mention.reset(); });
  expect(result.current.mention.resolve('@김민')).toEqual([]);
});

test('이름이 같은 두 사람: 먼저 고른 사람의 태그를 지우고 다른 사람을 고르면 나중에 고른 사람이 태그된다', () => {
  // Arrange
  const twins = [{ user_id: 'a', name: '김민지', role: 'employee' }, { user_id: 'b', name: '김민지', role: 'manager' }];
  mockCandidates.mockReturnValue(twins);
  const { result } = setup();
  // Act: A를 골랐다가 태그 글자를 지우고 B를 고른다.
  act(() => { result.current.mention.onChangeText('@김'); });
  act(() => { result.current.mention.picker!.onPick(twins[0] as never); });
  act(() => { result.current.mention.onChangeText('@김'); });
  act(() => { result.current.mention.picker!.onPick(twins[1] as never); });
  // Assert
  expect(result.current.mention.resolve(result.current.text.trim())).toEqual([{ user_id: 'b', name: '김민지', start: 0 }]);
});

test('이름이 같은 두 사람을 한 댓글에서 모두 부를 수 있다', () => {
  const twins = [{ user_id: 'a', name: '김민지', role: 'employee' }, { user_id: 'b', name: '김민지', role: 'manager' }];
  mockCandidates.mockReturnValue(twins);
  const { result } = setup();
  act(() => { result.current.mention.onChangeText('@김'); });
  act(() => { result.current.mention.picker!.onPick(twins[0] as never); });
  act(() => { result.current.mention.onChangeText(`${result.current.text}@김`); });
  act(() => { result.current.mention.picker!.onPick(twins[1] as never); });
  expect(result.current.mention.resolve(result.current.text.trim()).map(item => item.user_id).sort()).toEqual(['a', 'b']);
});
