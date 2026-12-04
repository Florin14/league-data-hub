import { route } from '../../src/api/vercel.js';

const handlers = route('competitions');
export const GET = handlers.GET;
export const HEAD = handlers.HEAD;
export const OPTIONS = handlers.OPTIONS;
