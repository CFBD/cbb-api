import { expressionBuilder } from 'kysely';
import type { DB, Game } from '../../config/types/db';
import { replicaDb } from '../../config/database';
import { winner, conflict, spreadProviders } from '../teams/results';
import { CountRecord } from '../teams/seasonOverviewTypes';
import {
  basketballDate,
  Fixture,
  utc,
  instant,
  wallTime,
  easternTime,
} from './fixtures';
import { PreviewMeeting, PreviewTeam } from './types';

export interface Prior extends PreviewMeeting {
  start: string;
  conferenceGame: boolean;
  spread: number | null;
  eligible: boolean;
  unsafeElo: boolean;
  intervening: boolean;
  ambiguous: boolean;
}
function meetings(gameId: number) {
  return replicaDb
    .selectFrom('game as g')
    .innerJoin('gameTeam as a', 'a.gameId', 'g.id')
    .leftJoin('gameTeam as b', (join) =>
      join.onRef('b.gameId', '=', 'g.id').onRef('b.teamId', '<>', 'a.teamId'),
    )
    .where('g.id', '<>', gameId)
    .select([
      'g.id as gameId',
      'g.season',
      'g.neutralSite',
      'a.teamId as team1Id',
      'b.teamId as team2Id',
      'a.points as team1Score',
      'b.points as team2Score',
    ])
    .select((eb) => [
      basketballDate(eb.ref('g.startDate'), eb.ref('g.startTimeTbd')).as(
        'basketballDate',
      ),
      eb
        .case()
        .when('a.isHome', '<>', eb.ref('b.isHome'))
        .then(
          eb
            .case()
            .when('a.isHome', '=', true)
            .then(eb.ref('a.teamId'))
            .else(eb.ref('b.teamId'))
            .end(),
        )
        .end()
        .as('homeTeamId'),
      winner.as('winnerId'),
      conflict.as('scoreConflict'),
    ])
    .orderBy('g.startDate', 'desc')
    .orderBy('g.id', 'desc');
}

// Only count a time-TBD final once its entire Eastern day has passed.
function earlier(cutoff: string) {
  const eb = expressionBuilder<{ g: Game }, 'g'>();
  const at = instant(cutoff);
  return eb
    .case()
    .when('g.startTimeTbd', '=', true)
    .then(
      eb(
        eb.cast<Date>('g.startDate', 'date'),
        '<',
        eb.cast<Date>(easternTime(at), 'date'),
      ),
    )
    .else(eb('g.startDate', '<', utc(at)))
    .end();
}

function participantCount() {
  const eb = expressionBuilder<DB & { g: Game }, 'g'>();
  return eb
    .selectFrom('gameTeam')
    .whereRef('gameTeam.gameId', '=', 'g.id')
    .select((b) => b.fn.countAll<number>().as('count'));
}

