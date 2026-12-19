import { sql, type RawBuilder } from 'kysely';
import { ValidateError } from 'tsoa';
import { replicaDb } from '../../config/database';
import type { TeamRecords } from '../games/types';
import { TeamProfileError, validateTeamSelector } from './directory';
import type { Matchup, MatchupGame, TeamATS } from './types';

interface SeasonFilters {
  season?: number;
  team?: string;
  teamId?: number;
  conference?: string;
}
interface PairFilters {
  team1?: string;
  team2?: string;
  team1Id?: number;
  team2Id?: number;
  minSeason?: number;
  maxSeason?: number;
}

function invalid(field: string, message: string): never {
  throw new ValidateError({ [field]: { message } }, 'Invalid selector');
}

function checkSelectors(
  query: Record<string, unknown>,
  filters: SeasonFilters | PairFilters,
) {
  for (const [key, value] of Object.entries(query)) {
    if (
      !Object.hasOwn(filters, key) ||
      typeof value !== 'string' ||
      !value.trim()
    )
      invalid(key, 'Supply a single nonblank supported selector.');
    if (/Id$|season$/i.test(key) && !/^\d+$/.test(value))
      invalid(key, 'Expected a positive integer.');
  }
}

function currentSeason() {
  const now = new Date();
  return now.getUTCFullYear() + (now.getUTCMonth() >= 9 ? 1 : 0);
}
function checkSeason(season: number, first: number) {
  validateTeamSelector(season, 'season');
  if (season < first || season > currentSeason())
    throw new TeamProfileError(
      422,
      `Supported seasons are ${first} through ${currentSeason()}.`,
    );
}
function checkSize(count: number) {
  if (count > 500)
    invalid('filters', 'More than 500 results. Narrow your filters.');
}

// Each operation uses one statement, so validation and results share a snapshot.
async function read<T>(query: RawBuilder<T>) {
  try {
    return (await query.execute(replicaDb)).rows;
  } catch (error) {
    unavailable(error);
  }
}

function unavailable(error: unknown): never {
  console.error('[team-results] unavailable', error);
  throw new TeamProfileError(503, 'Team results temporarily unavailable.');
}

// Keep one row even on a miss, so an empty result can be distinguished from
// an unknown or ambiguous team without a second database round trip.
function teamLookup(key: string, name?: string, id?: number) {
  if ((name === undefined) === (id === undefined))
    invalid(key, `Provide exactly one of ${key} or ${key}Id.`);
  if (id !== undefined) validateTeamSelector(id, 'teamId');
  const match =
    id !== undefined
      ? sql`id=${id}`
      : sql`lower(trim(school))=${name!.trim().toLowerCase()}`;
  return sql`select count(*) matches, case when count(*)=1 then min(id) end id, min(school) school
    from team where ${match}`;
}

function checkTeam(matches: number, key: string) {
  if (!matches) throw new TeamProfileError(404, 'Team not found.');
  if (matches > 1) invalid(key, `Ambiguous school. Use ${key}Id.`);
}

// Winner flags are authoritative for profile parity, even when a score is missing.
export const winner = sql<
  number | null
>`case when a.is_winner <> b.is_winner then
  case when a.is_winner then a.team_id else b.team_id end end`;
export const conflict = sql<boolean>`coalesce(a.is_winner <> b.is_winner and
  (a.points = b.points or a.is_winner <> (a.points > b.points)),false)`;

