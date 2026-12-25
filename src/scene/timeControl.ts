/**
 * Debug-only slow-motion factor used by the automated cinematic capture (see scripts/playtest.cjs).
 * 1 = normal speed. It scales the battle clock, the camera director and transient UI timers together,
 * so nothing changes for players unless the debug handle explicitly sets it.
 */
export const timeControl = { scale: 1 };
