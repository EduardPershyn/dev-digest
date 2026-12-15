/**
 * ci-runner adapter — the built agent-runner bundle (SPEC-04, AC-4, AC-4a).
 *
 * Reads every regular file directly inside `dir` (`agent-runner/dist`: `index.js`, its lazily
 * imported chunk(s) and `package.json`; chunk names change between builds, so nothing is
 * hard-coded). A missing folder, or one without `index.js`, means "not built" → null.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunnerBundleSource, RunnerFile } from '../../modules/ci/ports.js';

/** A bundle file name that is safe to place under `.devdigest/runner/`. */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export class FsRunnerBundle implements RunnerBundleSource {
  constructor(private dir: string) {}

  async read(): Promise<RunnerFile[] | null> {
    let entries;
    try {
      entries = await readdir(this.dir, { withFileTypes: true });
    } catch {
      return null;
    }
    const names = entries.filter((e) => e.isFile() && SAFE_NAME.test(e.name)).map((e) => e.name);
    if (!names.includes('index.js')) return null;
    return Promise.all(
      names.map(async (name) => ({ path: name, bytes: new Uint8Array(await readFile(join(this.dir, name))) })),
    );
  }
}
