import { route } from '../../src/api/vercel.js';

const handlers = route('avatar');
export const GET = handlers.GET;
export const HEAD = handlers.HEAD;
export const OPTIONS = handlers.OPTIONS;
