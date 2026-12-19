import { isDeepStrictEqual } from 'node:util';
import { ValidateError } from 'tsoa';
import { TeamProfileError } from '../teams/directory';

export const seasonNow = (now = new Date()) =>
  now.getUTCFullYear() + Number(now.getUTCMonth() >= 9);
export const eastern = (now = new Date()) =>
  now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
export const lastScheduleSeason = () => seasonNow(); // Keep in sync with CBB_UPCOMING_SEASON at rollover.

export function invalid(field: string): never {
  throw new ValidateError(
    { [field]: { message: 'Invalid or repeated game selector.' } },
    'Invalid selector',
  );
}
const validId = (id: unknown): id is number =>
  typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 2147483647;
function validDate(value: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    !value.startsWith('0000') &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function selectors(query: Record<string, unknown>, allowed: string[]) {
  for (const [key, value] of Object.entries(query)) {
    if (!allowed.includes(key) || typeof value !== 'string' || !value)
      invalid(key);
    if (key === 'date') {
      if (!validDate(value)) invalid(key);
    } else if (
      key !== 'cursor' &&
      (!/^\d+$/.test(value) ||
        !validId(Number(value)) ||
        (key === 'season' && Number(value) > 32767))
    )
      invalid(key);
  }
}
type Operation = 'GetGameSchedule' | 'GetPregameFeatures';
type Filters = Record<string, string | number | null>;
export function cursor(
  operation: Operation,
  filters: Filters,
  after: unknown[],
) {
  return Buffer.from(JSON.stringify({ operation, filters, after })).toString(
    'base64url',
  );
}
export function continuation(
  token: string | undefined,
  operation: Operation,
  filters: Filters,
) {
  if (token === undefined) return;
  if (!/^[\w-]{1,1024}$/.test(token)) invalid('cursor');
  let decoded;
  try {
    const bytes = Buffer.from(token, 'base64url');
    if (bytes.toString('base64url') !== token) invalid('cursor');
    decoded = JSON.parse(bytes.toString());
  } catch {
    invalid('cursor');
  }
  if (
    decoded?.operation !== operation ||
    Object.keys(decoded).length !== 3 ||
    !isDeepStrictEqual(decoded.filters, filters) ||
    !Array.isArray(decoded.after)
  )
    invalid('cursor');
  const { after } = decoded;
  const schedule = operation === 'GetGameSchedule';
  const tbd = schedule && after[0];
  const [tipoff, gameId] = after.slice(-2);
  if (
    after.length !== (schedule ? 3 : 2) ||
    typeof tbd !== 'boolean' ||
    !validId(gameId) ||
    (tbd
      ? tipoff !== null
      : typeof tipoff !== 'string' ||
        !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?Z$/.test(
          tipoff,
        ) ||
        !validDate(tipoff.slice(0, 10)))
  )
    invalid('cursor');
  return { tbd, tipoff: tipoff as string | null, gameId };
}
export function unavailable(): never {
  throw new TeamProfileError(503, 'Game data temporarily unavailable.');
}
export async function optional<T>(
  section: string,
  read: () => Promise<T>,
  issues: import('./types').GameIssue[],
) {
  try {
    return await read();
  } catch {
    console.error('[game-preview] section unavailable', section);
    issues.push({ section, reason: 'source_error' });
    return null;
  }
}