// Pending games affect rest. Same-time finals can affect the target's starting Elo.
export async function priorGames(
  game: Fixture,
  cutoff: string,
): Promise<Prior[]> {
  const rows = await meetings(game.gameId)
    .leftJoin('team as t', 't.id', 'b.teamId')
    .where(
      'a.teamId',
      'in',
      game.sides.map((s) => s.teamId),
    )
    .where('g.season', '=', game.season)
    .where('g.status', 'in', ['final', 'scheduled', 'in_progress'])
    .where((eb) =>
      eb.or([
        eb('g.startDate', 'is', null),
        eb('g.startDate', '<=', utc(instant(game.tipoff ?? game.dayStart))),
      ]),
    )
    .select([
      't.school as opponentName',
      't.sourceId',
      'g.conferenceGame',
      'g.status',
      'g.seasonType',
      'g.startTimeTbd',
    ])
    .select((eb) => [
      wallTime(eb.ref('g.startDate'), 'MS').as('start'),
      earlier(cutoff).as('beforeCutoff'),
      participantCount().as('participants'),
      eb(
        eb.refTuple('g.startDate', 'g.id'),
        '<',
        eb.tuple(utc(instant(game.tipoff)), eb.val(game.gameId)),
      ).as('beforeTarget'),
      eb
        .selectFrom('gameLine')
        .select('spread')
        .whereRef('gameLine.gameId', '=', 'g.id')
        .where('spread', 'is not', null)
        .where('lineProviderId', 'in', spreadProviders)
        .orderBy((b) =>
          b.fn('array_position', [
            b.val(spreadProviders),
            b.cast('lineProviderId', 'integer'),
          ]),
        )
        .limit(1)
        .as('spread'),
    ])
    .execute();
  return rows.map((r) => {
    const final = r.status === 'final';
    const counted = r.seasonType === 'regular' || r.seasonType === 'postseason';
    const valid =
      r.participants === 2 &&
      r.homeTeamId !== null &&
      r.sourceId !== null &&
      !['-1', '-2'].includes(r.sourceId);
    const scored = r.team1Score !== null && r.team2Score !== null;
    return {
      ...r,
      team2Id: r.team2Id!,
      spread: r.spread === null ? null : Number(r.spread),
      eligible: final && counted && !!r.beforeCutoff && valid,
      unsafeElo:
        final &&
        (!r.start ||
          (!!r.beforeTarget && (!valid || (scored && !r.beforeCutoff)))),
      intervening: !final && counted,
      ambiguous:
        final &&
        (!r.start ||
          !valid ||
          !r.seasonType ||
          (r.startTimeTbd && !r.beforeCutoff)),
    };
  });
}
export async function series(game: Fixture, cutoff: string) {
  const [home, away] = game.sides;
  const rows = await meetings(game.gameId)
    .where('a.teamId', '=', home.teamId)
    .where('b.teamId', '=', away.teamId)
    .where('g.status', '=', 'final')
    .where('g.seasonType', 'in', ['regular', 'postseason'])
    .where('g.season', '>=', 1949)
    .where('g.season', '<=', game.season)
    .where(earlier(cutoff))
    .where(participantCount(), '=', 2)
    .select((eb) => eb.val(null).as('opponentName'))
    .$narrowType<{ team2Id: number }>()
    .execute();
  const team1Wins = rows.filter((r) => r.winnerId === home.teamId).length;
  const team2Wins = rows.filter((r) => r.winnerId === away.teamId).length;
  const streakTeamId = rows[0]?.winnerId ?? null;
  let streakWins = 0;
  while (streakTeamId && rows[streakWins]?.winnerId === streakTeamId)
    streakWins++;
  return {
    team1Wins,
    team2Wins,
    unresolved: rows.length - team1Wins - team2Wins,
    streakTeamId,
    streakWins,
    meetings: rows.slice(0, 5),
  };
}
function record(rows: Prior[]): CountRecord {
  const wins = rows.filter((r) => r.winnerId === r.team1Id).length;
  const losses = rows.filter((r) => r.winnerId === r.team2Id).length;
  return {
    games: rows.length,
    wins,
    losses,
    unresolved: rows.length - wins - losses,
  };
}
export function grade(rows: Prior[]) {
  const ats = {
    eligibleGames: rows.length,
    games: 0,
    atsWins: 0,
    atsLosses: 0,
    atsPushes: 0,
    missingSpreadGames: 0,
    unusableResultGames: 0,
  };
  for (const r of rows) {
    if (
      !r.winnerId ||
      !r.homeTeamId ||
      r.scoreConflict ||
      r.team1Score === null ||
      r.team2Score === null
    )
      ats.unusableResultGames++;
    else if (r.spread === null) ats.missingSpreadGames++;
    else {
      const margin =
        r.team1Score -
        r.team2Score +
        (r.homeTeamId === r.team1Id ? r.spread : -r.spread);
      ats.games++;
      if (margin > 0) ats.atsWins++;
      else if (margin < 0) ats.atsLosses++;
      else ats.atsPushes++;
    }
  }
  return ats;
}

export function teamResults(
  team: PreviewTeam,
  prior: Prior[],
  game: Fixture,
  index: number,
) {
  const side = game.sides[index];
  const rows = prior.filter((r) => r.team1Id === side.teamId);
  const finals = rows.filter((r) => r.eligible);
  if (side.member) {
    team.overall = record(finals);
    team.conference = record(finals.filter((r) => r.conferenceGame));
    team.ats = grade(finals);
  }
  team.recentResults = finals
    .slice(0, 5)
    .map(
      ({
        gameId,
        season,
        basketballDate,
        homeTeamId,
        team1Id,
        team2Id,
        team1Score,
        team2Score,
        winnerId,
        neutralSite,
        scoreConflict,
        opponentName,
      }) => ({
        gameId,
        season,
        basketballDate,
        homeTeamId,
        team1Id,
        team2Id,
        team1Score,
        team2Score,
        winnerId,
        neutralSite,
        scoreConflict,
        opponentName,
      }),
    );
  const last = finals[0];
  const gap = last
    ? (Date.parse(game.basketballDate!) - Date.parse(last.basketballDate)) /
      86400000
    : null;
  team.rest = {
    previousGameId: last?.gameId ?? null,
    previousDate: last?.basketballDate ?? null,
    days: gap === null ? null : Math.max(0, gap - 1),
    backToBack: gap === null ? null : gap === 1,
    provisional: rows.some((r) => r.intervening),
  };
  if (game.tipoff && !rows.some((r) => r.unsafeElo))
    team.startElo = side.startElo;
  return finals;
}