export async function getMatchup(
  query: Record<string, unknown>,
  filters: PairFilters,
): Promise<Matchup> {
  checkSelectors(query, filters);
  const {
    minSeason = 1949,
    maxSeason = currentSeason(),
    team1,
    team2,
    team1Id,
    team2Id,
  } = filters;
  checkSeason(minSeason, 1949);
  checkSeason(maxSeason, 1949);
  if (minSeason > maxSeason)
    invalid('minSeason', 'Season bounds are reversed.');
  const first = teamLookup('team1', team1, team1Id);
  const second = teamLookup('team2', team2, team2Id);
  const hasProfile = (
    id: RawBuilder<unknown>,
  ) => sql`g.season >= 2014 and exists (
    select 1 from conference_team ct where ct.team_id=${id}
    and ct.start_year<=g.season and (ct.end_year is null or ct.end_year>=g.season))`;
  type Row = Omit<MatchupGame, 'winner' | 'date'> & {
    date: Date;
    extra: boolean;
    firstMatches: number;
    secondMatches: number;
    firstName: string;
    secondName: string;
  };
  const rows = await read(sql<Row>`
    with first_team as (${first}), second_team as (${second}), meetings as (
      select g.id game_id, g.season, g.season_type, g.start_date date,
        g.start_time_tbd, g.neutral_site, v.name venue,
        a.points team1_score,b.points team2_score, ${winner} winner_id, ${conflict} score_conflict,
        case when a.is_home <> b.is_home then
          case when a.is_home then a.team_id else b.team_id end end home_team_id,
        ${hasProfile(sql`a.team_id`)} team1_has_profile, ${hasProfile(sql`b.team_id`)} team2_has_profile,
        exists(select 1 from game_team x where x.game_id=g.id and x.team_id not in (a.team_id,b.team_id)) extra
      from game_team a join game_team b on b.game_id=a.game_id
      join game g on g.id=a.game_id left join venue v on v.id=g.venue_id
      where a.team_id=(select id from first_team) and b.team_id=(select id from second_team)
        and g.status='final' and g.season_type is distinct from 'preseason'
        and g.season between ${minSeason} and ${maxSeason}
    )
    select f.id team1_id, s.id team2_id, f.matches first_matches,s.matches second_matches,
      f.school first_name,s.school second_name,m.*
    from first_team f cross join second_team s left join meetings m on true
    order by m.season,m.date,m.game_id
  `);
  const pair = rows[0];
  checkTeam(pair.firstMatches, 'team1');
  checkTeam(pair.secondMatches, 'team2');
  if (pair.team1Id === pair.team2Id)
    invalid('team2', 'Select two different teams.');
  const games: MatchupGame[] = [];
  let team1Wins = 0,
    team2Wins = 0,
    scoreConflictGames = 0,
    unknownEligibilityGames = 0;
  for (const row of rows) {
    if (row.gameId === null) continue;
    if (row.extra) unavailable(`Extra participant in game ${row.gameId}`);
    if (!['regular', 'postseason'].includes(row.seasonType)) {
      unknownEligibilityGames++;
      continue;
    }
    if (row.winnerId === row.team1Id) team1Wins++;
    if (row.winnerId === row.team2Id) team2Wins++;
    if (row.scoreConflict) scoreConflictGames++;
    games.push({
      gameId: row.gameId,
      season: row.season,
      seasonType: row.seasonType,
      date: row.date.toISOString(),
      startTimeTbd: row.startTimeTbd,
      neutralSite: row.neutralSite,
      venue: row.venue,
      team1Id: row.team1Id,
      team2Id: row.team2Id,
      team1Score: row.team1Score,
      team2Score: row.team2Score,
      homeTeamId: row.homeTeamId,
      winnerId: row.winnerId,
      scoreConflict: row.scoreConflict,
      team1HasProfile: row.team1HasProfile,
      team2HasProfile: row.team2HasProfile,
      winner:
        row.winnerId === null
          ? null
          : row.winnerId === row.team1Id
            ? row.firstName
            : row.secondName,
    });
  }
  checkSize(games.length);
  return {
    team1: pair.firstName,
    team2: pair.secondName,
    team1Id: pair.team1Id,
    team2Id: pair.team2Id,
    minSeason,
    maxSeason,
    team1Wins,
    team2Wins,
    scoreConflictGames,
    games,
    unresolved: games.length - team1Wins - team2Wins,
    unknownEligibilityGames,
  };
}

const providers = [
  [6, 'DraftKings'],
  [5, 'Bovada'],
  [1, 'ESPN BET'],
  [2, 'consensus'],
  [3, 'teamrankings'],
  [4, 'numberfire'],
] as const;
export const spreadProviders = providers.map(([id]) => id);
const priority = sql`array[${sql.join(spreadProviders)}]::int[]`;
const lineJoin = sql`left join lateral (
  select line_provider_id,spread from game_line
  where game_id=g.id and spread is not null and line_provider_id=any(${priority})
  order by array_position(${priority},line_provider_id::int) limit 1
) line on true`;

