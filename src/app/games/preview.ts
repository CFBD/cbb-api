import { jsonArrayFrom } from 'kysely/helpers/postgres';
import { replicaDb } from '../../config/database';
import {
  details,
  enrich,
  Fixture,
  lookup,
  iso,
  utc,
  instant,
  wallTime,
} from './fixtures';
import { optional, unavailable } from './selectors';
import { priorGames, series, teamResults, Prior } from './previewResults';
import {
  isTeamSeasonOverview,
  isShooting,
} from '../teams/seasonOverviewPayload';
import { ProfilePlayer, UnitMetrics } from '../teams/seasonOverviewTypes';
import {
  GamePreview,
  GameIssue,
  PreviewTeam,
  PregameRatings,
  PreviewPlayer,
} from './types';

function blank(): PreviewTeam {
  return {
    overall: null,
    conference: null,
    ats: null,
    recentResults: [],
    rest: null,
    ratings: null,
    startElo: null,
    statsSeason: null,
    generatedAt: null,
    efficiency: null,
    shooting: null,
    opponentShooting: null,
    leaders: null,
  };
}

async function ratings(game: Fixture, cutoff: string) {
  if (!game.tipoff) return new Map<number, PregameRatings>();
  const date = (instant: string) =>
    new Date(Date.parse(instant) - 36000000).toISOString().slice(0, 10);
  const target = date(game.tipoff),
    available = date(cutoff);
  const rows = await replicaDb
    .selectFrom('teamRatingHistory')
    .distinctOn('teamId')
    .select(['teamId', 'games', 'offenseRank', 'defenseRank', 'netRank'])
    .select((eb) => [
      eb.cast<string>('ratingDate', 'text').as('date'),
      iso(eb.ref('createdAt')).as('createdAt'),
      eb.cast<number | null>('offense', 'double precision').as('offense'),
      eb.cast<number | null>('defense', 'double precision').as('defense'),
      eb.cast<number | null>('net', 'double precision').as('net'),
      eb.cast<number | null>('srs', 'double precision').as('srs'),
    ])
    .where('season', '=', game.season)
    .where(
      'teamId',
      'in',
      game.sides.map((s) => s.teamId),
    )
    .where('series', '=', 'published')
    .where('createdAt', '<', instant(cutoff))
    .where('ratingDate', available < target ? '<=' : '=', (eb) =>
      eb.cast<Date>(eb.val(available < target ? available : target), 'date'),
    )
    .orderBy('teamId')
    .orderBy('ratingDate', 'desc')
    .execute();
  return new Map<number, PregameRatings>(
    rows.map(({ teamId, ...rating }) => [
      teamId,
      {
        ...rating,
        targetDate: target,
        series: 'published',
        createdBeforeCutoff: true,
      },
    ]),
  );
}

export function leaders(
  players: ProfilePlayer[],
  metric: 'pointsPerGame' | 'usagePct',
): PreviewPlayer[] {
  return players
    .filter((p) => p.games && p.minutes && p.minutes > 0 && p[metric] !== null)
    .sort(
      (a, b) =>
        b[metric]! - a[metric]! ||
        b.minutes! - a.minutes! ||
        a.athleteId - b.athleteId,
    )
    .slice(0, 3)
    .map(
      ({
        athleteId,
        name,
        games,
        minutes,
        minutesPerGame,
        pointsPerGame,
        usagePct,
        usageGames,
      }) => ({
        athleteId,
        name,
        games: games!,
        minutes: minutes!,
        minutesPerGame,
        pointsPerGame,
        usagePct,
        usageGames,
      }),
    );
}
const factors = ({
  effectiveFieldGoalPct,
  turnoverPct,
  offensiveReboundPct,
  freeThrowRate,
}: UnitMetrics) => ({
  effectiveFieldGoalPct,
  turnoverPct,
  offensiveReboundPct,
  freeThrowRate,
});

