/** 레시피 사진 서명 주소. 같은 사진 묶음은 30분 동안 다시 받지 않는다(주소 유효 1시간). */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { useAuth } from '../contexts/AuthContext';
import { getRecipePhotoUrls } from '../services/recipePhotos';

const STALE_MS = 30 * 60_000;

export function useRecipePhotoUrls(paths: readonly (string | null | undefined)[], active = true): { urls: Record<string, string>; failed: boolean; settled: boolean } {
  const { store } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const sorted = useMemo(() => [...new Set(paths.filter((path): path is string => !!path))].sort(), [paths]);
  const query = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'recipe-photos', sorted.join('|')),
    queryFn: () => getRecipePhotoUrls(sorted),
    enabled: !!storeId && active && sorted.length > 0,
    staleTime: STALE_MS, gcTime: 50 * 60_000,
  }, queryClient);
  // settled: 받기가 끝났는데 주소가 없는 사진은 '못 불러왔어요'로(빈 칸으로 계속 기다리지 않게).
  return { urls: query.data ?? {}, failed: !!query.error, settled: query.isSuccess && !query.isFetching };
}
