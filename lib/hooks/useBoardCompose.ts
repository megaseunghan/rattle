/**
 * S59 글쓰기·고치기 저장. 저장 뒤 올린 매장들의 게시판·알림 캐시를 버린다.
 * 다시 받기는 기다리지 않는다: 글이 저장되면 바로 앞 화면으로 돌아가고 목록은 뒤에서 바뀐다.
 */
import { useCallback, useRef } from 'react';
import { randomUUID } from 'expo-crypto';
import { useAuth } from '../contexts/AuthContext';
import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { newBoardSubmitSession, submitBoardPost } from '../board/submitPost';
import { updateBoardPost } from '../services/board';
import { UserFacingError } from '../utils/error';
import type { BoardPostInput } from '../types/board';
import { useQueryScope } from '../query';
import { applyBoardPostEdit, refreshBoardInBackground } from './useBoard';

export function useBoardCompose() {
  const { user, store } = useAuth();
  const storeId = store?.id ?? '';
  const queryScope = useQueryScope();
  // 화면이 살아 있는 동안 같은 요청 ID를 쓴다: 응답을 못 받아 다시 눌러도 글이 두 번 올라가지 않는다.
  const session = useRef(newBoardSubmitSession(randomUUID().toLowerCase()));
  // 글쓰기를 연 뒤 매장·계정이 바뀌었거나(휴대폰 알림을 눌러 다른 매장으로 간 경우 등) 역할 미리보기 중이면 올리지 않는다.
  // 적던 글이 바뀐 매장에 올라가거나, 미리보기 화면에서 실제 내 이름으로 글이 나가지 않게 한다.
  const scope = `${user?.id ?? ''}:${storeId}`;
  const opened = useRef(scope);
  const current = useRef(scope);
  current.current = scope;
  const preview = usePreviewWriteGuard();
  const assertSameScope = useCallback(() => {
    if (opened.current !== current.current) throw new UserFacingError('매장이나 계정이 바뀌었어요. 글쓰기를 다시 열어 주세요.');
    preview.assertCanWrite();
  }, [preview.assertCanWrite]);

  const create = useCallback(async (storeIds: readonly string[], input: BoardPostInput, photoUris: readonly string[]): Promise<string[]> => {
    if (!storeId) throw new UserFacingError('매장을 선택해 주세요.');
    assertSameScope();
    const postIds = await submitBoardPost(session.current, { storeId, storeIds, input, photoUris });
    refreshBoardInBackground(storeIds);
    return postIds;
  }, [storeId, assertSameScope]);

  const update = useCallback(async (postId: string, input: Omit<BoardPostInput, 'kind'>): Promise<void> => {
    assertSameScope();
    await updateBoardPost(postId, input);
    await applyBoardPostEdit(queryScope, storeId, postId, input);
    refreshBoardInBackground([storeId]);
  }, [storeId, queryScope, assertSameScope]);

  return { create, update };
}