function split(where: RawBuilder<unknown>) {
  return sql`json_build_object(
    'games',count(*) filter(where counted and ${where}),
    'wins',count(*) filter(where counted and ${where} and won),
    'losses',count(*) filter(where counted and ${where} and not won),
    'unresolved',count(*) filter(where counted and ${where} and won is null))`;
}
const records = sql`
  ${split(sql`true`)} total,
  ${split(sql`conference_game`)} conference_games,
  ${split(sql`not neutral_site and oriented and is_home`)} home_games,
  ${split(sql`not neutral_site and oriented and not is_home`)} away_games,
  ${split(sql`neutral_site`)} neutral_site_games,
  ${split(sql`season_type='regular'`)} regular_season,
  ${split(sql`season_type='postseason'`)} postseason,
  count(*) filter(where counted and conference_game is null) unknown_conference_games,
  count(*) filter(where counted and
    (neutral_site is null or (not neutral_site and not oriented))) unknown_location_games,
  count(*) filter(where counted and score_conflict) score_conflict_games`;
const ats = sql`
  count(*) filter(where counted) eligible_games,
  count(margin) games, count(*) filter(where margin>0) ats_wins,
  count(*) filter(where margin<0) ats_losses,count(*) filter(where margin=0) ats_pushes,
  round(avg(margin),2) avg_cover_margin,
  count(*) filter(where counted and not usable) unusable_result_games,
  count(*) filter(where counted and usable and spread is null) missing_spread_games,
  array[${sql.join(providers.map(([id]) => sql`count(margin) filter(where line_provider_id=${id})::int`))}] counts`;

// A membership row survives an empty season. In team history only played seasons survive.
async function seasonRows<T>(filters: SeasonFilters, withLines: boolean) {
  const { season, team, teamId, conference } = filters;
  if (
    season === undefined &&
    (withLines || (team === undefined && teamId === undefined))
  )
    invalid(
      'season',
      withLines ? 'Season is required.' : 'Provide a season or team.',
    );

  const selected = team !== undefined || teamId !== undefined;
  const requested = selected
    ? teamLookup('team', team, teamId)
    : sql`select null::int id, 1 matches`;
  const conf =
    conference === undefined
      ? sql`null::int`
      : sql`(select id from conference
    where lower(trim(abbreviation))=${conference.trim().toLowerCase()})`;
  const from = season ?? 2014,
    to = season ?? currentSeason();
  // Restrict the game set before fetching both participants and the optional line.
  const teamGames = selected
    ? sql`and g.id in (
    select game_id from game_team where team_id=(select id from requested)
  )`
    : sql``;
  const memberFilter =
    conference !== undefined && !selected
      ? sql`where m.conference_id=(select filter_id from requested) or m.ambiguous`
      : sql``;
  const rows = await read(sql<
    T & {
      matches: number;
      filterId: number | null;
      season: number | null;
      ambiguous: boolean;
      badGame: number | null;
      conferenceId: number;
    }
  >`
      with requested as (select id,matches,${conf} filter_id from (${requested}) choice), members as (
        select y.season,ct.team_id,min(ct.conference_id) conference_id,
          min(ct.conference_id)<>max(ct.conference_id) ambiguous
        from generate_series(${from}::int,${to}::int) y(season)
        join conference_team ct on ct.start_year<=y.season and (ct.end_year is null or ct.end_year>=y.season)
        ${selected ? sql`where ct.team_id=(select id from requested)` : sql``}
        group by y.season,ct.team_id
      ), participants as (
        select g.id, g.season, g.season_type, g.neutral_site, g.conference_game, p.*
          ${withLines ? sql`,line.line_provider_id,line.spread` : sql``}
        from game g
        ${withLines ? lineJoin : sql``}
        cross join lateral (
          select team_id, is_home, is_winner, points, count(*) over () as participants
          from game_team where game_id=g.id
        ) p
        where g.season between ${from} and ${to} and g.status='final'
          and g.season_type is distinct from 'preseason' ${teamGames}
      ), games as (
        select a.team_id,a.id,a.season,a.season_type,a.neutral_site,a.conference_game,
          coalesce(a.season_type in ('regular','postseason'),false) counted,
          a.is_home, coalesce(a.is_home<>b.is_home,false) oriented,
          (${winner})=a.team_id won, ${conflict} score_conflict,
          case when a.participants<>2 then a.id end bad_game
          ${
            withLines
              ? sql`,a.line_provider_id,a.spread,
            a.points-b.points differential,
            coalesce(a.is_home<>b.is_home and a.is_winner<>b.is_winner and
              a.points is not null and b.points is not null and not (${conflict}),false) usable`
              : sql``
          }
        from participants a left join participants b on b.id=a.id and b.team_id<>a.team_id
        ${selected ? sql`where a.team_id=(select id from requested)` : sql``}
      ), results as (
        select games.* ${
          withLines
            ? sql`, case when counted and usable then
          differential + case when is_home then spread else -spread end end margin`
            : sql``
        }
        from games
      ), totals as (
        select m.season,m.team_id,m.conference_id,m.ambiguous,
          min(r.bad_game) bad_game, count(*) filter(where not counted) unknown_eligibility_games,
          ${withLines ? ats : records}
        from members m
        left join results r on r.team_id=m.team_id and r.season=m.season
        ${memberFilter}
        group by m.season,m.team_id,m.conference_id,m.ambiguous
        ${season === undefined ? sql`having bool_or(counted)` : sql``}
      )
      select q.matches,q.filter_id,m.*, t.school team, c.abbreviation conference
      from requested q left join totals m on true
      left join team t on t.id=m.team_id left join conference c on c.id=m.conference_id
      order by m.season,t.school,m.team_id limit 501
  `);
  checkSize(rows.length);
  return rows.flatMap(
    ({ matches, filterId, ambiguous, badGame, conferenceId, ...row }) => {
      if (selected) checkTeam(matches, 'team');
      if (conference !== undefined && filterId === null)
        invalid('conference', 'Unknown conference abbreviation.');
      if (selected && season !== undefined && row.season === null)
        throw new TeamProfileError(
          422,
          'Team is not available for this season.',
        );
      if (row.season === null) return [];
      if (ambiguous) unavailable('Conflicting conference membership');
      if (filterId !== null && conferenceId !== filterId) return [];
      if (badGame !== null)
        unavailable(`Invalid participants in game ${badGame}`);
      return [row as T];
    },
  );
}