type Snapshot = Awaited<ReturnType<typeof snapshots>>[number];
async function snapshots(game: Fixture, prior: Prior[], cutoff: string) {
  const keys = game.sides
    .filter((s) => s.member)
    .map((s) => ({
      id: s.teamId,
      season: prior.some((r) => r.eligible && r.team1Id === s.teamId)
        ? game.season
        : game.season - 1,
    }))
    .filter((k) => k.season >= 2014);
  if (!keys.length) return [];
  return replicaDb
    .selectFrom('teamSeasonSnapshot as s')
    .where((eb) =>
      eb.or(
        keys.map((k) =>
          eb.and([eb('s.teamId', '=', k.id), eb('s.season', '=', k.season)]),
        ),
      ),
    )
    .select(['s.teamId', 's.season', 's.formatVersion'])
    .select((eb) => [
      // Read the stored profile as text to preserve its original JSON keys.
      eb.cast<string>('s.payload', 'text').as('payload'),
      wallTime(utc(eb.ref('s.generatedAt')), 'MS').as('generatedAt'),
      jsonArrayFrom(
        eb
          .selectFrom('gameTeam as a')
          .innerJoin('game as g', 'g.id', 'a.gameId')
          .innerJoin('gameTeam as b', (join) =>
            join
              .onRef('b.gameId', '=', 'g.id')
              .onRef('b.teamId', '<>', 'a.teamId'),
          )
          .where('s.season', '<>', game.season)
          .whereRef('a.teamId', '=', 's.teamId')
          .whereRef('g.season', '=', 's.season')
          .where('g.status', '=', 'final')
          .where('g.seasonType', 'in', ['regular', 'postseason'])
          .where('g.startDate', '<', utc(instant(cutoff)))
          .select(['g.id as gameId', 'b.teamId as team2Id'])
          .select((b) => wallTime(b.ref('g.startDate'), 'MS').as('start')),
      ).as('previous'),
    ])
    .execute();
}
function applySnapshot(
  team: PreviewTeam,
  row: Snapshot | undefined,
  finals: Prior[],
  key: string,
  issues: GameIssue[],
) {
  const issue = (reason: GameIssue['reason'], section = 'stats') => {
    issues.push({ section: `${key}.${section}`, reason });
  };
  if (!row) return issue('no_source_rows');
  const profile: unknown = JSON.parse(row.payload);
  if (
    !isTeamSeasonOverview(profile, row.teamId, row.season) ||
    profile.formatVersion !== row.formatVersion ||
    profile.generatedAt !== row.generatedAt
  )
    return issue('incomplete_inputs');
  const counted = profile.schedule.games.filter(
    (g) => g.status === 'final' && g.eligibility === 'counted',
  );
  const expected = finals.length ? finals : row.previous;
  if (
    !expected.length ||
    counted.length !== expected.length ||
    !counted.every((g) =>
      expected.some(
        (r) =>
          r.gameId === g.id &&
          r.team2Id === g.opponentId &&
          r.start === g.startDate,
      ),
    )
  )
    return issue('unsafe_cutoff');
  const { efficiency, players, shooting } = profile;
  team.generatedAt = row.generatedAt;
  team.statsSeason = row.season;
  team.efficiency = {
    coverage: efficiency.coverage,
    pace: efficiency.pace,
    paceGames: efficiency.paceGames,
    offense: factors(efficiency.offense),
    defense: factors(efficiency.defense),
  };
  team.shooting = shooting;
  if ('opponentShooting' in profile && isShooting(profile.opponentShooting))
    team.opponentShooting = profile.opponentShooting;
  else issue('no_source_rows', 'opponentShooting');
  if (finals.length) {
    team.leaders = {
      coverage: players.coverage,
      scorers: leaders(players.rows, 'pointsPerGame'),
      usage: leaders(players.rows, 'usagePct'),
    };
    if (players.coverage.state !== 'available')
      issue('incomplete_inputs', 'leaders');
  }
  if (efficiency.coverage.state !== 'available')
    issue(
      efficiency.coverage.reason === 'no_source_rows'
        ? 'no_source_rows'
        : 'incomplete_inputs',
      'efficiency',
    );
  if (
    efficiency.coverage.coveredGames &&
    [team.efficiency.offense, team.efficiency.defense].some((unit) =>
      Object.values(unit).includes(null),
    )
  )
    issue('zero_denominator', 'efficiency');
  for (const field of ['shooting', 'opponentShooting'] as const) {
    const shots = team[field];
    if (shots && shots.coverage.state !== 'available')
      issue(
        shots.trackedAttempts ? 'unclassified_shots' : 'no_source_rows',
        field,
      );
  }
}

