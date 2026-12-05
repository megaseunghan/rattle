/** S59 글쓰기·고치기 저장. 저장 뒤 올린 매장들의 게시판·알림 캐시를 버린다. */
import { useCallback, useRef } from 'react';
import { randomUUID } from 'expo-crypto';
import { useAuth } from '../contexts/AuthContext';
import { newBoardSubmitSession, submitBoardPost } from '../board/submitPost';
import { updateBoardPost } from '../services/board';
import { UserFacingError } from '../utils/error';
import type { BoardPostInput } from '../types/board';
import { invalidateBoard } from './useBoard';

export function useBoardCompose() {
  const { store } = useAuth();
  const storeId = store?.id ?? '';
  // 화면이 살아 있는 동안 같은 요청 ID를 쓴다: 응답을 못 받아 다시 눌러도 글이 두 번 올라가지 않는다.
  const session = useRef(newBoardSubmitSession(randomUUID().toLowerCase()));

  const create = useCallback(async (storeIds: readonly string[], input: BoardPostInput, photoUris: readonly string[]): Promise<string[]> => {
    if (!storeId) throw new UserFacingError('매장을 선택해 주세요.');
    const postIds = await submitBoardPost(session.current, { storeId, storeIds, input, photoUris });
    await Promise.all(storeIds.map(id => invalidateBoard(id)));
    return postIds;
  }, [storeId]);

  const update = useCallback(async (postId: string, input: Omit<BoardPostInput, 'kind'>): Promise<void> => {
    await updateBoardPost(postId, input);
    if (storeId) await invalidateBoard(storeId);
  }, [storeId]);

  return { create, update };
}
