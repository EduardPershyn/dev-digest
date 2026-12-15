import { afterEach, describe, it, expect, vi } from 'vitest';
import type { CiResultArtifact } from '@devdigest/shared';
import {
  agentMismatch,
  artifactBlockers,
  deriveCiStatus,
  isGithubUrl,
  readResult,
  type ResultRead,
} from '../src/modules/ci/helpers.js';

/**
 * SPEC-04 — the pure ingest rules: status from a run's conclusion and its result artifact
 * (AC-29), artifact validation (AC-30), attribution (AC-31) and URL filtering. No network,
 * database or Docker.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const ARTIFACT: CiResultArtifact = {
  findings_count: 3,
  critical: 1,
  warning: 1,
  suggestion: 1,
  cost_usd: 0.0123,
  duration_ms: 42_000,
  agent: 'Security Reviewer',
  version: '1',
  pr_number: 7,
};

const ok = (artifact: CiResultArtifact): ResultRead => ({ status: 'ok', artifact });
const MISSING: ResultRead = { status: 'missing' };

// ---------------------------------------------------------------- AC-29

describe('deriveCiStatus', () => {
  it('AC-29: success with an artifact that has findings → succeeded', () => {
    // A completed review with findings that did not trip the gate.
    expect(deriveCiStatus('success', ok(ARTIFACT))).toEqual({ status: 'succeeded', reason: null });
  });

  it('AC-29: success with an artifact that has 0 findings → no_findings', () => {
    // A clean review is reported as such, not merely "succeeded".
    expect(deriveCiStatus('success', ok({ ...ARTIFACT, findings_count: 0, critical: 0, warning: 0, suggestion: 0 }))).toEqual({
      status: 'no_findings',
      reason: null,
    });
  });

  it('AC-29: failure with an artifact → failed (gate triggered)', () => {
    // The runner wrote its result and exited 1: the deterministic gate fired.
    expect(deriveCiStatus('failure', ok(ARTIFACT))).toEqual({ status: 'failed', reason: 'gate triggered' });
  });

  it('AC-29: failure without an artifact → failed with "runner error, no result"', () => {
    // The runner crashed (or secrets were withheld, EC-7) before writing a result.
    expect(deriveCiStatus('failure', MISSING)).toEqual({ status: 'failed', reason: 'runner error, no result' });
  });

  it('AC-29: a run still in progress (no conclusion) → running', () => {
    // GitHub reports a null conclusion until the run completes.
    expect(deriveCiStatus(null, MISSING)).toEqual({ status: 'running', reason: null });
  });

  it('AC-29: a cancelled run counts as a failure', () => {
    // Without an artifact a cancelled run is a runner error with no result.
    expect(deriveCiStatus('cancelled', MISSING)).toEqual({ status: 'failed', reason: 'runner error, no result' });
    // With an artifact it reads like any other non-success conclusion.
    expect(deriveCiStatus('cancelled', ok(ARTIFACT))).toEqual({ status: 'failed', reason: 'gate triggered' });
  });

  it('AC-29: an expired artifact → failed with "result artifact expired"', () => {
    // The result can no longer be downloaded, so no counts are known.
    expect(deriveCiStatus('success', { status: 'expired' })).toEqual({
      status: 'failed',
      reason: 'result artifact expired',
    });
  });
});

// ---------------------------------------------------------------- AC-30

describe('readResult', () => {
  it('AC-30: a valid devdigest-result.json is accepted', () => {
    // A schema-valid artifact comes back parsed.
    expect(readResult({ status: 'ok', text: JSON.stringify(ARTIFACT) })).toEqual({ status: 'ok', artifact: ARTIFACT });
  });

  it('AC-30: no devdigest-result.json in the archive → missing', () => {
    // An archive without the entry is treated like no artifact.
    expect(readResult({ status: 'missing' })).toEqual({ status: 'missing' });
  });

  it('AC-30: an entry larger than the cap → too_large, and the run is failed as an invalid result', () => {
    const result = readResult({ status: 'too_large' });
    // The oversized entry is never parsed.
    expect(result).toEqual({ status: 'too_large' });
    // Its run records no counts and the documented reason.
    expect(deriveCiStatus('success', result)).toEqual({ status: 'failed', reason: 'invalid result artifact' });
  });

  it('AC-30: non-JSON text → invalid, and the run is failed as an invalid result', () => {
    const result = readResult({ status: 'ok', text: '{"findings_count": 3,' });
    // Malformed JSON is rejected without throwing.
    expect(result).toEqual({ status: 'invalid' });
    // Even a successful conclusion can't make an unreadable result count.
    expect(deriveCiStatus('success', result)).toEqual({ status: 'failed', reason: 'invalid result artifact' });
  });

  it('AC-30: JSON that fails CiResultArtifact → invalid', () => {
    // A wrong type (string count) fails the schema.
    expect(readResult({ status: 'ok', text: JSON.stringify({ ...ARTIFACT, findings_count: 'three' }) })).toEqual({
      status: 'invalid',
    });
    // A missing required field fails the schema.
    const { agent: _agent, ...noAgent } = ARTIFACT;
    expect(readResult({ status: 'ok', text: JSON.stringify(noAgent) })).toEqual({ status: 'invalid' });
    // A JSON array is not an artifact.
    expect(readResult({ status: 'ok', text: '[]' })).toEqual({ status: 'invalid' });
  });
});

// ---------------------------------------------------------------- AC-31

describe('agentMismatch', () => {
  it('AC-31: an artifact naming another agent is a mismatch', () => {
    // Attribution stays with the installation; the mismatch is only flagged.
    expect(agentMismatch({ ...ARTIFACT, agent: 'Someone Else' }, 'Security Reviewer')).toBe(true);
  });

  it('AC-31: an artifact naming the installation agent is not a mismatch', () => {
    // The manifest name the runner echoes back matches the agent.
    expect(agentMismatch(ARTIFACT, 'Security Reviewer')).toBe(false);
  });
});

// ---------------------------------------------------------------- blockers (AC-27)

describe('artifactBlockers', () => {
  it('AC-27: blockers follow the agent fail-on level over the artifact severity counts', () => {
    // 1 critical, 1 warning, 1 suggestion (ARTIFACT).
    expect(artifactBlockers(ARTIFACT, 'never')).toBe(0);
    expect(artifactBlockers(ARTIFACT, 'critical')).toBe(1);
    expect(artifactBlockers(ARTIFACT, 'warning')).toBe(2);
    expect(artifactBlockers(ARTIFACT, 'any')).toBe(3);
  });

  it('AC-27: an artifact without severity counts gives unknown blockers', () => {
    // Without counts the gate can't be recomputed, so blockers stay null rather than 0.
    expect(artifactBlockers({ ...ARTIFACT, critical: null, warning: undefined }, 'critical')).toBeNull();
  });
});

// ---------------------------------------------------------------- isGithubUrl

describe('isGithubUrl', () => {
  it('AC-26: only https://github.com/ URLs are kept as run links', () => {
    // A GitHub Actions run link is kept.
    expect(isGithubUrl('https://github.com/acme/api/actions/runs/1')).toBe(true);
    // Script, other hosts, look-alike hosts, plain http and missing values are not.
    expect(isGithubUrl('javascript:alert(1)')).toBe(false);
    expect(isGithubUrl('https://github.com.evil.io/acme')).toBe(false);
    expect(isGithubUrl('https://evil.io/https://github.com/')).toBe(false);
    expect(isGithubUrl('http://github.com/acme/api')).toBe(false);
    expect(isGithubUrl(null)).toBe(false);
    expect(isGithubUrl(undefined)).toBe(false);
  });
});
