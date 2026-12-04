// 묶음 1-11 최소 앱 버전 확인. supabase·expo-updates는 mock이라 외부 요청이 없다.
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
const mockUpdates = { isEnabled: true, runtimeVersion: '1.1.0-sdk57' as string | null };
jest.mock('expo-updates', () => ({
  get isEnabled() { return mockUpdates.isEnabled; },
  get runtimeVersion() { return mockUpdates.runtimeVersion; },
}));
import { Linking, Platform } from 'react-native';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { supabase } from '../../lib/supabase';
import { fetchAppVersionRequirement, isRuntimeBelowMinimum, isStoreUrl, parseRuntimeVersion } from '../../lib/services/appVersion';
import { useAppVersionGate } from '../../lib/hooks/useAppVersionGate';
import { UpdateRequiredScreen } from '../../lib/components/UpdateRequiredScreen';

const rpc = supabase.rpc as jest.Mock;
const IOS_URL = 'https://apps.apple.com/app/id6825832614';
beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'ios';
  mockUpdates.isEnabled = true;
  mockUpdates.runtimeVersion = '1.1.0-sdk57';
});

describe('runtime version compare', () => {
  it('parses X.Y.Z with an optional -sdkN', () => {
    expect(parseRuntimeVersion('1.1.0-sdk57')).toEqual([1, 1, 0, 57]);
    expect(parseRuntimeVersion('2.0.3')).toEqual([2, 0, 3, 0]);
    expect(parseRuntimeVersion('exposdk:57.0.0')).toBeNull();
    expect(parseRuntimeVersion(null)).toBeNull();
  });
  it('blocks only builds below the minimum', () => {
    expect(isRuntimeBelowMinimum('1.1.0-sdk57', '1.1.0-sdk57')).toBe(false); // 지금 production 빌드는 막히지 않는다
    expect(isRuntimeBelowMinimum('1.2.0-sdk57', '1.1.0-sdk57')).toBe(false);
    expect(isRuntimeBelowMinimum('1.1.0-sdk57', '1.1.0-sdk58')).toBe(true);
    expect(isRuntimeBelowMinimum('1.1.0-sdk57', '1.2.0-sdk57')).toBe(true);
    expect(isRuntimeBelowMinimum('1.10.0', '1.9.0')).toBe(false); // 글자가 아니라 숫자로 비교
  });
  it('does not block when either side cannot be read (fail open)', () => {
    expect(isRuntimeBelowMinimum('weird', '9.9.9')).toBe(false);
    expect(isRuntimeBelowMinimum('1.1.0-sdk57', '')).toBe(false);
  });
  it('accepts only store https links', () => {
    expect(isStoreUrl(IOS_URL)).toBe(true);
    expect(isStoreUrl('https://play.google.com/store/apps/details?id=com.seunghan.rattle')).toBe(true);
    expect(isStoreUrl('http://apps.apple.com/app/id1')).toBe(false);
    expect(isStoreUrl('https://evil.example/apps.apple.com/')).toBe(false);
  });
});

describe('fetchAppVersionRequirement', () => {
  it('maps the server row', async () => {
    rpc.mockResolvedValueOnce({ data: [{ min_runtime_version: '1.1.0-sdk57', store_url: IOS_URL }], error: null });
    await expect(fetchAppVersionRequirement('ios')).resolves.toEqual({ minRuntimeVersion: '1.1.0-sdk57', storeUrl: IOS_URL });
    expect(rpc).toHaveBeenCalledWith('get_app_version_requirement', { p_platform: 'ios' });
  });
  it('ignores a missing row or a non-store link', async () => {
    rpc.mockResolvedValueOnce({ data: [], error: null });
    await expect(fetchAppVersionRequirement('ios')).resolves.toBeNull();
    rpc.mockResolvedValueOnce({ data: [{ min_runtime_version: '9.9.9', store_url: 'https://evil.example/' }], error: null });
    await expect(fetchAppVersionRequirement('ios')).resolves.toBeNull();
  });
});

describe('useAppVersionGate', () => {
  it('asks for an update when this build is below the minimum', async () => {
    rpc.mockResolvedValueOnce({ data: [{ min_runtime_version: '1.2.0-sdk58', store_url: IOS_URL }], error: null });
    const { result } = renderHook(() => useAppVersionGate());
    await waitFor(() => expect(result.current).toEqual({ status: 'update_required', storeUrl: IOS_URL }));
  });
  it('lets the current production build through', async () => {
    rpc.mockResolvedValueOnce({ data: [{ min_runtime_version: '1.1.0-sdk57', store_url: IOS_URL }], error: null });
    const { result } = renderHook(() => useAppVersionGate());
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(result.current).toEqual({ status: 'ok' });
  });
  it('does not block when the check fails (fail open)', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'missing' } });
    const { result } = renderHook(() => useAppVersionGate());
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(result.current).toEqual({ status: 'ok' });
  });
  it('skips the check in development runs without updates', () => {
    mockUpdates.isEnabled = false;
    renderHook(() => useAppVersionGate());
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('UpdateRequiredScreen', () => {
  it('opens the store link', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    render(<UpdateRequiredScreen storeUrl={IOS_URL} />);
    expect(screen.getByText('새 버전으로 업데이트해 주세요')).toBeTruthy();
    fireEvent.press(screen.getByTestId('update-required-open-store'));
    expect(open).toHaveBeenCalledWith(IOS_URL);
  });
});
