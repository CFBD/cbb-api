import * as gameSelectors from '../app/games/selectors';
import express from 'express';
import type { Server } from 'http';
import { AddressInfo } from 'net';
const mockUser = jest.fn();
const mockMetrics = jest.fn().mockResolvedValue(undefined);
const mockReserve = jest.fn().mockResolvedValue({ remainingCalls: 9 });
const mockRefund = jest.fn().mockResolvedValue({ remainingCalls: 10 });
jest.mock('./database', () => {
  const { Kysely, PostgresDialect, CamelCasePlugin } =
    jest.requireActual('kysely');
  const query = jest.fn();
  const client = { query, release: jest.fn() };
  const db = new Kysely({
    dialect: new PostgresDialect({
      pool: { connect: async () => client, end: async () => {} },
    }),
    plugins: [new CamelCasePlugin()],
  });
  return {
    db,
    replicaDb: db,
    query,
    authDb: {
      selectFrom: () => ({
        where: () => ({ selectAll: () => ({ executeTakeFirst: mockUser }) }),
      }),
      insertInto: () => ({
        values: (row: unknown) => ({ execute: () => mockMetrics(row) }),
      }),
      updateTable: () => ({
        set: () => ({
          where: () => ({
            where: () => ({
              returning: () => ({ executeTakeFirst: mockReserve }),
            }),
            returning: () => ({ executeTakeFirstOrThrow: mockRefund }),
          }),
        }),
      }),
    },
  };
});
jest.mock('./servicePrincipals', () => {
  const actual = jest.requireActual('./servicePrincipals');
  return {
    ...actual,
    classifyPrincipal: (id: number) =>
      actual.classifyPrincipal(id, { websitePage: 101, websiteExporter: 102 }),
  };
});
jest.mock('./cfbServicePrincipals', () => ({
  isDeniedCfbWebsitePrincipal: (id: number) => [201, 202].includes(id),
}));
jest.mock('../app/games/service', () => ({
  getScoreboard: jest.fn().mockResolvedValue([]),
}));
jest.mock('../app/lineups/service', () => ({
  getLineupStatsByTeam: jest.fn(),
}));
jest.mock('../app/stats/service', () => ({
  getTeamLeaderboardStats: jest.fn().mockResolvedValue([]),
}));
jest.mock('../app/auth/service', () => ({
  generateApiKey: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../app/teams/service', () => ({
  getTeams: jest.fn().mockResolvedValue([]),
}));
jest.mock('../app/teams/seasonOverview', () => ({
  getTeamSeasonOverview: jest
    .fn()
    .mockResolvedValue({ teamId: 72, season: 2026 }),
}));
jest.mock('../app/teams/directory', () => ({
  ...jest.requireActual('../app/teams/directory'),
  getTeamDirectory: jest
    .fn()
    .mockResolvedValue({ season: 2026, teams: [], conferences: [] }),
}));
import { RegisterRoutes } from '../../build/routes';
import { updateQuotas } from './middleware/quotas';
import errorHandler from './errors';
import * as stats from '../app/stats/service';
import { getScoreboard } from '../app/games/service';
import { getLineupStatsByTeam } from '../app/lineups/service';
import { TeamProfileError } from '../app/teams/directory';
import { getTeamSeasonOverview } from '../app/teams/seasonOverview';
import { getTeams } from '../app/teams/service';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

let server: Server;
let base: string;
let nextRequestId = 0;
const responseCloses = new Map<string, () => void>();

const startRequest = (path: string, options?: RequestInit) => {
  const requestId = String(++nextRequestId);
  const close = deferred<void>();
  responseCloses.set(requestId, close.resolve);
  const headers = new Headers(options?.headers);
  headers.set('x-test-request-id', requestId);
  const response = fetch(base + path, { ...options, headers });
  return { response, closed: close.promise };
};

const requestAfterClose = async (path: string, options?: RequestInit) => {
  const { response, closed } = startRequest(path, options);
  const result = await response;
  await closed;
  return result;
};

