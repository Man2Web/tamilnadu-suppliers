// Header names used by both the browser and the server part (plain data, no imports).
export const REQUEST_KEY_HEADER = "Idempotency-Key";
/** On a reply that was given back from the first request, not worked out again. */
export const REPLAY_HEADER = "Idempotent-Replay";
export const STATUS_HEADER = "Idempotency-Status";
export const STILL_SAVING = "in-progress";
