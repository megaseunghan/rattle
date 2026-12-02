/// <reference types="node" />
/**
 * 화면 목록 검사(scripts/validate-screen-coverage.mjs) 계약.
 * - 실제 라우트마다 예정(planned)이 아닌 명세 행이 정확히 하나 있어야 한다.
 * - 아직 만들지 않은 예정 화면(status: planned)은 라우트 대조에서 빼되, 파일이 생기면 current로 바꾸도록 실패한다.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = resolve(__dirname, '../..');
const script = join(repo, 'scripts/validate-screen-coverage.mjs');

function run(root: string, manifest: string): { ok: boolean; output: string } {
  try {
    const output = execFileSync(process.execPath, [script, root, manifest], { encoding: 'utf8', stdio: 'pipe' });
    return { ok: true, output };
  } catch (e) {
    const error = e as { stdout?: string; stderr?: string };
    return { ok: false, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

const row = (id: string, source: string, status?: string) => ({
  id, source, name: id, access: 'a', input: 'i', behavior: 'b', effect: 'e', family: 'F', ...(status ? { status } : {}),
});

describe('validate-screen-coverage', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'screen-coverage-'));
    mkdirSync(join(root, 'app/settings'), { recursive: true });
    writeFileSync(join(root, 'app/_layout.tsx'), '');
    writeFileSync(join(root, 'app/home.tsx'), '');
    writeFileSync(join(root, 'app/settings/store.tsx'), '');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function manifest(rows: unknown[]): string {
    const path = join(root, 'manifest.json');
    writeFileSync(path, JSON.stringify(rows));
    return path;
  }

  it('저장소의 실제 라우트와 명세 manifest가 맞는다', () => {
    const result = run(repo, join(repo, 'docs/screen-manifest-2026-10-26.json'));
    expect(result.output).toContain('PASS');
    expect(result.ok).toBe(true);
  });

  it('아직 만들지 않은 예정 화면 행은 라우트 대조에서 뺀다', () => {
    const result = run(root, manifest([row('S01', 'app/home.tsx'), row('S02', 'app/settings/store.tsx'), row('S03', 'app/settings/later.tsx', 'planned')]));
    expect(result.ok).toBe(true);
    expect(result.output).toContain('1 planned');
  });

  it('명세 행이 없는 라우트가 있으면 실패한다', () => {
    const result = run(root, manifest([row('S01', 'app/home.tsx')]));
    expect(result.ok).toBe(false);
    expect(result.output).toContain('app/settings/store.tsx');
  });

  it('지워진 라우트의 current 행이 남아 있으면 실패한다', () => {
    const result = run(root, manifest([row('S01', 'app/home.tsx'), row('S02', 'app/settings/store.tsx'), row('S03', 'app/gone.tsx', 'current')]));
    expect(result.ok).toBe(false);
    expect(result.output).toContain('app/gone.tsx');
  });

  it('예정 화면 파일이 생기면 current로 바꾸도록 실패한다', () => {
    const result = run(root, manifest([row('S01', 'app/home.tsx'), row('S02', 'app/settings/store.tsx', 'planned')]));
    expect(result.ok).toBe(false);
    expect(result.output).toContain('S02');
  });

  it('같은 ID가 두 번 나오면 실패한다', () => {
    const result = run(root, manifest([row('S01', 'app/home.tsx'), row('S01', 'app/settings/store.tsx')]));
    expect(result.ok).toBe(false);
    expect(result.output).toContain('IDs must be unique');
  });
});
