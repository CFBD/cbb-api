import {
  sql,
  expressionBuilder,
  type Expression,
  type InferResult,
} from 'kysely';
import { jsonBuildObject } from 'kysely/helpers/postgres';
import { replicaDb } from '../../config/database';
import { TeamProfileError } from '../teams/directory';
import { GameDetails, GameParticipant, GameIssue } from './types';
import {
  eastern,
  lastScheduleSeason,
  seasonNow,
  optional,
  unavailable,
} from './selectors';

const time = expressionBuilder();
export const instant = (value: string | null) =>
  time.cast<Date>(time.val(value), 'timestamptz');
export const utc = (date: Expression<Date | null>) =>
  time.fn<Date>('timezone', [time.val('UTC'), date]);
export const easternTime = (date: Expression<Date>) =>
  time.fn<Date>('timezone', [time.val('America/New_York'), date]);

// Confirmed starts are UTC wall times. TBD starts carry only a calendar date.
export function basketballDate(
  start: Expression<Date>,
  tbd: Expression<boolean>,
) {
  const day = time
    .case()
    .when(tbd)
    .then(start)
    .else(easternTime(utc(start)))
    .end();
  return time.cast<string>(time.cast(day, 'date'), 'text');
}
export const calendarStart = (day: string, offset: number) =>
  sql<Date>`(${day}::date + ${offset}::int)::timestamp`;
export const midnight = (day: string, offset = 0) =>
  easternTime(calendarStart(day, offset));

// Cursor timestamps preserve microseconds. Profile timestamps use milliseconds.
export const wallTime = (
  date: Expression<Date>,
  precision: 'US' | 'MS' = 'US',
) =>
  time.fn<string>('to_char', [
    date,
    time.val(`YYYY-MM-DD"T"HH24:MI:SS.${precision}"Z"`),
  ]);
export const iso = (date: Expression<Date | null>) => wallTime(utc(date));

// Collapse overlapping memberships before counting the two participants.
export function gamesWithParticipants() {
  return replicaDb.selectFrom('game as g').innerJoinLateral(
    (eb) => {
      const sides = eb
        .selectFrom('gameTeam as gt')
        .leftJoin('team as t', 't.id', 'gt.teamId')
        .leftJoin('conferenceTeam as ct', (join) =>
          join
            .onRef('ct.teamId', '=', 'gt.teamId')
            .onRef('ct.startYear', '<=', 'g.season')
            .on((b) =>
              b.or([
                b('ct.endYear', 'is', null),
                b('ct.endYear', '>=', b.ref('g.season')),
              ]),
            ),
        )
        .leftJoin('conference as c', 'c.id', 'ct.conferenceId')
        .whereRef('gt.gameId', '=', 'g.id')
        .groupBy(['gt.id', 't.id'])
        .select([
          'gt.teamId',
          'gt.isHome',
          'gt.seed',
          'gt.points',
          'gt.startElo',
          't.school',
          't.sourceId',
        ])
        .$narrowType<{ school: string }>()
        .select((b) => {
          const affiliations = b.fn.count<number>('c.id').distinct();
          return [
            b('t.sourceId', 'in', ['-1', '-2']).as('placeholder'),
            b(affiliations, '>', 0).$castTo<boolean>().as('member'),
            b(affiliations, '>', 1).as('conflict'),
            b
              .case()
              .when(affiliations, '=', 1)
              .then(b.fn.min('c.id'))
              .end()
              .as('conferenceId'),
            b
              .case()
              .when(affiliations, '=', 1)
              .then(b.fn.min('c.abbreviation'))
              .end()
              .as('conference'),
          ];
        });
      return eb
        .selectFrom(sides.as('side'))
        .select((b) => [
          b
            .and([
              b(b.fn.countAll<number>(), '=', 2),
              b(b.fn.count<number>('side.teamId').distinct(), '=', 2),
              b(b.fn.count<number>('side.isHome').distinct(), '=', 2),
              b(
                b.fn
                  .count<number>('side.school')
                  .filterWhere('side.school', '<>', '')
                  .filterWhere('side.teamId', '>', 0),
                '=',
                2,
              ),
            ])
            .as('oriented'),
          b.fn
            .agg<boolean>('bool_or', [
              b.and([b.ref('side.member'), b.not('side.placeholder')]),
            ])
            .as('member'),
          b.fn.agg<boolean>('bool_or', ['side.conflict']).as('conflict'),
          b.fn.agg<boolean>('bool_or', ['side.placeholder']).as('unresolved'),
          b.fn.jsonAgg('side').orderBy('side.isHome', 'desc').as('sides'),
        ])
        .as('pair');
    },
    (join) => join.onTrue(),
  );
}

