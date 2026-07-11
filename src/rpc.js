// Single module deciding where API calls go: the '#engine' alias is bound at
// build time in vite.config.js to src/engine/local.js (standalone) or
// src/engine/remote.js (server build).

export { rpc } from '#engine';

export const IS_STANDALONE = !!import.meta.env.VITE_STANDALONE;
