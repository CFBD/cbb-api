import { jsonArrayFrom } from 'kysely/helpers/postgres';
import { replicaDb } from '../../config/database';
import { TeamProfileError } from '../teams/directory';
import {
  visibleGames,
  calendarStart,
  instant,
  utc,
  basketballDate,
  midnight,
  core,
  details,
  enrich,
} from './fixtures';
import {
  continuation,
  cursor,
  invalid,
  eastern,
  lastScheduleSeason,
  unavailable,
} from './selectors';
import { GameSchedule, GameIssue } from './types';

const boundary = (date: string, offset: number, tbd: boolean) =>
  tbd ? calendarStart(date, offset) : utc(midnight(date, offset));

async function nextDay(day: string) {
  const end = `${lastScheduleSeason()}-10-01`;
  const first = (tbd: boolean) =>
    visibleGames()
      .select((eb) =>
        basketballDate(eb.ref('g.startDate'), eb.ref('g.startTimeTbd')).as(
          'day',
        ),
      )
      .where('pair.oriented', '=', true)
      .where('pair.member', '=', true)
      .where('g.startTimeTbd', '=', tbd)
      .where('g.startDate', '>=', boundary(day, 1, tbd))
      .where('g.startDate', '<', boundary(end, 0, tbd))
      .orderBy('g.startDate')
      .limit(1);
  const row = await replicaDb
    .selectNoFrom((eb) =>
      eb.fn<string | null>('least', [first(false), first(true)]).as('date'),
    )
    .executeTakeFirstOrThrow();
  return row.date;
}

export async function getGameSchedule(
  date?: string,
  token?: string,
): Promise<GameSchedule> {
  if (date && (date < '2013-10-01' || date >= `${lastScheduleSeason()}-10-01`))
    throw new TeamProfileError(422, 'Unsupported schedule date.');
  if (token && !date) invalid('cursor');
  const today = eastern();
  let day = date ?? today;
  const after = continuation(token, 'GetGameSchedule', { date: day });
  const result: GameSchedule = {
    date: day,
    selection: date ? 'explicit' : 'today',
    nextDate: null,
    assembledAt: new Date().toISOString(),
    coverage: {
      visibleGames: 0,
      malformedGames: 0,
      unresolvedGames: 0,
      affiliationConflicts: 0,
    },
    games: [],
    nextCursor: null,
  };
  async function load() {
    const slate = core().where((eb) =>
      eb.or(
        [false, true].map((tbd) =>
          eb.and([
            eb('g.startTimeTbd', '=', tbd),
            eb('g.startDate', '>=', boundary(day, 0, tbd)),
            eb('g.startDate', '<', boundary(day, 1, tbd)),
          ]),
        ),
      ),
    );
    const { games, ...coverage } = await replicaDb
      .with('slate', () => slate)
      .selectFrom('slate')
      .select((eb) => {
        const visible = eb.fn
          .countAll<number>()
          .filterWhere('oriented', '=', true)
          .filterWhere('member', '=', true);
        let page = eb
          .selectFrom('slate')
          .selectAll()
          .where('oriented', '=', true)
          .where('member', '=', true);
        if (after) {
          const { tbd, tipoff, gameId } = after;
          page = tbd
            ? page.where('startTimeTbd', '=', true).where('gameId', '>', gameId)
            : page.where((b) =>
                b.or([
                  b('startTimeTbd', '=', true),
                  b(
                    b.tuple(
                      b.cast<Date>('tipoff', 'timestamptz'),
                      b.ref('gameId'),
                    ),
                    '>',
                    b.tuple(instant(tipoff), b.val(gameId)),
                  ),
                ]),
              );
        }
        return [
          visible.as('visibleGames'),
          eb.fn
            .countAll<number>()
            .filterWhere('oriented', '=', false)
            .as('malformedGames'),
          visible.filterWhere('unresolved', '=', true).as('unresolvedGames'),
          visible.filterWhere('conflict', '=', true).as('affiliationConflicts'),
          jsonArrayFrom(
            page
              .orderBy('startTimeTbd')
              .orderBy('tipoff')
              .orderBy('gameId')
              .limit(501),
          ).as('games'),
        ];
      })
      .executeTakeFirstOrThrow();
    result.coverage = coverage;
    return games;
  }
  try {
    let rows = await load();
    result.nextDate = await nextDay(day);
    if (!date && !rows.length) {
      result.date = result.nextDate;
      if (!result.date)
        return {
          ...result,
          selection: 'none',
          coverage: {
            visibleGames: 0,
            malformedGames: 0,
            unresolvedGames: 0,
            affiliationConflicts: 0,
          },
        };
      day = result.date;
      result.selection = 'next';
      rows = await load();
      result.nextDate = await nextDay(day);
    }
    if (rows.length) {
      const games = rows.slice(0, 500).map((r) => details(r, today));
      const issues: GameIssue[] = [];
      const context = await enrich(games, true, issues, today);
      result.games = games.map((game, i) => ({
        ...game,
        ...context[i],
        issues: rows[i].conflict
          ? [...issues, { section: 'conference', reason: 'ambiguous' }]
          : issues,
      }));
      const last = games[games.length - 1];
      if (rows.length > 500)
        result.nextCursor = cursor('GetGameSchedule', { date: day }, [
          last.startTimeTbd,
          last.tipoff,
          last.gameId,
        ]);
    }
    return result;
  } catch (error) {
    console.error('[game-schedule]', error);
    unavailable();
  }
}
