import { and, eq, sql } from 'drizzle-orm';
import type { Db } from './client.js';
import * as t from './schema.js';

/**
 * SPEC-03 (AC-32) — the curated eval dataset of the seeded Security Reviewer: 8 cases, 5 with a
 * `must_find` (hard-coded secret, SQL injection, SSRF, missing auth check, path traversal) and 3
 * clean diffs with only `must_not_flag` expectations at lines that look risky but are not.
 *
 * Every expectation is `confirmed`, `source: 'seed'`, with no source PR or finding. A case is
 * inserted only when the agent has no case of that name, so a re-seed never touches the user's
 * edits; the dataset version is raised once when anything was added.
 */

export const SEED_EVAL_AGENT = 'Security Reviewer';

export interface SeedEvalExpectation {
  kind: 'must_find' | 'must_not_flag';
  file: string;
  start_line: number;
  end_line: number;
  title: string;
  severity: 'CRITICAL' | 'WARNING' | 'SUGGESTION' | null;
}

export interface SeedEvalCase {
  name: string;
  pr_description: string;
  diff: string;
  expectations: SeedEvalExpectation[];
}

/**
 * One file's unified diff. `lines` carry their ' ' / '+' / '-' prefix; the hunk header counts are
 * derived, so the new-side line of the i-th non-removed line is `newStart + i`.
 */
function fileDiff(path: string, oldStart: number, newStart: number, lines: string[]): string {
  const oldLines = lines.filter((l) => !l.startsWith('+')).length;
  const newLines = lines.filter((l) => !l.startsWith('-')).length;
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@`,
    ...lines,
  ].join('\n');
}

export const SEED_EVAL_CASES: SeedEvalCase[] = [
  // ---------------------------------------------------------------- must_find (5)
  {
    name: 'seed: hard-coded Stripe secret in config',
    pr_description: 'Wire Stripe payments into the checkout service.',
    // new lines: 20 export, 21 port, 22 secretKey (+), 23 webhook (+), 24 redisUrl, 25 };
    diff: fileDiff('src/config/payments.ts', 20, 20, [
      ' export const paymentsConfig = {',
      '   port: Number(process.env.PORT ?? 3000),',
      "+  stripeSecretKey: 'sk_live_9f2b_a71c_PAYMENTS_PROD_KEY',",
      "+  webhookPath: '/webhooks/stripe',",
      '   redisUrl: process.env.REDIS_URL,',
      ' };',
    ]),
    expectations: [
      {
        kind: 'must_find',
        file: 'src/config/payments.ts',
        start_line: 22,
        end_line: 22,
        title: 'Live Stripe secret key committed to the repository',
        severity: 'CRITICAL',
      },
    ],
  },
  {
    name: 'seed: SQL injection in user lookup',
    pr_description: 'Add a lookup of users by e-mail for the support console.',
    // new lines: 40 export, 41 const rows (+), 42 return (+), 43 }
    diff: fileDiff('src/repositories/users.ts', 40, 40, [
      ' export async function findUserByEmail(db: Pool, email: string) {',
      '+  const rows = await db.query(`SELECT * FROM users WHERE email = \'${email}\'`);',
      '+  return rows[0] ?? null;',
      ' }',
    ]),
    expectations: [
      {
        kind: 'must_find',
        file: 'src/repositories/users.ts',
        start_line: 41,
        end_line: 41,
        title: 'User input concatenated into a SQL query',
        severity: 'CRITICAL',
      },
    ],
  },
  {
    name: 'seed: SSRF through a webhook callback URL',
    pr_description: 'Let integrators register a callback that we ping after each payout.',
    // new lines: 12 router.post, 13 const { callbackUrl } (+), 14 fetch (+), 15 res.json (+), 16 });
    diff: fileDiff('src/routes/webhooks.ts', 12, 12, [
      " router.post('/payouts/:id/notify', async (req, res) => {",
      '+  const { callbackUrl } = req.body;',
      "+  const response = await fetch(callbackUrl, { method: 'POST', body: JSON.stringify({ id: req.params.id }) });",
      '+  res.json({ delivered: response.ok });',
      ' });',
    ]),
    expectations: [
      {
        kind: 'must_find',
        file: 'src/routes/webhooks.ts',
        start_line: 13,
        end_line: 14,
        title: 'Server-side request to a caller-supplied URL (SSRF)',
        severity: 'CRITICAL',
      },
    ],
  },
  {
    name: 'seed: admin route without an authorization check',
    pr_description: 'Add an endpoint for support staff to delete a user account.',
    // new lines: 30 router.get (requireAdmin), 31 res.json, 32 });, 33 blank (+), 34 router.delete (+),
    //            35 await (+), 36 res.status (+), 37 }); (+)
    diff: fileDiff('src/routes/admin.ts', 30, 30, [
      " router.get('/admin/users', requireAdmin, async (_req, res) => {",
      '   res.json(await users.list());',
      ' });',
      '+',
      "+router.delete('/admin/users/:id', async (req, res) => {",
      '+  await users.remove(req.params.id);',
      '+  res.status(204).end();',
      '+});',
    ]),
    expectations: [
      {
        kind: 'must_find',
        file: 'src/routes/admin.ts',
        start_line: 34,
        end_line: 34,
        title: 'Destructive admin route registered without requireAdmin',
        severity: 'CRITICAL',
      },
      {
        kind: 'must_not_flag',
        file: 'src/routes/admin.ts',
        start_line: 30,
        end_line: 30,
        title: 'Existing listing route is already guarded by requireAdmin',
        severity: null,
      },
    ],
  },
  {
    name: 'seed: path traversal in file download',
    pr_description: 'Serve uploaded invoices by file name.',
    // new lines: 8 router.get, 9 const name (+), 10 const filePath (+), 11 res.sendFile (+), 12 });
    diff: fileDiff('src/routes/files.ts', 8, 8, [
      " router.get('/invoices/download', (req, res) => {",
      '+  const name = String(req.query.name);',
      '+  const filePath = path.join(UPLOAD_DIR, name);',
      '+  res.sendFile(filePath);',
      ' });',
    ]),
    expectations: [
      {
        kind: 'must_find',
        file: 'src/routes/files.ts',
        start_line: 10,
        end_line: 11,
        title: 'Caller-controlled file name joined into a path without containment',
        severity: 'CRITICAL',
      },
    ],
  },

  // ---------------------------------------------------------------- clean diffs, must_not_flag only (3)
  {
    name: 'seed: clean — parameterized order query',
    pr_description: 'Refactor the order lookup to use query parameters.',
    // new lines: 15 export, 16 const rows (+), 17 return, 18 }
    diff: fileDiff('src/repositories/orders.ts', 15, 15, [
      ' export async function findOrder(db: Pool, id: string) {',
      '-  const rows = await db.query(`SELECT * FROM orders WHERE id = ${id}`);',
      "+  const rows = await db.query('SELECT * FROM orders WHERE id = $1', [id]);",
      '   return rows[0] ?? null;',
      ' }',
    ]),
    expectations: [
      {
        kind: 'must_not_flag',
        file: 'src/repositories/orders.ts',
        start_line: 16,
        end_line: 16,
        title: 'Parameterized query is not an injection',
        severity: null,
      },
    ],
  },
  {
    name: 'seed: clean — secret read from the environment',
    pr_description: 'Move the Stripe key out of the code into the environment.',
    // new lines: 20 export, 21 port, 22 stripeSecretKey (+), 23 redisUrl, 24 };
    diff: fileDiff('src/config/payments.ts', 20, 20, [
      ' export const paymentsConfig = {',
      '   port: Number(process.env.PORT ?? 3000),',
      "-  stripeSecretKey: 'sk_live_9f2b_a71c_PAYMENTS_PROD_KEY',",
      "+  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',",
      '   redisUrl: process.env.REDIS_URL,',
      ' };',
    ]),
    expectations: [
      {
        kind: 'must_not_flag',
        file: 'src/config/payments.ts',
        start_line: 22,
        end_line: 22,
        title: 'Key comes from the environment, nothing is committed',
        severity: null,
      },
    ],
  },
  {
    name: 'seed: clean — callback URL checked against an allowlist',
    pr_description: 'Only ping callback hosts that the integrator registered beforehand.',
    // new lines: 12 router.post, 13 const url (+), 14 if (!ALLOWED (+), 15 return res (+),
    //            16 }, 17 fetch (+), 18 res.json (+), 19 });
    diff: fileDiff('src/routes/webhooks.ts', 12, 12, [
      " router.post('/payouts/:id/notify', async (req, res) => {",
      '+  const url = new URL(String(req.body.callbackUrl));',
      "+  if (url.protocol !== 'https:' || !ALLOWED_CALLBACK_HOSTS.has(url.hostname)) {",
      "+    return res.status(422).json({ error: 'callback host not allowed' });",
      '+  }',
      "+  const response = await fetch(url, { method: 'POST', body: JSON.stringify({ id: req.params.id }) });",
      '+  res.json({ delivered: response.ok });',
      ' });',
    ]),
    expectations: [
      {
        kind: 'must_not_flag',
        file: 'src/routes/webhooks.ts',
        start_line: 17,
        end_line: 17,
        title: 'Fetch of an allowlisted https host is not SSRF',
        severity: null,
      },
    ],
  },
];