function sameFixture(a: Fixture, b: Fixture) {
  return (
    a.season === b.season &&
    a.seasonType === b.seasonType &&
    a.tipoff === b.tipoff &&
    a.basketballDate === b.basketballDate &&
    a.startTimeTbd === b.startTimeTbd &&
    a.venue?.id === b.venue?.id &&
    a.neutralSite === b.neutralSite &&
    a.conferenceGame === b.conferenceGame &&
    a.sides.every(
      (s, i) =>
        s.teamId === b.sides[i].teamId && s.member === b.sides[i].member,
    )
  );
}

export async function getGamePreview(id: number): Promise<GamePreview> {
  let source = await lookup(id);
  for (let attempt = 0; attempt < 2; attempt++) {
    const game = details(source);
    const assembledAt = new Date().toISOString();
    const issues: GameIssue[] = [];
    if (game.detailReason) return { game, assembledAt, analysis: null, issues };
    const boundary = source.tipoff ?? source.dayStart!;
    const cutoffAt =
      Date.parse(boundary) <= Date.parse(assembledAt) ? boundary : assembledAt;
    const [context, prior, history, dated] = await Promise.all([
      enrich([game], false, issues),
      optional('results', () => priorGames(source, cutoffAt), issues),
      optional('series', () => series(source, cutoffAt), issues),
      optional('ratings', () => ratings(source, cutoffAt), issues),
    ]);
    const profiles = prior
      ? await optional(
          'profiles',
          () => snapshots(source, prior, cutoffAt),
          issues,
        )
      : null;
    const [home, away] = (['home', 'away'] as const).map((key, i) => {
      const side = game[key],
        team = blank();
      if (!side.member) issues.push({ section: key, reason: 'nonmember' });
      else if (!side.conferenceId)
        issues.push({ section: key, reason: 'ambiguous' });
      if (prior) {
        const finals = teamResults(team, prior, source, i);
        const ambiguous = prior.some(
          (r) => r.team1Id === side.teamId && r.ambiguous,
        );
        if (ambiguous)
          issues.push({ section: key + '.results', reason: 'ambiguous' });
        if (!finals.length && !ambiguous)
          issues.push({ section: key + '.results', reason: 'no_games' });
        if (team.ats && team.ats.games < team.ats.eligibleGames)
          issues.push({ section: key + '.ats', reason: 'incomplete_inputs' });
        if (side.member && profiles && (!ambiguous || finals.length))
          applySnapshot(
            team,
            profiles.find((p) => p.teamId === side.teamId),
            finals,
            key,
            issues,
          );
      }
      if (side.member && dated) {
        const row = dated.get(side.teamId!);
        if (row) {
          team.ratings = row;
        } else
          issues.push({
            section: key + '.ratings',
            reason: game.tipoff ? 'no_source_rows' : 'unsafe_cutoff',
          });
      }
      return team;
    });
    const latest = await lookup(id);
    const fresh = details(latest);
    if (fresh.detailReason)
      return { game: fresh, assembledAt, analysis: null, issues: [] };
    if (!sameFixture(source, latest)) {
      source = latest;
      continue;
    }
    game.status = fresh.status;
    game.statusCheckedAt = fresh.statusCheckedAt;
    return {
      game,
      assembledAt,
      issues,
      analysis: {
        cutoffAt,
        provisional: game.status === 'scheduled',
        ...context[0],
        home,
        away,
        series: history,
      },
    };
  }
  unavailable();
}