beforeAll((done) => {
  const app = express();
  app.use((req, res, next) => {
    const requestId = req.get('x-test-request-id');
    if (requestId) {
      const onClose = responseCloses.get(requestId);
      responseCloses.delete(requestId);
      if (onClose) res.once('close', onClose);
    }
    next();
  });
  app.use(express.json());
  app.use(updateQuotas);
  RegisterRoutes(app);
  app.use(errorHandler as express.ErrorRequestHandler);
  server = app.listen(0, '127.0.0.1', () => {
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    done();
  });
});
afterAll((done) => {
  server.close(done);
});
beforeEach(() => {
  jest.clearAllMocks();
  mockReserve.mockResolvedValue({ remainingCalls: 9 });
  mockRefund.mockResolvedValue({ remainingCalls: 10 });
});
const paths = [
  '/scoreboard',
  '/ScoreBoard',
  '/scoreboard/',
  '/ScoreBoard/',
  '/stats/team/leaderboard',
  '/Stats/Team/LeaderBoard',
  '/stats/team/leaderboard/',
  '/Stats/Team/LeaderBoard/',
];
test.each(paths)('handler guard applies to %s', async (path) => {
  const leaderboard = path.toLowerCase().includes('leaderboard');
  for (const [id, tier, admin] of [
    [1, 0, false],
    [1, 1, false],
    [1, 2, false],
    [1, 3, false],
    [1, 0, true],
    [101, 0, false],
    [102, 0, false],
  ]) {
    jest.clearAllMocks();
    mockUser.mockResolvedValue({
      id,
      patronLevel: tier,
      isAdmin: admin,
      remainingCalls: 10,
    });
    const response = await requestAfterClose(path + '?season=2026', {
      headers: { authorization: 'Bearer test' },
    });
    const allowed =
      id === 101
        ? leaderboard
        : id === 102
          ? false
          : Number(tier) >= (leaderboard ? 2 : 1);
    expect(response.status).toBe(allowed ? 200 : 401);
    expect(
      leaderboard ? stats.getTeamLeaderboardStats : getScoreboard,
    ).toHaveBeenCalledTimes(allowed ? 1 : 0);
    if (id === 102 || (id === 101 && !leaderboard)) {
      expect(mockMetrics).not.toHaveBeenCalled();
      expect(mockReserve).not.toHaveBeenCalled();
    }
    if (leaderboard && id === 1 && Number(tier) < 2 && !admin)
      expect(mockRefund).toHaveBeenCalledTimes(1);
    if (!leaderboard || id === 101) expect(mockReserve).not.toHaveBeenCalled();
  }
});
test('foreign identities stop before successful metrics and quota', async () => {
  for (const id of [201, 202]) {
    mockUser.mockResolvedValue({ id, patronLevel: 2, remainingCalls: 10 });
    expect(
      (
        await requestAfterClose('/scoreboard', {
          headers: { authorization: 'Bearer foreign' },
        })
      ).status,
    ).toBe(401);
  }
  expect(mockMetrics).not.toHaveBeenCalled();
  expect(mockReserve).not.toHaveBeenCalled();
  expect(getScoreboard).not.toHaveBeenCalled();
});

