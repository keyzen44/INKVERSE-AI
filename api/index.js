/*
 * Single Vercel Function entry point. All /api/* paths are rewritten here by
 * vercel.json; server/vercel.js restores the path and delegates to the same
 * Express application used by `npm start`.
 */
import handler from '../server/vercel.js';

export default handler;
