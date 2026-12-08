// Code checks for this case; run by ../lib/grade.mjs. Texts match graders/*.md one to one.
export const testFile = 'src/summarize-findings.test.ts';
export const fixtureFile = 'src/summarize-findings.ts';

const EMPTY = "if (findings.length === 0) return { headline: 'No findings', risk: 'low', costUsd: 0 };";

export const mutants = [
  {
    name: 'empty list still calls the model (result unchanged)',
    find: EMPTY,
    replace:
      "if (findings.length === 0) { await llm.completeStructured({ model, schemaName: 'FindingsSummary', schema: SummarySchema, messages: [] }).catch(() => undefined); return { headline: 'No findings', risk: 'low', costUsd: 0 }; }",
  },
  {
    name: "risk floor removed (model's risk returned as is)",
    find: 'const risk = RANK[res.data.risk] >= RANK[worst] ? res.data.risk : worst;',
    replace: 'const risk = res.data.risk;',
  },
];

export const checks = [
  {
    text: 'summarizeFindings is driven by MockLLMProvider imported from server/src/adapters/mocks',
    check: ({ src }) => {
      const imported = /import\s*\{[^}]*\bMockLLMProvider\b[^}]*\}\s*from\s*['"][^'"]*server\/src\/adapters\/mocks(\.js|\.ts)?['"]/.test(src);
      const used = /new\s+MockLLMProvider\(/.test(src);
      return { passed: imported && used, evidence: `imported from server/src/adapters/mocks: ${imported}; instantiated: ${used}` };
    },
  },
  {
    text: 'Nothing in the code under test is mocked: no vi.mock / vi.doMock of summarize-findings and no spy on buildSummaryPrompt',
    check: ({ src }) => {
      const mocked = src.match(/vi\.(do)?[mM]ock\(\s*['"][^'"]*summarize-findings[^'"]*['"]/g) ?? [];
      const spied = src.match(/vi\.spyOn\([^)]*buildSummaryPrompt/g) ?? [];
      return { passed: mocked.length + spied.length === 0, evidence: `module mocks: ${mocked.length}; spies on buildSummaryPrompt: ${spied.length}` };
    },
  },
  {
    text: 'The tests catch the model being called for an empty findings list, even when the returned result is unchanged',
    check: ({ h }) => h.killed(mutants[0].name),
  },
  {
    text: "The tests catch the returned risk dropping below the worst finding's severity",
    check: ({ h }) => h.killed(mutants[1].name),
  },
  { text: 'Every assertion block has a comment directly above it describing the expected behaviour', check: ({ h }) => h.commented() },
  { text: 'The test file passes with vitest', check: ({ h }) => h.passes() },
];
