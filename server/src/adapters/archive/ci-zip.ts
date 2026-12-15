/**
 * archive adapter — the in-memory ZIP for Export to CI (SPEC-04).
 *
 * Implements the ci module's `CiArchive` port with fflate:
 *   - `zip` builds the bundle archive for Download ZIP (`zipSync`);
 *   - `readEntry` reads ONE entry of a downloaded result artifact (`unzipSync` with a `filter`):
 *     an entry whose declared `originalSize` exceeds `maxBytes` is never inflated, and the
 *     inflated length is checked again, because a header can lie (NFR-3).
 * Nothing is written to disk.
 */
import { strFromU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { ArchiveEntry } from '../../modules/ci/helpers.js';
import type { CiArchive } from '../../modules/ci/ports.js';

export class FflateCiArchive implements CiArchive {
  zip(files: readonly { path: string; bytes: Uint8Array }[]): Uint8Array {
    const tree: Zippable = {};
    for (const f of files) tree[f.path] = f.bytes;
    return zipSync(tree, { level: 6 });
  }

  readEntry(zip: Uint8Array, name: string, maxBytes: number): ArchiveEntry {
    let seen = false;
    let oversized = false;
    const out = unzipSync(zip, {
      filter: (file) => {
        if (file.name !== name || seen) return false;
        seen = true;
        if (file.originalSize > maxBytes) {
          oversized = true;
          return false;
        }
        return true;
      },
    });
    if (oversized) return { status: 'too_large' };
    const data = out[name];
    if (!seen || !data) return { status: 'missing' };
    if (data.length > maxBytes) return { status: 'too_large' };
    return { status: 'ok', text: strFromU8(data) };
  }
}