test('ratings history validates selectors and applies season-specific tiers', async () => {
  const { query } = jest.requireMock('./database') as { query: jest.Mock };
  query.mockResolvedValue({
    rows: [
      {
        teamId: 7,
        net: '12.3',
        netRank: 8,
        oneDay: null,
        sevenDays: '1.2',
        thirtyDays: null,
      },
    ],
  });
  const now = new Date();
  const season = now.getUTCFullYear() + (now.getUTCMonth() >= 9 ? 1 : 0);
  const date = `${season - 1}-11-20`;
  const getHistory = (patronLevel: number, year: number, filters = '') => {
    mockUser.mockResolvedValue({ id: 1, patronLevel, remainingCalls: 10 });
    return requestAfterClose(`/ratings/history?season=${year}${filters}`, {
      headers: { authorization: 'Bearer test' },
    });
  };

  for (const tier of [0, 1]) {
    expect((await getHistory(tier, season, '&team=A')).status).toBe(401);
  }
  const denied = await getHistory(2, season - 1, '&team=A');
  expect(denied.status).toBe(401);
  expect((await denied.json()).message).toContain('Tier 3');
  expect((await getHistory(2, season)).status).toBe(400);
  expect((await getHistory(2, season, '&date=2026-02-30')).status).toBe(400);
  expect(query).not.toHaveBeenCalled();

  const byDate = await getHistory(2, season, `&date=${date}&conference=ACC`);
  expect(byDate.status).toBe(200);
  expect(await byDate.json()).toMatchObject([
    {
      netRating: 12.3,
      rankings: { net: 8 },
      netRatingChange: { oneDay: null, sevenDays: 1.2, thirtyDays: null },
    },
  ]);
  expect(query.mock.lastCall?.[1]).toEqual([1, 7, 30, season, date, 'acc']);

  expect((await getHistory(3, season - 1, '&team=A')).status).toBe(200);
  expect(query.mock.lastCall?.[1]).toEqual([1, 7, 30, season - 1, 'a']);
});
test('forged headers cannot dispatch data, but enrollment remains anonymous', async () => {
  expect(
    (
      await fetch(base + '/scoreboard', {
        headers: {
          origin: 'https://collegebasketballdata.com',
          host: 'collegebasketballdata.com',
        },
      })
    ).status,
  ).toBe(401);
  expect(getScoreboard).not.toHaveBeenCalled();
  expect(
    (
      await fetch(base + '/auth/key', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'test@example.com' }),
      })
    ).status,
  ).toBe(200);
});

test('misconfigured privileged or restricted service accounts fail closed', async () => {
  for (const patch of [
    { isAdmin: true },
    { patronLevel: 2 },
    { throttled: true },
  ]) {
    mockUser.mockResolvedValue({
      id: 101,
      patronLevel: 0,
      isAdmin: false,
      remainingCalls: 10,
      ...patch,
    });
    expect(
      (
        await requestAfterClose('/stats/team/leaderboard?season=2026', {
          headers: { authorization: 'Bearer service' },
        })
      ).status,
    ).toBe(401);
  }
  expect(mockMetrics).not.toHaveBeenCalled();
  expect(mockReserve).not.toHaveBeenCalled();
  expect(stats.getTeamLeaderboardStats).not.toHaveBeenCalled();
});

test('website headers cannot authenticate public GETs or alternate route spellings', async () => {
  const origin = process.env.CORS_ORIGIN || 'https://collegebasketballdata.com';
  const rejectedHeaders: Record<string, string>[] = [
    {},
    { origin },
    { origin: 'https://unrelated.example' },
    { host: 'collegebasketballdata.com' },
    {
      origin,
      host: 'collegebasketballdata.com',
      referer: origin,
      'x-forwarded-for': '192.0.2.1',
      'cf-connecting-ip': '192.0.2.2',
    },
    { origin, authorization: 'malformed' },
  ];
  for (const path of ['/teams', '/Teams/']) {
    for (const headers of rejectedHeaders) {
      expect((await fetch(base + path, { headers })).status).toBe(401);
    }
  }
  expect(
    (await fetch(base + '/teams', { method: 'HEAD', headers: { origin } }))
      .status,
  ).toBe(401);
  for (const path of paths) {
    expect(
      (await fetch(base + path + '?season=2026', { headers: { origin } }))
        .status,
    ).toBe(401);
  }
  expect(getTeams).not.toHaveBeenCalled();
  expect(getScoreboard).not.toHaveBeenCalled();
  expect(stats.getTeamLeaderboardStats).not.toHaveBeenCalled();
  expect(mockUser).not.toHaveBeenCalled();
  expect(mockMetrics).not.toHaveBeenCalled();
  expect(mockReserve).not.toHaveBeenCalled();
});

