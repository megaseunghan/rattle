// Read-only route/spec traceability check. No application or network imports.
import { readdir, readFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(process.argv[2] ?? '.');
const manifest = resolve(process.argv[3] ?? 'docs/screen-manifest-2026-10-26.json');
async function walk(dir) {
 const entries = await readdir(dir, { withFileTypes: true });
 return (await Promise.all(entries.map(e => e.isDirectory() ? walk(resolve(dir,e.name)) : resolve(dir,e.name)))).flat();
}
const routes=(await walk(resolve(root,'app'))).filter(p=>p.endsWith('.tsx') && !p.endsWith('/_layout.tsx')).map(p=>relative(root,p)).sort();
const rows=JSON.parse(await readFile(manifest,'utf8'));
// status: 'planned' = requirements for a screen whose route file does not exist yet (e.g. S45/S46).
// Only that explicit flag excludes a row; file existence never does, so a stale current row still fails.
const planned=rows.filter(r=>r.status==='planned');
const tracked=rows.filter(r=>r.status!=='planned');
for(const row of planned) assert.ok(!routes.includes(row.source), `${row.id}: planned route ${row.source} now exists; change its status to current`);
assert.deepEqual(tracked.map(r=>r.source).sort(), routes, 'Every current route must have exactly one non-planned specification row');
assert.equal(new Set(rows.map(r=>r.id)).size, rows.length, 'IDs must be unique');
for(const row of rows) for(const key of ['id','source','name','access','input','behavior','effect','family']) assert.ok(row[key]?.trim(), `${row.id}: missing ${key}`);
console.log(`PASS: ${routes.length} routes mapped, ${planned.length} planned rows without routes, unique IDs and specification fields present. This is not behavioral E2E.`);
