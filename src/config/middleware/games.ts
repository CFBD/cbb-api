import type { RequestHandler } from 'express';
import { seasonNow, selectors } from '../../app/games/selectors';
import { TeamProfileError } from '../../app/teams/directory';
import { requirePatreonTier } from './patreon';

// Check the raw selectors before TSOA converts query and path parameters.
export const validateGameSchedule: RequestHandler = (req, _res, next) => {
  selectors(req.query, ['date', 'cursor']);
  next();
};

export const validateGamePreview: RequestHandler = (req, _res, next) => {
  selectors(req.query, []);
  selectors(req.params, ['gameId']);
  next();
};

export const validatePregameFeatures: RequestHandler = (req, res, next) => {
  selectors(req.query, ['season', 'gameId', 'teamId', 'date', 'cursor']);
  const season = Number(req.query.season);
  const current = seasonNow();
  if (season < 2014 || season > current)
    return next(new TeamProfileError(422, 'Unsupported season.'));
  if (season < current) return requirePatreonTier(3)(req, res, next);
  next();
};