export function visibleGames() {
  return gamesWithParticipants()
    .where('g.season', '>=', 2014)
    .where('g.season', '<=', lastScheduleSeason())
    .where('g.seasonType', 'in', ['regular', 'postseason'])
    .where('g.status', 'in', ['scheduled', 'in_progress', 'final']);
}
export type Fixture = InferResult<ReturnType<typeof core>>[number];
export function core() {
  return visibleGames()
    .leftJoin('tournament as tr', 'tr.id', 'g.tournamentId')
    .leftJoin('venue as v', 'v.id', 'g.venueId')
    .select([
      'g.id as gameId',
      'g.season',
      'g.seasonType',
      'g.status',
      'g.startTimeTbd',
      'g.neutralSite',
      'g.conferenceGame',
      'tr.shortName as tournament',
    ])
    .selectAll('pair')
    .select((eb) => {
      const date = basketballDate(
        eb.ref('g.startDate'),
        eb.ref('g.startTimeTbd'),
      );
      return [
        date.as('basketballDate'),
        eb
          .case()
          .when('g.startTimeTbd', '=', false)
          .then(wallTime(eb.ref('g.startDate')))
          .end()
          .as('tipoff'),
        iso(easternTime(eb.cast<Date>(date, 'timestamp'))).as('dayStart'),
        iso(eb.fn<Date>('statement_timestamp')).as('statusCheckedAt'),
        eb
          .case()
          .when('v.id', 'is not', null)
          .then(
            jsonBuildObject({
              id: eb.ref('v.id'),
              name: eb.ref('v.name'),
              city: eb.ref('v.city'),
              state: eb.ref('v.state'),
            }),
          )
          .end()
          .as('venue'),
      ];
    })
    .$narrowType<Pick<GameDetails, 'seasonType' | 'status' | 'venue'>>();
}

export async function lookup(gameId: number) {
  let row;
  try {
    row = await core().where('g.id', '=', gameId).executeTakeFirst();
  } catch {
    unavailable();
  }
  if (!row || (row.oriented && !row.member))
    throw new TeamProfileError(404, 'Game unavailable.');
  if (!row.oriented) unavailable();
  return row;
}

export function details(row: Fixture, today = eastern()): GameDetails {
  const {
    gameId,
    season,
    seasonType,
    basketballDate,
    tipoff,
    startTimeTbd,
    status,
    statusCheckedAt,
    neutralSite,
    conferenceGame,
    tournament,
    venue,
  } = row;
  function participant(side: Fixture['sides'][number]): GameParticipant {
    const {
      teamId,
      school,
      sourceId,
      member,
      conferenceId,
      conference,
      seed,
      points,
    } = side;
    const pending = sourceId === '-1' || sourceId === '-2';
    return {
      rank: null,
      pollState: 'unavailable',
      ...(pending
        ? {
            teamId: null,
            school: 'TBD',
            sourceId: null,
            member: false,
            conferenceId: null,
            conference: null,
            seed: null,
            points: null,
          }
        : {
            teamId,
            school,
            sourceId,
            member,
            conferenceId,
            conference,
            seed,
            points: status === 'final' ? points : null,
          }),
    };
  }
  return {
    gameId,
    season,
    seasonLabel: `${season - 1}–${String(season).slice(-2)}`,
    seasonType,
    basketballDate,
    tipoff,
    startTimeTbd,
    status,
    statusCheckedAt,
    neutralSite,
    conferenceGame,
    tournament,
    venue,
    home: participant(row.sides[0]),
    away: participant(row.sides[1]),
    pollDate: null,
    detailReason:
      status === 'final'
        ? 'final'
        : row.unresolved
          ? 'unresolved_participant'
          : !basketballDate
            ? 'date_unknown'
            : status === 'scheduled' &&
                (season < seasonNow() || basketballDate < today)
              ? 'status_unconfirmed'
              : null,
  };
}