test.each(['/teams/directory?season=2026', '/teams/72/season/2026/overview'])(
  'new page operation preserves service boundaries: %s',
  async (path) => {
    for (const [id, allowed] of [
      [101, true],
      [102, false],
      [201, false],
      [202, false],
      [1, true],
    ] as const) {
      jest.clearAllMocks();
      mockUser.mockResolvedValue({ id, patronLevel: 0, remainingCalls: 10 });
      const response = await fetch(base + path, {
        headers: { authorization: 'Bearer test' },
      });
      expect(response.status).toBe(allowed ? 200 : 401);
      if (id !== 1) expect(mockReserve).not.toHaveBeenCalled();
    }
  },
);

const individual = {
  id: 1,
  username: 'test@example.com',
  patronLevel: 0,
  isAdmin: false,
  remainingCalls: 10,
};
const authorized = { headers: { authorization: 'Bearer test' } };
const lineupsPath = '/lineups/team?season=2026&team=Duke';

test('an exhausted individual can check their balance while metrics are still writing', async () => {
  const insert = deferred<void>();
  mockMetrics.mockReturnValueOnce(insert.promise);
  mockUser.mockResolvedValue({ ...individual, remainingCalls: 0 });

  try {
    const response = await requestAfterClose('/info', authorized);
    expect(response.status).toBe(200);
    expect(response.headers.get('X-CallLimit-Remaining')).toBe('0');
    await expect(response.json()).resolves.toMatchObject({
      tierName: 'Free',
      monthlyLimit: 1000,
      remainingCalls: 0,
      usedCalls: 1000,
      sharedPool: true,
      products: ['cfb', 'cbb'],
    });
    expect(mockUser).toHaveBeenCalledTimes(1);
    expect(mockReserve).not.toHaveBeenCalled();
    expect(mockRefund).not.toHaveBeenCalled();
    expect(mockMetrics).toHaveBeenCalledTimes(1);
    expect(mockMetrics).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/info',
        statusCode: 200,
        durationMs: expect.any(Number),
      }),
    );
  } finally {
    insert.resolve();
  }
});

test.each([
  ['website page', 101],
  ['website exporter', 102],
  ['missing key', undefined],
] as const)(
  '/info rejects %s before quota or metrics',
  async (_description, id) => {
    mockUser.mockResolvedValue({ ...individual, id });
    const response = await requestAfterClose(
      '/info',
      id ? authorized : undefined,
    );

    expect(response.status).toBe(401);
    expect(mockReserve).not.toHaveBeenCalled();
    expect(mockRefund).not.toHaveBeenCalled();
    expect(mockMetrics).not.toHaveBeenCalled();
  },
);

