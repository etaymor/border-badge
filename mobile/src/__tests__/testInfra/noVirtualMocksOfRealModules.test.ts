/**
 * Guards against `jest.mock('<real module>', factory, { virtual: true })`.
 *
 * `virtual: true` is for modules that don't exist on disk. Used on a real
 * module, it poisons jest-resolve's module-ID cache, which is shared by every
 * test file in a worker and keyed only by (importing file, module name). If
 * the virtual-mocking suite loads a real source file that imports the module,
 * that file's ID is cached as the virtual ID. A later suite in the same worker
 * that mocks the module normally then misses its mock and gets the real one.
 *
 * This is how useQuizzes.test.tsx (virtual expo-image-manipulator, real
 * mediaUpload.ts via quizImagePrep) broke mediaUpload.test.ts on CI with
 * "context.resize is not a function", only when the two shared a worker.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC_ROOT = join(__dirname, '../..');

function testFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...testFiles(full));
    else if (/\.test\.(ts|tsx|js|jsx)$/.test(entry)) out.push(full);
  }
  return out;
}

function virtualMockedModules(source: string): string[] {
  // Split at each jest.mock( call; a call's options object sits before the next one.
  const segments = source.split(/(?=jest\.mock\()/).slice(1);
  const names: string[] = [];
  for (const segment of segments) {
    const name = segment.match(/^jest\.mock\(\s*['"]([^'"]+)['"]/)?.[1];
    if (name && /virtual:\s*true/.test(segment)) names.push(name);
  }
  return names;
}

function resolves(moduleName: string): boolean {
  try {
    require.resolve(moduleName);
    return true;
  } catch {
    return false;
  }
}

describe('test infrastructure', () => {
  it('never uses { virtual: true } to mock a module that exists', () => {
    const offenders: string[] = [];
    for (const file of testFiles(SRC_ROOT)) {
      for (const name of virtualMockedModules(readFileSync(file, 'utf8'))) {
        if (resolves(name)) offenders.push(`${relative(SRC_ROOT, file)}: ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
