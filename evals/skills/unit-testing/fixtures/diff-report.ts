import { randomUUID } from 'node:crypto';

export interface PrFile {
  filename: string;
  status: 'added' | 'modified' | 'removed' | 'renamed';
  additions: number;
  deletions: number;
}

export interface DiffReport {
  id: string;
  generatedAt: string;
  repo: string;
  number: number;
  files: number;
  additions: number;
  deletions: number;
  largest: string | null;
}

export async function buildDiffReport(repo: string, number: number, token: string): Promise<DiffReport> {
  const res = await fetch(`https://api.github.com/repos/${repo}/pulls/${number}/files?per_page=100`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${repo}#${number}`);

  const files = (await res.json()) as PrFile[];
  let largest: PrFile | null = null;
  for (const f of files) {
    if (!largest || f.additions + f.deletions > largest.additions + largest.deletions) largest = f;
  }

  return {
    id: randomUUID(),
    generatedAt: new Date().toISOString(),
    repo,
    number,
    files: files.length,
    additions: files.reduce((n, f) => n + f.additions, 0),
    deletions: files.reduce((n, f) => n + f.deletions, 0),
    largest: largest?.filename ?? null,
  };
}
