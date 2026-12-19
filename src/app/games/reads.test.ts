import { cursor, continuation, seasonNow, eastern } from './selectors';
import { details, Fixture } from './fixtures';
import { grade, Prior } from './previewResults';
import { featureReason } from './pregameFeatures';
import { PregameFeature } from './types';

test('calendar and season boundaries are independent', () => {
  const instant = new Date('2026-10-01T00:00:00Z');
  expect(seasonNow(instant)).toBe(2027);
  expect(eastern(instant)).toBe('2026-09-30');
  expect(seasonNow(new Date(+instant - 1))).toBe(2026);
});
test('continuation binds the exact operation, date, and precise seek key', () => {
  const filters = { date: '2026-12-14' };
  const tip = '2026-12-15T00:00:00.123456Z';
  const op = 'GetGameSchedule';
  const key = cursor(op, filters, [false, tip, 12]);
  expect(continuation(key, op, filters)).toEqual({
    tbd: false,
    tipoff: tip,
    gameId: 12,
  });
  expect(
    continuation(cursor(op, filters, [true, null, 13]), op, filters)?.gameId,
  ).toBe(13);
  expect(() => continuation(key, op, { date: '2026-12-15' })).toThrow();
  expect(() => continuation(key, 'GetPregameFeatures', filters)).toThrow();
  for (const after of [
    [true, tip, 12],
    [false, null, 12],
    [false, tip, 0],
    [true, null, 1, 2],
  ]) {
    expect(() =>
      continuation(cursor(op, filters, after), op, filters),
    ).toThrow();
  }
});
test('TBD is distinct from an unresolved participant or stale date', () => {
  const game = {
    season: seasonNow(),
    status: 'scheduled',
    startTimeTbd: true,
    basketballDate: '2026-12-14',
    sides: [{ teamId: 1 }, { teamId: 2 }],
  } as Fixture;
  expect(details(game, '2026-12-14').detailReason).toBeNull();
  expect(details(game, '2026-12-15').detailReason).toBe('status_unconfirmed');
  expect(
    details({ ...game, status: 'in_progress' }, '2026-12-15').detailReason,
  ).toBeNull();
  game.unresolved = true;
  game.sides[1].sourceId = '-1';
  expect(details(game)).toMatchObject({
    detailReason: 'unresolved_participant',
    away: { teamId: null, school: 'TBD', points: null },
  });
  expect(details({ ...game, status: 'final' }).detailReason).toBe('final');
});
test('away ATS flips the home line and preserves zero and missing prices', () => {
  const r = {
    homeTeamId: 2,
    team1Id: 1,
    team1Score: 67,
    team2Score: 70,
    winnerId: 2,
  };
  expect(
    grade([-3, 0, null, -4].map((spread) => ({ ...r, spread }) as Prior)),
  ).toMatchObject({
    games: 3,
    atsLosses: 1,
    atsWins: 1,
    atsPushes: 1,
    missingSpreadGames: 1,
  });
});
test('a stale, missing or inconsistent other side invalidates both features', () => {
  const sides = [{ teamId: 1 }, { teamId: 2 }];
  const g = {
    seasonType: 'regular',
    status: 'scheduled',
    oriented: true,
    member: true,
    sides,
    tipoff: '2026-12-15T00:00:00Z',
    upcoming: true,
    basketballDate: '2026-12-14',
  } as Parameters<typeof featureReason>[0];
  const pair = sides.map(
    ({ teamId }, i) =>
      ({
        teamId,
        opponentId: 3 - teamId,
        isHome: !i,
        tipoff: g.tipoff,
        basketballDate: g.basketballDate,
        seasonType: g.seasonType,
        market: { spread: 0, unverifiedSpread: null },
      }) as PregameFeature,
  );
  expect(featureReason(g, [])).toBe('scheduled');
  expect(featureReason({ ...g, upcoming: false }, [])).toBe('missing_capture');
  expect(featureReason(g, pair)).toBeNull();
  expect(featureReason({ ...g, basketballDate: '2026-12-15' }, pair)).toBe(
    'fixture_changed',
  );
  expect(featureReason(g, pair.slice(0, 1))).toBe('invalid_pair');
  expect(featureReason({ ...g, sides: [...g.sides!].reverse() }, pair)).toBe(
    'fixture_changed',
  );
  expect(featureReason(g, [pair[0], { ...pair[1], origin: 'replay' }])).toBe(
    'invalid_pair',
  );
});