async function polls(games: GameDetails[], today: string) {
  const date = games[0].basketballDate;
  if (!date) return [];
  const seasons = [...new Set(games.map((g) => g.season))];
  const latest = replicaDb
    .selectFrom('poll as p')
    .innerJoin('pollType as pt', 'pt.id', 'p.pollTypeId')
    .distinctOn('p.season')
    .select(['p.id', 'p.season'])
    .select((eb) =>
      eb.cast<string>(eb.cast('p.pollDate', 'date'), 'text').as('date'),
    )
    .where((eb) => eb.fn<string>('lower', ['pt.shortName']), '=', 'ap poll')
    .where('p.season', 'in', seasons)
    .where(
      (eb) => eb.cast<string>('p.pollDate', 'date'),
      '<=',
      date < today ? date : today,
    )
    .orderBy('p.season')
    .orderBy((eb) => eb.cast('p.pollDate', 'date'), 'desc')
    .orderBy(
      (eb) =>
        eb
          .case('p.seasonType')
          .when('postseason')
          .then(2)
          .when('regular')
          .then(1)
          .else(0)
          .end(),
      'desc',
    )
    .orderBy('p.week', 'desc')
    .orderBy('p.id', 'desc');
  return replicaDb
    .selectFrom(latest.as('latest'))
    .leftJoin('pollRank as r', (join) =>
      join
        .onRef('r.pollId', '=', 'latest.id')
        .on('r.rank', '>=', 1)
        .on('r.rank', '<=', 25),
    )
    .select(['latest.season', 'latest.date', 'r.teamId', 'r.rank'])
    .execute();
}

export async function enrich(
  games: GameDetails[],
  schedule: boolean,
  issues: GameIssue[],
  today = eastern(),
) {
  const ids = games.map((g) => g.gameId);
  const [ranks, media, lines] = await Promise.all([
    optional('poll', () => polls(games, today), issues),
    optional(
      'broadcasts',
      () =>
        replicaDb
          .selectFrom('gameMedia')
          .distinct()
          .select(['gameId', 'mediaType as type', 'name'])
          .where('gameId', 'in', ids)
          .orderBy('gameId')
          .orderBy('mediaType')
          .orderBy('name')
          .execute(),
      issues,
    ),
    optional(
      'market',
      () =>
        replicaDb
          .selectFrom('gameLine')
          .distinctOn('gameId')
          .select([
            'gameId',
            'lineProviderId',
            'spread',
            'overUnder',
            'homeMoneyline',
            'awayMoneyline',
          ])
          .where('gameId', 'in', ids)
          .where('lineProviderId', 'in', [5, 6])
          .where((eb) =>
            eb.or([
              eb('spread', 'is not', null),
              eb('overUnder', 'is not', null),
              eb('homeMoneyline', 'is not', null),
              eb('awayMoneyline', 'is not', null),
            ]),
          )
          .orderBy('gameId')
          .orderBy('lineProviderId', 'desc')
          .orderBy('id', 'desc')
          .execute(),
      issues,
    ),
  ]);
  return games.map((game) => {
    const poll = ranks?.filter((r) => r.season === game.season) ?? [];
    game.pollDate = poll[0]?.date ?? null;
    for (const side of [game.home, game.away]) {
      if (side.teamId && poll.some((p) => p.rank !== null)) {
        side.rank = poll.find((p) => p.teamId === side.teamId)?.rank ?? null;
        side.pollState = side.rank ? 'ranked' : 'unranked';
      }
    }
    const broadcasts = (media ?? [])
      .filter((m) => m.gameId === game.gameId)
      .map(({ type, name }) => ({ type, name }));
    const show =
      !schedule ||
      (!game.detailReason &&
        game.status === 'scheduled' &&
        (game.tipoff
          ? Date.parse(game.tipoff) > Date.now()
          : game.basketballDate! > today));
    const line = show && lines?.find((l) => l.gameId === game.gameId);
    const market = line
      ? {
          providerId: line.lineProviderId,
          provider: line.lineProviderId === 6 ? 'DraftKings' : 'Bovada',
          homeSpread: line.spread === null ? null : Number(line.spread),
          total: line.overUnder === null ? null : Number(line.overUnder),
          homeMoneyline:
            line.homeMoneyline === null ? null : Number(line.homeMoneyline),
          awayMoneyline:
            line.awayMoneyline === null ? null : Number(line.awayMoneyline),
          quoteAt: null,
        }
      : null;
    return { broadcasts, market };
  });
}
