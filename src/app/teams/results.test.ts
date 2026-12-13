import { sql } from 'kysely';
import { replicaDb } from '../../config/database';
import { getRecords, getMatchup, getTeamsATS } from './results';

// One connection keeps all fixtures in session-local temporary tables.
jest.mock('../../config/database', () => {
  jest.requireActual('../../config/database'); // register the API's numeric and timestamp parsers
  const { Kysely, PostgresDialect, CamelCasePlugin } =
    jest.requireActual('kysely');
  const { Pool } = jest.requireActual('pg');
  return {
    replicaDb: new Kysely({
      dialect: new PostgresDialect({
        pool: new Pool({
          connectionString: process.env.CBBD_TEST_DATABASE_URL,
          max: 1,
        }),
      }),
      plugins: [new CamelCasePlugin()],
    }),
  };
});
const postgres = process.env.CBBD_TEST_DATABASE_URL ? describe : describe.skip;
postgres('basketball results on PostgreSQL', () => {
  const pair = { team1Id: 1, team2Id: 2 };
  const season = 2025;
  beforeAll(async () => {
    await sql`
 create temp table team(id int, school text);
 create temp table conference(id int, abbreviation text);
 create temp table conference_team(team_id int, conference_id int, start_year int,end_year int);
 create temp table venue(id int,name text);
 create temp table game(id int, season int, season_type text, start_date timestamp default '2024-11-01',
 start_time_tbd bool default true, neutral_site bool default false,conference_game bool default false,
 status text default 'final',venue_id int);
 create temp table game_team(id serial,game_id int,team_id int,is_home bool,is_winner bool,points int);
 create temp table game_line(game_id int,line_provider_id int,spread numeric);
 insert into team values (1,'Alpha'),(2,'Beta'),(3,'Old'),(4,'Old');
 insert into conference values (1,'A'),(2,'B');
 insert into conference_team values (1,1,2014,2024),(1,2,2025,null),(2,2,2025,null),(3,2,2025,null);
 `.execute(replicaDb);
  });
  let now = Date.now();
  beforeEach(async () => {
    now += 31_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    await sql`
 truncate pg_temp.game,pg_temp.game_team,pg_temp.game_line;
 insert into game(id,season,season_type) select i,2025,'regular' from generate_series(1,7) i;
 insert into game_team(game_id,team_id,is_home,is_winner,points)
 select id,1,true,id<>3,case id when 3 then 70 when 4 then 75 else 80 end from game
 union all select id,2,false,id=3,case id when 3 then 72 when 4 then 70 else 74 end from game;
 update game set neutral_site=true where id=1;
 update game set season_type='postseason',conference_game=true where id=2;
 insert into game_line values (1,6,-5.5),(1,5,-8),(2,6,null),(2,5,-6),(3,1,3),(4,2,0),(4,3,-10),(5,3,-7),(6,4,-7);
 `.execute(replicaDb);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(() => replicaDb.destroy());
  test('national lists expire after 30 seconds and filtered reads stay live', async () => {
    const [first, second] = await Promise.all([
      getRecords({}, { season }),
      getRecords({}, { season }),
    ]);
    expect(first).toBe(second);
    expect((await getTeamsATS({}, { season }))[0].games).toBe(6);
    await sql`update pg_temp.game set status='scheduled' where id=1`.execute(
      replicaDb,
    );
    now += 29_999;
    expect((await getRecords({}, { season }))[0].total.games).toBe(7);
    expect((await getRecords({}, { season, teamId: 1 }))[0].total.games).toBe(
      6,
    );
    expect((await getTeamsATS({}, { season, conference: 'B' }))[0].games).toBe(
      5,
    );
    now++;
    expect((await getRecords({}, { season }))[0].total.games).toBe(6);
    expect((await getTeamsATS({}, { season }))[0].games).toBe(5);
  });
  test('six providers, zero, pushes, underdogs, opposing margins and missing lines', async () => {
    const [home, away, empty] = await getTeamsATS({}, { season });
    expect(home).toMatchObject({
      games: 6,
      eligibleGames: 7,
      missingSpreadGames: 1,
      atsWins: 3,
      atsLosses: 2,
      atsPushes: 1,
      avgCoverMargin: 0.75,
    });
    expect(home.providerCounts.map((p) => [p.providerId, p.games])).toEqual(
      [6, 5, 1, 2, 3, 4].map((id) => [id, 1]),
    );
    expect(away).toMatchObject({
      atsWins: 2,
      atsLosses: 3,
      atsPushes: 1,
      avgCoverMargin: -0.75,
    });
    expect(empty).toMatchObject({ games: 0, avgCoverMargin: null });
    await sql`delete from pg_temp.game_line where line_provider_id=6`.execute(
      replicaDb,
    );
    expect((await getTeamsATS({}, { season, teamId: 1 }))[0].atsWins).toBe(2);
  });
  test('split totals and played history use membership at the time, including nonmember opponents', async () => {
    await sql`update pg_temp.game set season=2014 where id=3`.execute(
      replicaDb,
    );
    const history = await getRecords({}, { team: ' alpha ' });
    expect(history[0]).toMatchObject({
      season: 2014,
      conference: 'A',
      total: { games: 1, losses: 1 },
    });
    expect(history[1]).toEqual(
      (await getRecords({}, { season, teamId: 1 }))[0],
    );
    expect(history[1]).toMatchObject({
      conference: 'B',
      total: { wins: 6, games: 6 },
      regularSeason: { games: 5 },
      postseason: { games: 1 },
      conferenceGames: { wins: 1 },
      homeGames: { wins: 5 },
      awayGames: { games: 0 },
      neutralSiteGames: { wins: 1 },
      complete: true,
    });
    expect(
      await getRecords({}, { teamId: 1, season, conference: 'a' }),
    ).toEqual([]);
    expect(await getRecords({}, { teamId: 3 })).toEqual([]);
    expect((await getRecords({}, { teamId: 3, season }))[0].total.games).toBe(
      0,
    );
    await expect(getRecords({}, { teamId: 4, season })).rejects.toMatchObject({
      status: 422,
    });
    await expect(getRecords({}, { team: 'Old' })).rejects.toMatchObject({
      fields: { team: expect.anything() },
    });
  });
  test('unknown orientation, unresolved flags, conflicts and missing scores stay distinct', async () => {
    await sql`
 update pg_temp.game_team set is_home=true where game_id in (1,2);
 update pg_temp.game_team set points=70,is_winner=false where game_id=3;
 update pg_temp.game_team set points=null where game_id=4;
 update pg_temp.game_team set points=0 where game_id=5 and team_id=1;
 update pg_temp.game set season_type='unknown' where id=6;
 update pg_temp.game set conference_game=null where id=7;
 `.execute(replicaDb);
    const series = await getMatchup({}, { team1Id: 2, team2Id: 1 });
    expect(series).toMatchObject({
      team1Wins: 0,
      team2Wins: 5,
      unresolved: 1,
      unknownEligibilityGames: 1,
      scoreConflictGames: 1,
    });
    expect(series.games[0]).toMatchObject({
      team1Score: 74,
      team2Score: 80,
      homeTeamId: null,
      neutralSite: true,
    });
    expect(series.games[2].winner).toBeNull();
    expect(series.games[3]).toMatchObject({
      winner: 'Alpha',
      team1Score: null,
    });
    expect((await getRecords({}, { season }))[0]).toMatchObject({
      total: { games: 6, unresolved: 1 },
      unknownLocationGames: 1,
      unknownConferenceGames: 1,
      complete: false,
    });
    expect((await getTeamsATS({}, { season }))[0]).toMatchObject({
      eligibleGames: 6,
      games: 0,
      unusableResultGames: 5,
      missingSpreadGames: 1,
    });
  });
  test('archive boundaries, eligibility and overflow', async () => {
    await sql`
 update pg_temp.game set season_type='preseason' where id<7;
 update pg_temp.game set status='scheduled' where id=7;
 insert into pg_temp.game(id,season,season_type) select i,1949,'regular' from generate_series(8,507) i;
 insert into pg_temp.game_team(game_id,team_id,is_home,is_winner,points)
 select id,t,true,t=1,3-t from game cross join generate_series(1,2) t where id>=8;
 `.execute(replicaDb);
    expect((await getMatchup({}, { ...pair, minSeason: 1950 })).games).toEqual(
      [],
    );
    const series = await getMatchup({}, pair);
    expect(series.games).toHaveLength(500);
    expect(series.games[0]).toMatchObject({
      gameId: 8,
      season: 1949,
      team1HasProfile: false,
    });
    await sql`update pg_temp.game set status='final' where id=7`.execute(
      replicaDb,
    );
    await expect(getMatchup({}, pair)).rejects.toMatchObject({
      fields: { filters: expect.anything() },
    });
    await expect(
      getMatchup({}, { team1: 'Beta', team2Id: 2 }),
    ).rejects.toMatchObject({ fields: { team2: expect.anything() } });
    await expect(
      getMatchup({}, { ...pair, team2Id: 999 }),
    ).rejects.toMatchObject({ status: 404 });
  });
  test('corrections change membership, site, scores and line orientation on the next read', async () => {
    await sql`
      update pg_temp.game set status='scheduled' where id<>1;
      update pg_temp.game set neutral_site=false where id=1;
      update pg_temp.game_team set is_home=not is_home where game_id=1;
      update pg_temp.game_line set spread=5.5 where game_id=1 and line_provider_id=6;
    `.execute(replicaDb);
    expect(
      (await getTeamsATS({}, { season, teamId: 1 }))[0].avgCoverMargin,
    ).toBe(0.5);
    expect(
      (await getRecords({}, { season, teamId: 1 }))[0].awayGames.wins,
    ).toBe(1);
    await sql`
      update pg_temp.game_team set team_id=3,points=85 where game_id=1 and team_id=2;
      update pg_temp.game_team set is_winner=not is_winner where game_id=1;
      update pg_temp.conference_team set conference_id=1 where team_id=3;
    `.execute(replicaDb);
    expect((await getMatchup({}, pair)).games).toEqual([]);
    expect((await getMatchup({}, { team1Id: 1, team2Id: 3 })).team2Wins).toBe(
      1,
    );
    expect(
      (await getRecords({}, { season, conference: 'A' }))[0],
    ).toMatchObject({ teamId: 3, homeGames: { wins: 1 } });
    await sql`update pg_temp.conference_team set conference_id=2 where team_id=3`.execute(
      replicaDb,
    );
  });
  test('team and conference validation survive empty results', async () => {
    await expect(getRecords({}, { teamId: 999 })).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      getTeamsATS({}, { season, conference: 'unknown' }),
    ).rejects.toMatchObject({ fields: { conference: expect.anything() } });
    await expect(
      getMatchup({}, { team1: 'Old', team2Id: 1 }),
    ).rejects.toMatchObject({ fields: { team1: expect.anything() } });
    const none = await getMatchup({}, { team1Id: 3, team2Id: 4 });
    expect(none).toMatchObject({
      team1Id: 3,
      team2Id: 4,
      games: [],
      unknownEligibilityGames: 0,
    });
  });
  test('a missing opponent fails the read', async () => {
    await sql`delete from pg_temp.game_team where game_id=1 and team_id=2`.execute(
      replicaDb,
    );
    await expect(getRecords({}, { season })).rejects.toMatchObject({
      status: 503,
    });
    await sql`insert into pg_temp.game_team(game_id,team_id,is_home,is_winner,points)
      values (1,2,false,false,74)`.execute(replicaDb);
    expect((await getRecords({}, { season }))[0].total.games).toBe(7);
  });
});