test.each([true, false])(
  'applies quota before the in-flight limit (exhausted: %s)',
  async (exhausted) => {
    let remainingCalls = exhausted ? 2 : 10;
    mockUser.mockImplementation(async () => ({
      ...individual,
      remainingCalls,
    }));
    mockReserve.mockImplementation(async () => ({
      remainingCalls: --remainingCalls,
    }));
    mockRefund.mockImplementation(async () => ({
      remainingCalls: ++remainingCalls,
    }));

    const lineups = jest.mocked(getLineupStatsByTeam);
    const bothInFlight = deferred<void>();
    const release = deferred<[]>();
    const holdHandler = () => {
      if (lineups.mock.calls.length === 2) bothInFlight.resolve();
      return release.promise;
    };
    lineups
      .mockImplementationOnce(holdHandler)
      .mockImplementationOnce(holdHandler);
    const inFlight = [
      requestAfterClose(lineupsPath, authorized),
      requestAfterClose(lineupsPath, authorized),
    ];

    try {
      await Promise.race([
        bothInFlight.promise,
        ...inFlight.map((pending) =>
          pending.then((response) => {
            throw new Error(
              `Expected a held lineup response, received ${response.status}`,
            );
          }),
        ),
      ]);
      const response = await requestAfterClose(lineupsPath, authorized);

      expect(response.status).toBe(429);
      expect(response.headers.get('Retry-After')).toBe(exhausted ? null : '1');
      expect(response.headers.get('X-CallLimit-Remaining')).toBe(
        exhausted ? '0' : '8',
      );
      await expect(response.json()).resolves.toEqual({
        message: exhausted
          ? 'Monthly call quota exceeded.'
          : 'Too many concurrent requests for this endpoint.',
      });
      expect(lineups).toHaveBeenCalledTimes(2);
      expect(mockReserve).toHaveBeenCalledTimes(exhausted ? 2 : 3);
      expect(mockRefund).toHaveBeenCalledTimes(exhausted ? 0 : 1);
      expect(remainingCalls).toBe(exhausted ? 0 : 8);
      expect(mockMetrics).toHaveBeenCalledTimes(exhausted ? 0 : 1);
      if (!exhausted) {
        expect(mockMetrics).toHaveBeenCalledWith(
          expect.objectContaining({
            endpoint: '/lineups/team',
            statusCode: 429,
          }),
        );
      }
    } finally {
      release.resolve([]);
      await Promise.allSettled(inFlight);
    }
  },
);

test('skips metrics when the guarded decrement loses the last call', async () => {
  mockUser.mockResolvedValue({ ...individual, remainingCalls: 1 });
  mockReserve.mockResolvedValueOnce(undefined);

  const response = await requestAfterClose(lineupsPath, authorized);
  expect(response.status).toBe(429);
  await expect(response.json()).resolves.toEqual({
    message: 'Monthly call quota exceeded.',
  });
  expect(mockReserve).toHaveBeenCalledTimes(1);
  expect(mockMetrics).not.toHaveBeenCalled();
  expect(getLineupStatsByTeam).not.toHaveBeenCalled();
});

test('records a disconnect before the pending quota decision as 499', async () => {
  const reserveStarted = deferred<void>();
  const reservation = deferred<undefined>();
  mockUser.mockResolvedValue({ ...individual, remainingCalls: 1 });
  mockReserve.mockImplementationOnce(() => {
    reserveStarted.resolve();
    return reservation.promise;
  });
  const abort = new AbortController();
  const { response, closed } = startRequest(lineupsPath, {
    ...authorized,
    signal: abort.signal,
  });

  try {
    await Promise.race([
      reserveStarted.promise,
      response.then((result) => {
        throw new Error(
          `Expected a pending quota decision, received ${result.status}`,
        );
      }),
    ]);
    abort.abort();
    await expect(response).rejects.toMatchObject({ name: 'AbortError' });
    await closed;
    expect(mockMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: '/lineups/team', statusCode: 499 }),
    );
  } finally {
    abort.abort();
    reservation.resolve(undefined);
    await reservation.promise;
  }
  expect(mockMetrics).toHaveBeenCalledTimes(1);
  expect(getLineupStatsByTeam).not.toHaveBeenCalled();
});

test.each([
  [400, '/lineups/team?season=invalid&team=Duke', '/lineups/team'],
  [401, '/scoreboard', '/scoreboard'],
  [
    404,
    '/teams/999/season/2026/overview',
    '/teams/:teamId/season/:season/overview',
  ],
  [500, '/teams', '/teams'],
  [503, lineupsPath, '/lineups/team'],
] as const)(
  'records the delivered status %i for an authenticated request',
  async (statusCode, path, endpoint) => {
    mockUser.mockResolvedValue(individual);
    if (statusCode === 404) {
      jest
        .mocked(getTeamSeasonOverview)
        .mockRejectedValueOnce(new TeamProfileError(404, 'Team not found.'));
    }
    if (statusCode === 500)
      jest.mocked(getTeams).mockRejectedValueOnce(new Error('test failure'));
    if (statusCode === 503)
      mockReserve.mockRejectedValueOnce(new Error('test failure'));

    const response = await requestAfterClose(path, authorized);
    expect(response.status).toBe(statusCode);
    expect(mockMetrics).toHaveBeenCalledTimes(1);
    expect(mockMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint, statusCode }),
    );
  },
);

