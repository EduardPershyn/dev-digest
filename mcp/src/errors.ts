/**
 * Errors a tool can show to the model. Claude Code shows only the text of a failed
 * call, so every message says what failed AND what to do next.
 */

/** A failure whose message already names a next step. */
export class ToolError extends Error {
  override readonly name: string = 'ToolError';

  constructor(problem: string, nextStep: string) {
    super(`${problem} ${nextStep}`);
  }
}

/** No HTTP answer: the API is not running, or it did not answer in time. */
export class ApiUnreachableError extends ToolError {
  override readonly name = 'ApiUnreachableError';
}

/** The API answered with an error envelope (`{ error: { code, message } }`). */
export class ApiError extends ToolError {
  override readonly name = 'ApiError';

  constructor(
    readonly status: number,
    readonly code: string,
    readonly apiMessage: string,
  ) {
    super(`The DevDigest API answered ${status} (${code}): ${apiMessage}.`, nextStepFor(status));
  }
}

/** Worth another try later: no answer, rate limited, or a server-side failure. */
export function isTransient(err: unknown): boolean {
  if (err instanceof ApiUnreachableError) return true;
  return err instanceof ApiError && (err.status === 429 || err.status >= 500);
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

/** The text of any thrown value. */
export function errorText(err: unknown): string {
  if (err instanceof ToolError) return err.message;
  const message = err instanceof Error ? err.message : String(err);
  return `Unexpected failure in the DevDigest MCP server: ${message}. Report it to the user; do not guess a result.`;
}

function nextStepFor(status: number): string {
  if (status === 429) return 'The studio shares this limit. Wait a minute, then retry.';
  if (status === 404) return 'Check the arguments with the user, then retry.';
  if (status >= 500) return 'Retry once; if it fails again, tell the user to check the API log.';
  return 'Correct the arguments, then retry.';
}
