import { route } from '../../src/api/vercel.js';

const handlers = route('club');
export const GET = handlers.GET;
export const HEAD = handlers.HEAD;
export const OPTIONS = handlers.OPTIONS;
