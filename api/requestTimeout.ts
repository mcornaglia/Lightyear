/**
 * A zero timeout keeps the request open until the remote service responds.
 * Positive values are user-selected cutoffs in milliseconds. The upper bound
 * is set by JavaScript's timer implementation, not by a Lightyear policy.
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 0;
export const MAX_REQUEST_TIMEOUT_MS = 2_147_483_647;
export const MIN_REQUEST_TIMEOUT_MS = 0;
