import { sql } from 'kysely';
import { jsonArrayFrom } from 'kysely/helpers/postgres';
import { replicaDb } from '../../config/database';
import { TeamProfileError } from '../teams/directory';
import {
  gamesWithParticipants,
  wallTime,
  instant,
  midnight,
  iso,
  basketballDate,
  utc,
} from './fixtures';
import { continuation, cursor, unavailable } from './selectors';
import { PregameFeatures, PregameFeature, PregameInputs } from './types';

// Add a season here and to data availability together after operator reconciliation.
const publishedFeatureSeasons = new Set([
  2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026,
  2027,
]);

interface Options {
  season: number;
  gameId?: number;
  teamId?: number;
  date?: string;
  cursor?: string;
}
function featureKeys(
  { gameId, season, teamId, date }: Options,
  after: ReturnType<typeof continuation>,
  limit: number,
) {
  if (gameId)
    return replicaDb
      .selectFrom('game')
      .select('id as gameId')
      .select((eb) => eb.cast<Date>(eb.val(null), 'timestamptz').as('keyTime'))
      .where('id', '=', gameId)
      .where('season', '=', season);

  let keys = replicaDb
    .selectFrom('gamePregameFeature')
    .select(['gameId', 'tipoff as keyTime'])
    .distinct()
    .where('season', '=', season)
    .where('withdrawnAt', 'is', null);
  if (teamId) keys = keys.where('teamId', '=', teamId);
  if (date)
    keys = keys
      .where('tipoff', '>=', midnight(date))
      .where('tipoff', '<', midnight(date, 1));
  if (after)
    keys = keys.where((eb) =>
      eb(
        eb.refTuple('tipoff', 'gameId'),
        '>',
        eb.tuple(instant(after.tipoff), eb.val(after.gameId)),
      ),
    );
  return keys
    .orderBy('keyTime')
    .orderBy('gameId')
    .limit(limit + 1);
}

// Locate games by the requested team, then read both active rows and the live
// fixture together so a correction cannot split the pair across reads.
async function readCandidates(
  options: Options,
  after: ReturnType<typeof continuation>,
  limit: number,
) {
  const fixtures = gamesWithParticipants()
    .select([
      'g.id',
      'g.season',
      'g.seasonType',
      'g.status',
      'g.startTimeTbd',
      'g.venueId',
      'g.neutralSite',
      'g.conferenceGame',
      'pair.oriented',
      'pair.member',
      'pair.unresolved',
      'pair.sides',
    ])
    .select((eb) => [
      basketballDate(eb.ref('g.startDate'), eb.ref('g.startTimeTbd')).as(
        'basketballDate',
      ),
      wallTime(eb.ref('g.startDate')).as('tipoff'),
      eb('g.startDate', '>', utc(eb.fn<Date>('statement_timestamp'))).as(
        'upcoming',
      ),
    ]);
  return replicaDb
    .selectFrom(featureKeys(options, after, limit).as('k'))
    .leftJoin(fixtures.as('fixture'), 'fixture.id', 'k.gameId')
    .selectAll('fixture')
    .select('k.gameId')
    .select((eb) => [
      iso(eb.ref('k.keyTime')).as('keyTime'),
      jsonArrayFrom(
        eb
          .selectFrom('gamePregameFeature as f')
          .whereRef('f.gameId', '=', 'k.gameId')
          .where('f.withdrawnAt', 'is', null)
          .orderBy('f.teamId')
          .select([
            'f.gameId',
            'f.teamId',
            'f.opponentId',
            'f.season',
            'f.seasonType',
            'f.isHome',
            'f.neutralSite',
            'f.conferenceGame',
            'f.venueId',
            'f.origin',
          ])
          .select((b) => {
            const target = sql<Date>`(${b.ref('f.tipoff')}-interval '15 minutes')`;
            return [
              b.cast<string>('f.inputs', 'text').as('inputs'),
              b.cast<string>('f.basketballDate', 'text').as('basketballDate'),
              iso(b.ref('f.tipoff')).as('tipoff'),
              iso(b.ref('f.observedAt')).as('observedAt'),
              iso(b.ref('f.writtenAt')).as('writtenAt'),
              iso(target).as('targetAt'),
              iso(b.fn.coalesce('f.observedAt', target)).as('cutoffAt'),
            ];
          })
          .$narrowType<Pick<PregameFeature, 'origin' | 'seasonType'>>(),
      ).as('features'),
    ])
    .orderBy('k.keyTime')
    .orderBy('k.gameId')
    .execute();
}
type Candidate = Awaited<ReturnType<typeof readCandidates>>[number];

