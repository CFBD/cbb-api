import { NextFunction, Request, RequestHandler, Response } from 'express';
import { ApiUser, AuthorizationError } from '../../globals';

export const requirePatreonTier = (
  requiredLevel: 1 | 2 | 3,
  options: { allowWebsitePage?: boolean } = {},
): RequestHandler => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = (req as Request & { user?: ApiUser }).user;
    if (
      options.allowWebsitePage &&
      user?.principalClass === 'websitePage' &&
      req.method === 'GET' &&
      requiredLevel === 2 &&
      (req.route?.path === '/stats/team/leaderboard' ||
        req.route?.path === '/games/:gameId/preview')
    ) {
      next();
      return;
    }
    if (user && user.patronLevel >= requiredLevel) {
      next();
      return;
    }

    next(
      new AuthorizationError(
        `Unauthorized. This endpoint requires a Patreon subscription at Tier ${requiredLevel} or higher.`,
      ),
    );
  };
};