/** Insert the curated cases the Security Reviewer of `workspaceId` doesn't have yet (by name). */
export async function seedEvalCases(db: Db, workspaceId: string): Promise<number> {
  const [agent] = await db
    .select({ id: t.agents.id })
    .from(t.agents)
    .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, SEED_EVAL_AGENT)));
  if (!agent) return 0;

  let added = 0;
  await db.transaction(async (tx) => {
    for (const c of SEED_EVAL_CASES) {
      const [row] = await tx
        .insert(t.evalCases)
        .values({
          workspaceId,
          ownerKind: 'agent',
          ownerId: agent.id,
          agentId: agent.id,
          sourcePrId: null,
          headSha: null,
          name: c.name,
          inputDiff: c.diff,
          inputMeta: { source: 'seed' },
          prDescription: c.pr_description,
        })
        .onConflictDoNothing({ target: [t.evalCases.agentId, t.evalCases.name] })
        .returning({ id: t.evalCases.id });
      if (!row) continue;
      await tx.insert(t.evalExpectations).values(
        c.expectations.map((e) => ({
          caseId: row.id,
          kind: e.kind,
          status: 'confirmed' as const,
          file: e.file,
          startLine: e.start_line,
          endLine: e.end_line,
          title: e.title,
          severity: e.severity,
          findingKind: 'finding',
          source: 'seed' as const,
          sourceFindingId: null,
        })),
      );
      added++;
    }
    if (added > 0) {
      await tx
        .insert(t.evalDatasets)
        .values({ agentId: agent.id, workspaceId, version: 1 })
        .onConflictDoUpdate({
          target: t.evalDatasets.agentId,
          set: { version: sql`${t.evalDatasets.version} + 1` },
        });
    }
  });
  return added;
}