export function featureReason(
  g: Candidate,
  pair: PregameFeature[],
): PregameFeatures['reason'] {
  if (g.status === 'cancelled' || g.status === 'postponed') return 'hidden';
  if (
    !g.oriented ||
    !g.sides ||
    !g.member ||
    g.unresolved ||
    (g.seasonType !== 'regular' && g.seasonType !== 'postseason')
  )
    return 'ineligible';
  if (!pair.length) {
    if (g.status === 'scheduled' && g.tipoff && (g.upcoming || g.startTimeTbd))
      return g.startTimeTbd ? 'time_tbd' : 'scheduled';
    return 'missing_capture';
  }
  const [a, b] = pair;
  if (
    pair.length !== 2 ||
    a.teamId !== b.opponentId ||
    b.teamId !== a.opponentId ||
    a.isHome === b.isHome ||
    a.origin !== b.origin ||
    a.writtenAt !== b.writtenAt ||
    a.observedAt !== b.observedAt ||
    a.season !== b.season ||
    a.seasonType !== b.seasonType ||
    a.tipoff !== b.tipoff ||
    a.basketballDate !== b.basketballDate ||
    a.neutralSite !== b.neutralSite ||
    a.venueId !== b.venueId ||
    a.conferenceGame !== b.conferenceGame ||
    !a.market ||
    !b.market ||
    a.market.providerId !== b.market.providerId ||
    a.market.provider !== b.market.provider ||
    a.market.timing !== b.market.timing ||
    a.market.observedAt !== b.market.observedAt ||
    a.market.total !== b.market.total ||
    a.market.unverifiedTotal !== b.market.unverifiedTotal ||
    a.market.spread !== (b.market.spread === null ? null : -b.market.spread) ||
    a.market.unverifiedSpread !==
      (b.market.unverifiedSpread === null ? null : -b.market.unverifiedSpread)
  )
    return 'invalid_pair';
  if (
    g.startTimeTbd ||
    a.tipoff !== g.tipoff ||
    a.basketballDate !== g.basketballDate ||
    a.season !== g.season ||
    a.seasonType !== g.seasonType ||
    a.neutralSite !== g.neutralSite ||
    a.venueId !== g.venueId ||
    a.conferenceGame !== g.conferenceGame ||
    (a.origin === 'replay' && g.status !== 'final') ||
    pair.some((r) => r.teamId !== g.sides![r.isHome ? 0 : 1].teamId)
  )
    return 'fixture_changed';
  return null;
}

export async function getPregameFeatures(
  options: Options,
): Promise<PregameFeatures> {
  const { season, gameId, teamId, date } = options;
  const filters = {
    season,
    gameId: gameId ?? null,
    teamId: teamId ?? null,
    date: date ?? null,
  };
  const operation = 'GetPregameFeatures';
  let after = continuation(options.cursor, operation, filters);
  if (!publishedFeatureSeasons.has(season))
    throw new TeamProfileError(
      422,
      'Pregame features are not released for this season.',
    );
  const result: PregameFeatures = {
    season,
    availability: null,
    reason: null,
    rows: [],
    nextCursor: null,
  };
  const limit = teamId ? 500 : 250;
  let accepted = 0;
  do {
    let candidates: Candidate[];
    try {
      candidates = await readCandidates(options, after, limit);
    } catch {
      unavailable();
    }
    if (gameId && !candidates.length)
      throw new TeamProfileError(404, 'Game unavailable.');
    for (const g of candidates) {
      const pair: PregameFeature[] = g.features.map(({ inputs, ...row }) => ({
        ...(JSON.parse(inputs) as PregameInputs),
        ...row,
      }));
      const reason = featureReason(g, pair);
      if (gameId) {
        result.reason = reason;
        result.availability = !reason
          ? 'available'
          : ['scheduled', 'time_tbd'].includes(reason)
            ? 'pending'
            : 'withheld';
      }
      if (reason) {
        if (pair.length)
          console.error('[pregame-features] withheld', g.gameId, reason);
        continue;
      }
      if (
        pair[0].season !== season ||
        (date && pair[0].basketballDate !== date)
      )
        continue;
      if (
        gameId &&
        after &&
        (pair[0].tipoff < after.tipoff! ||
          (pair[0].tipoff === after.tipoff && gameId <= after.gameId))
      )
        continue;
      const selected = teamId ? pair.filter((r) => r.teamId === teamId) : pair;
      if (!selected.length) continue;
      if (accepted === limit) {
        const last = result.rows[result.rows.length - 1];
        result.nextCursor = cursor(operation, filters, [
          last.tipoff,
          last.gameId,
        ]);
        return result;
      }
      result.rows.push(...selected);
      accepted++;
    }
    if (candidates.length <= limit) break;
    const last = candidates[candidates.length - 1];
    after = { tbd: false, tipoff: last.keyTime, gameId: last.gameId };
  } while (true);
  return result;
}