test.each([
  '/teams/matchup?team1Id=72&team2Id=200',
  '/records?season=2026',
  '/teams/ats?season=2026',
])('Free results, service scopes and quota for %s', async (path) => {
  const { query } = jest.requireMock('./database') as { query: jest.Mock };
  query.mockImplementation(async (sql: string) => ({
    rows: sql.includes('first_team')
      ? [
          {
            team1_id: 72,
            team2_id: 200,
            first_matches: 1,
            second_matches: 1,
            first_name: 'Duke',
            second_name: 'North Carolina',
            game_id: null,
          },
        ]
      : [{ matches: 1, season: null }],
  }));
  expect((await requestAfterClose(path)).status).toBe(401);
  for (const [id, patronLevel] of [
    [1, 0],
    [1, 2],
    [101, 0],
    [102, 0],
  ]) {
    jest.clearAllMocks();
    mockUser.mockResolvedValue({ ...individual, id, patronLevel });
    const response = await requestAfterClose(path, authorized);
    const allowed = id !== 101 || path.startsWith('/teams/matchup');
    expect(response.status).toBe(allowed ? 200 : 401);
    expect(mockReserve).toHaveBeenCalledTimes(id === 101 ? 0 : 1);
    if (allowed) expect(response.headers.get('cache-control')).toBe('no-store');
    // Separate callers still pay quota when a national list is already available.
    if (id === 1 && patronLevel === 2 && path.includes('season=')) {
      expect(query).not.toHaveBeenCalled();
    }
  }
  mockUser.mockResolvedValue({ ...individual, remainingCalls: 0 });
  expect((await requestAfterClose(path, authorized)).status).toBe(429);
  mockUser.mockResolvedValue(individual);
  expect(
    (await requestAfterClose(path + '&provider=1', authorized)).status,
  ).toBe(400);
  expect(mockRefund).toHaveBeenCalledTimes(1);
});