// Share only the expensive national lists, keyed by a validated season.
// Authentication and quota reservation still run for every request.
function seasonList<T>(load: (filters: SeasonFilters) => Promise<T[]>) {
  const national = new Map<number, { expires: number; rows: Promise<T[]> }>();
  return async (
    query: Record<string, unknown>,
    filters: SeasonFilters,
  ): Promise<T[]> => {
    checkSelectors(query, filters);
    const { season, team, teamId, conference } = filters;
    if (season !== undefined) checkSeason(season, 2014);
    if (
      season === undefined ||
      team !== undefined ||
      teamId !== undefined ||
      conference !== undefined
    )
      return load(filters);
    const now = Date.now();
    const cached = national.get(season);
    if (cached && cached.expires > now) return cached.rows;
    const rows = load(filters);
    national.set(season, { expires: now + 30_000, rows });
    try {
      return await rows;
    } catch (error) {
      if (national.get(season)?.rows === rows) national.delete(season);
      throw error;
    }
  };
}

export const getRecords = seasonList<TeamRecords>(async (filters) => {
  const rows = await seasonRows<Omit<TeamRecords, 'complete'>>(filters, false);
  return rows.map((row) => ({
    ...row,
    complete: !(
      row.total.unresolved ||
      row.unknownConferenceGames ||
      row.unknownEligibilityGames ||
      row.unknownLocationGames ||
      row.scoreConflictGames
    ),
  }));
});

export const getTeamsATS = seasonList<TeamATS>(async (filters) => {
  const rows = await seasonRows<
    Omit<TeamATS, 'providerCounts'> & { counts: number[] }
  >(filters, true);
  return rows.map(({ counts, ...row }) => ({
    ...row,
    providerCounts: providers.map(([providerId, provider], i) => ({
      providerId,
      provider,
      games: counts[i],
    })),
  }));
});
