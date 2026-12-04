// 묶음 1-9 개인정보 접근 기록(앱 쪽)과 1-8 거절 목록 표시. supabase는 mock이라 외부 요청이 없다.
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
const mockFiles: { create: jest.Mock; write: jest.Mock; delete: jest.Mock; exists: boolean; uri: string }[] = [];
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' },
  File: jest.fn().mockImplementation(() => {
    const file = { create: jest.fn(), write: jest.fn(), delete: jest.fn(), exists: false, uri: 'file:///cache/x.csv' };
    mockFiles.push(file);
    return file;
  }),
}));
jest.mock('../../lib/services/readAllRows', () => ({ readAllRows: jest.fn(async () => []) }));
import { Platform, Share } from 'react-native';
import { renderHook, waitFor } from '@testing-library/react-native';
import { supabase } from '../../lib/supabase';
import { exportRowCount, sharePayrollCsv } from '../../lib/services/payrollExport';
import { logPersonalInfoAccess } from '../../lib/services/personalInfoAccessLog';
import { useContactViewLog } from '../../lib/hooks/useContactViewLog';
import { rejectedLabel } from '../../lib/utils/memberLabels';
import type { DailyLaborPayment } from '../../types';

const rpc = supabase.rpc as jest.Mock;
const share = jest.spyOn(Share, 'share');
beforeEach(() => {
  jest.clearAllMocks();
  mockFiles.length = 0;
  Platform.OS = 'ios';
  share.mockResolvedValue({ action: 'sharedAction' } as never);
  rpc.mockResolvedValue({ data: null, error: null });
});

describe('logPersonalInfoAccess', () => {
  it('sends the access record to the server RPC', async () => {
    await logPersonalInfoAccess({ storeId: 's1', action: 'staff_contact_view', targetKind: 'employee', targetId: 'e1' });
    expect(rpc).toHaveBeenCalledWith('log_personal_info_access', {
      p_store_id: 's1', p_action: 'staff_contact_view', p_target_kind: 'employee', p_target_id: 'e1', p_target_count: null, p_scope: null,
    });
  });
  it('throws when the server refuses', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'ACCESS_LOG_FORBIDDEN' } });
    await expect(logPersonalInfoAccess({ storeId: 's1', action: 'payroll_csv_export', targetKind: 'payroll' })).rejects.toBeTruthy();
  });
});

describe('sharePayrollCsv access record', () => {
  it('records the export (month scope, row count) before the file is made', async () => {
    await sharePayrollCsv('s1', '가상 매장', '2026-11');
    expect(rpc).toHaveBeenCalledWith('log_personal_info_access', expect.objectContaining({
      p_store_id: 's1', p_action: 'payroll_csv_export', p_target_kind: 'payroll', p_target_count: 0, p_scope: '2026-11',
    }));
    expect(mockFiles[0].create).toHaveBeenCalled();
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(mockFiles[0].create.mock.invocationCallOrder[0]);
    expect(share).toHaveBeenCalled();
  });
  it('uses the "all" scope for a full export', async () => {
    await sharePayrollCsv('s1', '가상 매장');
    expect(rpc).toHaveBeenCalledWith('log_personal_info_access', expect.objectContaining({ p_scope: 'all' }));
  });
  it('does not make or share a file when the record cannot be saved (fail closed)', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'missing' } });
    await expect(sharePayrollCsv('s1', '가상 매장', '2026-11')).rejects.toThrow('파일을 만들지 못했어요');
    expect(mockFiles).toHaveLength(0);
    expect(share).not.toHaveBeenCalled();
  });
  it('does not record on Android where nothing is exported', async () => {
    Platform.OS = 'android';
    await expect(sharePayrollCsv('s1', '가상 매장')).rejects.toThrow('iPhone');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('counts CSV data rows, skipping canceled payments', () => {
    expect(exportRowCount({ employees: [], payrolls: [{}, {}] as never, dailyWork: [{}] as never, laborers: [], laborEntries: [{}] as never,
      laborPayments: [{ canceled_at: null }, { canceled_at: '2026-11-02' }] as DailyLaborPayment[] })).toBe(5);
  });
});

describe('useContactViewLog', () => {
  it('records once per target while the screen is open', async () => {
    const { rerender } = renderHook((props: { id: string }) =>
      useContactViewLog({ storeId: 's1', targetKind: 'employee', targetId: props.id, enabled: true }), { initialProps: { id: 'e1' } });
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    rerender({ id: 'e1' });
    expect(rpc).toHaveBeenCalledTimes(1);
    rerender({ id: 'e2' });
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    expect(rpc).toHaveBeenLastCalledWith('log_personal_info_access', expect.objectContaining({ p_target_id: 'e2', p_action: 'staff_contact_view' }));
  });
  it('does nothing when no contact is shown or no store', () => {
    renderHook(() => useContactViewLog({ storeId: 's1', targetKind: 'daily_laborer', targetId: 'l1', enabled: false }));
    renderHook(() => useContactViewLog({ storeId: null, targetKind: 'store_members', targetCount: 2, enabled: true }));
    expect(rpc).not.toHaveBeenCalled();
  });
  it('does not block the screen when recording fails (fail open)', async () => {
    rpc.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useContactViewLog({ storeId: 's1', targetKind: 'store_members', targetCount: 1, enabled: true }));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    expect(result.current).toBeUndefined();
  });
});

describe('rejectedLabel', () => {
  it('shows only the rejection date once the applicant data is cleared', () => {
    expect(rejectedLabel({ user_email: null, rejected_at: '2026-12-04T03:00:00Z' })).toMatch(/거절한 신청$/);
    expect(rejectedLabel({ user_email: null, rejected_at: null })).toBe('거절한 신청');
    expect(rejectedLabel({ user_email: null, rejected_at: 'not-a-date' })).toBe('거절한 신청');
  });
  it('keeps the email for rows rejected before the server change', () => {
    expect(rejectedLabel({ user_email: 'old@qa.invalid', rejected_at: undefined })).toBe('old@qa.invalid');
  });
});
