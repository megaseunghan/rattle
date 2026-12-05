/**
 * 대표 이미지 조회·바꾸기 훅. 못 받으면 화면을 막지 않고 이름 첫 글자로 둔다(null).
 * 바꾼 뒤에는 모든 매장의 'avatar' 캐시를 버린다(cancel → invalidate). 버전이 올라 cacheKey가 바뀌므로 새 사진을 받는다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { getAvatarSources, removeMyAvatar, uploadMyAvatar } from '../services/avatars';
import type { AvatarSource } from '../types/avatar';

export const AVATAR_DOMAIN = 'avatar';
/** 서명 주소(1시간)보다 짧게. */
const AVATAR_STALE_MS = 5 * 60_000;

type AvatarMap = Record<string, AvatarSource>;
export type AvatarLookup = (userId: string | null | undefined) => AvatarSource | null;

/** 모든 매장·화면의 대표 이미지 캐시를 버리고 보이는 화면은 다시 받는다. */
export async function invalidateAvatars(): Promise<void> {
  const filters = { predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey[0] === 'rattle' && query.queryKey[3] === AVATAR_DOMAIN };
  await queryClient.cancelQueries(filters);
  await queryClient.invalidateQueries(filters);
}

/** 여러 사람의 대표 이미지. 돌려준 함수에 사용자 ID를 넣으면 사진이 없거나 못 받았을 때 null. */
export function useAvatarSources(userIds: readonly (string | null | undefined)[]): AvatarLookup {
  const { user, store } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  // 배열은 그릴 때마다 새로 만들어지므로 정렬한 글자 묶음으로 키를 정한다.
  const idsKey = [...new Set(userIds.map(id => id?.trim().toLowerCase() ?? '').filter(Boolean))].sort().join(',');
  const key = useMemo(() => queryKeys.store(scope, storeId, AVATAR_DOMAIN, idsKey), [scope, storeId, idsKey]);
  const query = useQuery({
    queryKey: key,
    queryFn: () => getAvatarSources(idsKey.split(',')),
    enabled: !!user?.id && idsKey.length > 0,
    staleTime: AVATAR_STALE_MS,
    // 사람이 늘어 키가 바뀌어도 보이던 사진이 비지 않게 한다. 계정·역할(scope)이 바뀌면 이어 쓰지 않는다.
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === scope ? previous : undefined),
  }, queryClient);
  const data: AvatarMap | undefined = idsKey ? query.data : undefined;
  return useCallback((userId: string | null | undefined) => {
    const id = userId?.trim().toLowerCase();
    return (id && data?.[id]) || null;
  }, [data]);
}

/** 내 대표 이미지 보기·바꾸기·지우기. 쓰기 함수는 실패하면 던진다(화면이 안내를 띄운다). */
export function useMyAvatar(): {
  source: AvatarSource | null;
  change: (bytes: ArrayBuffer) => Promise<void>;
  remove: () => Promise<void>;
  busy: boolean;
} {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const lookup = useAvatarSources(userId ? [userId] : []);
  // 역할 미리보기 중에는 남의 화면을 보는 것이라 쓰지 않는다.
  const { assertCanWrite } = usePreviewWriteGuard();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const run = useCallback(async (write: (id: string) => Promise<unknown>) => {
    assertCanWrite();
    if (!userId) throw new Error('AUTH_REQUIRED');
    // 앞선 저장이 끝나기 전이면 성공처럼 끝내지 않고 던진다(화면은 버튼을 꺼서 여기까지 오지 않게 한다).
    if (busyRef.current) throw new Error('AVATAR_BUSY');
    busyRef.current = true; setBusy(true);
    try {
      await write(userId);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
      // 실패해도 다시 받는다: 파일만 바뀌었거나 지워진 채 끝났을 수 있다.
      await invalidateAvatars().catch(() => undefined);
    }
  }, [assertCanWrite, userId]);

  const change = useCallback((bytes: ArrayBuffer) => run(id => uploadMyAvatar(id, bytes)), [run]);
  const remove = useCallback(() => run(removeMyAvatar), [run]);
  return { source: lookup(userId), change, remove, busy };
}
