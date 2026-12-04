import { supabase } from '../supabase';

/**
 * 최소 앱 버전 확인(묶음 1-11, 서버: 20261204162000_app_version_requirements.sql).
 *
 * 비교 기준은 runtimeVersion이다. runtimeVersion은 네이티브 빌드에 박혀 있어 EAS Update(OTA)로 바뀌지 않는다.
 * OTA는 runtimeVersion이 같은 빌드에만 내려가므로, 이 값이 서버 최소값보다 낮은 빌드는 스토어에서 새 빌드를 받아야만 고쳐진다.
 * JS만 바뀐 문제는 OTA로 고치므로 이 장치로 막지 않는다.
 */
export interface AppVersionRequirement {
  minRuntimeVersion: string;
  storeUrl: string;
}

type ParsedRuntime = [number, number, number, number];

/** 'X.Y.Z' 또는 'X.Y.Z-sdkN'. 해석이 안 되면 null(막지 않는다). */
export function parseRuntimeVersion(value: string | null | undefined): ParsedRuntime | null {
  const match = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:-sdk(\d{1,4}))?$/.exec(value?.trim() ?? '');
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] ?? 0)];
}

/** 지금 빌드가 최소값보다 낮으면 true. 둘 중 하나라도 해석이 안 되면 false(fail open). */
export function isRuntimeBelowMinimum(current: string | null | undefined, minimum: string | null | undefined): boolean {
  const a = parseRuntimeVersion(current);
  const b = parseRuntimeVersion(minimum);
  if (!a || !b) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/** 스토어 링크만 연다(서버 값이라도 다른 주소는 열지 않는다). */
export function isStoreUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^https:\/\/(apps\.apple\.com|play\.google\.com)\//.test(value);
}

/** 서버 최소값. 행이 없거나 형식이 틀리면 null. 요청 실패는 throw한다(부르는 쪽이 막지 않고 넘어간다). */
export async function fetchAppVersionRequirement(platform: 'ios' | 'android'): Promise<AppVersionRequirement | null> {
  const { data, error } = await supabase.rpc('get_app_version_requirement', { p_platform: platform });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : null;
  if (!row || typeof row.min_runtime_version !== 'string' || !isStoreUrl(row.store_url)) return null;
  return { minRuntimeVersion: row.min_runtime_version, storeUrl: row.store_url };
}