test.each([
  '/records',
  '/records?conference=ACC',
  '/records?season=2026&season=2025',
  '/records?team=%20',
  '/records?season=2e3',
  '/records?teamId=-1',
  '/teams/ats?team=Duke',
  '/teams/matchup?team1Id=2&team2Id=3&maxSeason=2015&minSeason=2020',
  '/teams/matchup?team1Id=2&team1=Duke&team2Id=3',
])('rejects invalid selectors for %s', async (path) => {
  mockUser.mockResolvedValue(individual);
  expect((await requestAfterClose(path, authorized)).status).toBe(400);
  expect(mockRefund).toHaveBeenCalledTimes(1);
});
describe('schedule and pregame routes', () => {
  const { query } = jest.requireMock('./database') as { query: jest.Mock };
  const schedule = '/games/schedule?date=2024-11-01';
  const preview = '/games/12/preview';
  const features = '/games/pregame/features?season=2027';
  const game = {
    game_id: 12,
    season: 2027,
    status: 'final',
    oriented: true,
    member: true,
    sides: [{ teamId: 1 }, { teamId: 2 }],
  };
  const get = (path: string, id = 1, patronLevel = 2, remainingCalls = 10) => {
    mockUser.mockResolvedValue({ id, patronLevel, remainingCalls });
    return requestAfterClose(path, authorized);
  };
  beforeEach(() => {
    query.mockReset().mockResolvedValue({ rows: [] });
    jest.spyOn(gameSelectors, 'seasonNow').mockReturnValue(2027);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  test.each([schedule, preview, features])(
    'requires a key for %s',
    async (path) => {
      expect((await requestAfterClose(path)).status).toBe(401);
      expect(mockReserve).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
    },
  );
  test.each([1, 101, 102])(
    'schedule is available to principal %i',
    async (id) => {
      query
        .mockResolvedValueOnce({
          rows: [
            {
              visible_games: 0,
              malformed_games: 0,
              unresolved_games: 0,
              affiliation_conflicts: 0,
              games: [],
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [{ date: null }] });
      const res = await get(schedule, id, 0);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toMatchObject({
        games: [],
        date: '2024-11-01',
        selection: 'explicit',
      });
    },
  );
  test('preview allows the page and tier 2+, stopping on finals', async () => {
    for (const [id, tier] of [
      [101, 0],
      [1, 2],
      [1, 3],
    ]) {
      query.mockResolvedValueOnce({ rows: [game] });
      const res = await get(preview, id, tier);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        analysis: null,
        game: { detailReason: 'final' },
      });
    }
    expect((await get(preview, 102, 3)).status).toBe(401);
    expect((await get(preview, 1, 1)).status).toBe(401);
    expect((await get(preview, 1, 0)).status).toBe(401);
    expect(query).toHaveBeenCalledTimes(3);
  });
  test('retries a changed pairing and keeps a failed results read distinct from zero games', async () => {
    let reads = 0;
    query.mockImplementation(async (text: string) => {
      if (text.includes('status_checked_at')) {
        const opponent = ++reads === 1 ? 2 : 3;
        return {
          rows: [
            {
              ...game,
              sides: [
                { teamId: 1, member: true },
                { teamId: opponent, member: true },
              ],
              status: 'in_progress',
              basketball_date: '2024-11-01',
              tipoff: '2024-11-01T20:00:00Z',
            },
          ],
        };
      }
      if (text.includes('before_target')) throw new Error('private');
      return { rows: [] };
    });
    const result = await (await get(preview)).json();
    expect(reads).toBe(3);
    expect(result).toMatchObject({
      game: { away: { teamId: 3 } },
      analysis: { home: { overall: null, statsSeason: null } },
    });
    expect(result.issues).toContainEqual({
      section: 'results',
      reason: 'source_error',
    });
    expect(
      query.mock.calls.some(([text]) => text.includes('team_season_snapshot')),
    ).toBe(false);
  });
  test('a final on the fresh read discards assembled analysis', async () => {
    let reads = 0;
    query.mockImplementation(async (text: string) => ({
      rows: text.includes('status_checked_at')
        ? [
            ++reads === 1
              ? {
                  ...game,
                  status: 'in_progress',
                  basketball_date: '2024-11-01',
                  tipoff: '2024-11-01T20:00:00Z',
                }
              : game,
          ]
        : [],
    }));
    expect(await (await get(preview)).json()).toMatchObject({
      analysis: null,
      game: { status: 'final' },
    });
    expect(reads).toBe(2);
  });
  test('features authorize before lookup and check release and earlier seasons', async () => {
    for (const [id, tier] of [
      [101, 3],
      [102, 3],
      [1, 1],
    ])
      expect((await get(features, id, tier)).status).toBe(401);
    const past = '/games/pregame/features?season=2026';
    expect((await get(past)).status).toBe(401);
    expect((await get(past + '&cursor=A')).status).toBe(401);
    expect((await get('/games/pregame/features?season=2013')).status).toBe(422);
    expect((await get(features, 1, 0)).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    for (let season = 2014; season <= 2027; season++) {
      const path = `/games/pregame/features?season=${season}`;
      expect((await get(path, 1, 3)).status).toBe(200);
    }
    expect((await get(features)).status).toBe(200);
    expect((await get(features + '&gameId=42')).status).toBe(404);
  });
  test('rollover changes tier access without releasing another season', async () => {
    jest.mocked(gameSelectors.seasonNow).mockReturnValue(2028);
    expect((await get(features)).status).toBe(401);
    expect(
      (await get('/games/pregame/features?season=2028', 1, 3)).status,
    ).toBe(422);
    expect(query).not.toHaveBeenCalled();
    expect((await get(features, 1, 3)).status).toBe(200);
  });
  test.each([schedule, preview, features])(
    'preserves quota for %s',
    async (path) => {
      expect((await get(path, 1, 2, 0)).status).toBe(429);
      expect(query).not.toHaveBeenCalled();
    },
  );
  test.each([
    schedule + '&date=2024-11-01',
    '/games/schedule?date=2025-02-29',
    '/games/schedule?cursor=A',
    preview + '?include=all',
    '/games/2x/preview',
    '/games/0/preview',
    '/games/2147483648/preview',
    '/games/pregame/features',
    features + '&season=2025',
    features + '&limit=1',
    features + '&teamId=1e1',
    features + '&date=',
  ])('rejects %s', async (path) => {
    expect((await get(path)).status).toBe(400);
    expect(mockRefund).toHaveBeenCalledTimes(1);
  });
  test('502 feature rows paginate by whole games and bind team filters', async () => {
    const candidates = Array.from({ length: 251 }, (_, index) => {
      const sides = [{ teamId: 1 }, { teamId: 2 }];
      const gameId = index + 1;
      const fixture = {
        season: 2027,
        seasonType: 'regular',
        tipoff: '2026-12-15T00:00:00.000001Z',
        basketballDate: '2026-12-14',
        gameId,
      };
      const pair = sides.map(({ teamId }, i) => ({
        ...fixture,
        teamId,
        opponentId: 3 - teamId,
        isHome: !i,
        origin: 'captured',
        market: { spread: 0, unverifiedSpread: null },
      }));
      return {
        ...fixture,
        oriented: true,
        member: true,
        sides,
        features: pair.map(({ market, ...row }) => ({
          ...row,
          inputs: JSON.stringify({ market }),
        })),
      };
    });
    query.mockResolvedValueOnce({ rows: candidates });
    const page = await (await get(features)).json();
    expect(page.rows).toHaveLength(500);
    expect(page.rows[499].gameId).toBe(250);
    const next = features + '&cursor=' + page.nextCursor;
    expect((await get(next + '&teamId=1')).status).toBe(400);
    query.mockResolvedValueOnce({ rows: candidates.slice(250) });
    const end = await (await get(next)).json();
    expect(end.nextCursor).toBeNull();
    expect(end.rows).toHaveLength(2);
    query.mockResolvedValueOnce({ rows: candidates.slice(250) });
    expect((await (await get(features + '&gameId=251')).json()).rows).toEqual(
      end.rows,
    );
  });
  test('a 501-game fallback day continues only with its resolved date', async () => {
    const date = '2025-01-01';
    const games = Array.from({ length: 501 }, (_, i) => ({
      ...game,
      game_id: i + 1,
      start_time_tbd: true,
      tipoff: null,
      basketball_date: date,
    }));
    query
      .mockResolvedValueOnce({ rows: [{ games: [] }] })
      .mockResolvedValueOnce({ rows: [{ date }] })
      .mockResolvedValueOnce({ rows: [{ visible_games: 501, games }] })
      .mockResolvedValueOnce({ rows: [{ date: null }] });
    const page = await (await get('/games/schedule')).json();
    expect(page.selection).toBe('next');
    expect(page.games).toHaveLength(500);
    expect((await get(schedule + '&cursor=' + page.nextCursor)).status).toBe(
      400,
    );
    query
      .mockResolvedValueOnce({
        rows: [{ visible_games: 501, games: games.slice(500) }],
      })
      .mockResolvedValueOnce({ rows: [{ date: null }] });
    const last = await (
      await get('/games/schedule?date=' + date + '&cursor=' + page.nextCursor)
    ).json();
    expect(last).toMatchObject({ nextCursor: null, games: [{ gameId: 501 }] });
  });
  test('missing and failed core reads are distinct', async () => {
    expect((await get(preview)).status).toBe(404);
    query.mockRejectedValueOnce(new Error('private'));
    const response = await get(preview);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('private');
  });
});
