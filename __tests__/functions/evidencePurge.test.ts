/** @jest-environment node */
import { createEvidencePurgeHandler } from '../../supabase/functions/evidence-purge/handler';
const claim = jest.fn();
const remove = jest.fn();
const handle = createEvidencePurgeHandler({ token: 'test', claim, remove });
const request = (token: string) => new Request('https://local/purge', { method: 'POST',
  headers: { 'x-evidence-purge-token': token }, body: JSON.stringify({paths:['active/file']}) });
beforeEach(() => { jest.resetAllMocks(); });
it('거부된 요청은 정리를 시작할 수 없다', async () => {
  expect((await handle(request('wrong'))).status).toBe(401);
  expect(claim).not.toHaveBeenCalled();
});
it('DB가 선별한 만료 경로만 처리하고 Storage 실패를 보고한다', async () => {
  claim.mockResolvedValue(['expired/file']);
  remove.mockRejectedValue(Error('offline'));
  expect((await handle(request('test'))).status).toBe(503);
  expect(remove).toHaveBeenCalledWith(['expired/file']);
});
describe('레시피 사진 등 매장 파일(20261204221000)', () => {
  const claimStoreFiles = jest.fn();
  const removeStoreFiles = jest.fn();
  const handleFiles = createEvidencePurgeHandler({ token: 'test', claim, remove, claimStoreFiles, removeStoreFiles });
  it('증빙과 레시피 사진을 각각 지운다', async () => {
    claim.mockResolvedValue(['s/evidence']);
    remove.mockResolvedValue(undefined);
    claimStoreFiles.mockResolvedValue([{ bucket_id: 'recipe-photos', path: 's/r/a.jpg' }]);
    removeStoreFiles.mockResolvedValue(undefined);
    expect((await handleFiles(request('test'))).status).toBe(204);
    expect(remove).toHaveBeenCalledWith(['s/evidence']);
    expect(removeStoreFiles).toHaveBeenCalledWith([{ bucket_id: 'recipe-photos', path: 's/r/a.jpg' }]);
  });
  it('증빙 삭제가 실패해도 레시피 사진은 시도하고 실패를 알린다', async () => {
    claim.mockResolvedValue(['s/evidence']);
    remove.mockRejectedValue(Error('offline'));
    claimStoreFiles.mockResolvedValue([{ bucket_id: 'recipe-photos', path: 's/r/a.jpg' }]);
    removeStoreFiles.mockResolvedValue(undefined);
    expect((await handleFiles(request('test'))).status).toBe(503);
    expect(removeStoreFiles).toHaveBeenCalled();
  });
  it('지울 파일이 없으면 지우기를 부르지 않는다', async () => {
    claim.mockResolvedValue([]);
    claimStoreFiles.mockResolvedValue([]);
    expect((await handleFiles(request('test'))).status).toBe(204);
    expect(remove).not.toHaveBeenCalled();
    expect(removeStoreFiles).not.toHaveBeenCalled();
  });
});
it('증빙 임대가 끝난 뒤에 레시피 사진을 임대한다(동시 임대 경합 방지)', async () => {
  const order: string[] = [];
  const claimStoreFiles = jest.fn(async () => { order.push('files'); return []; });
  claim.mockImplementation(async () => { await new Promise(r => setTimeout(r, 5)); order.push('evidence'); return []; });
  const h = createEvidencePurgeHandler({ token: 'test', claim, remove, claimStoreFiles, removeStoreFiles: jest.fn() });
  expect((await h(request('test'))).status).toBe(204);
  expect(order).toEqual(['evidence', 'files']);
});
