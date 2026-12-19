import {
  validateGamePreview,
  validateGameSchedule,
  validatePregameFeatures,
} from '../../config/middleware/games';
import { getGameSchedule } from './schedule';
import { getGamePreview } from './preview';
import { getPregameFeatures } from './pregameFeatures';
import type { Request as ExpressRequest } from 'express';
import { getRecords } from '../teams/results';
import { requirePatreonTier } from '../../config/middleware/patreon';
import {
  Route,
  Path,
  Tags,
  Controller,
  Get,
  Query,
  Middlewares,
  Request,
} from 'tsoa';
import {
  getBroadcasts,
  getGamePlayerStatistics,
  getGames,
  getGameTeamStatistics,
  getScoreboard,
} from './service';
import {
  GameSchedule,
  GamePreview,
  PregameFeatures,
  TeamRecords,
  GameBoxScorePlayers,
  GameBoxScoreTeam,
  GameInfo,
  GameMediaInfo,
  ScoreboardGame,
} from './types';
import { GameStatus, SeasonType } from '../enums';

import middlewares from '../../config/middleware';

@Route('games')
@Middlewares(middlewares.standard)
@Tags('games')
export class GamesController extends Controller {
  /**
   * Returns up to 500 games for the specified date. Defaults to today or the next day with games.
   * @param date The Eastern date to return (YYYY-MM-DD).
   * @param cursor The nextCursor value from the previous page.
   * @maxLength cursor 1024
   */
  @Get('schedule')
  @Middlewares(validateGameSchedule)
  public async getGameSchedule(
    @Query() date?: string,
    @Query() cursor?: string,
  ): Promise<GameSchedule> {
    this.setHeader('Cache-Control', 'no-store');
    return await getGameSchedule(date, cursor);
  }

  /**
   * Returns game details and pregame analysis when available. This endpoint requires Patreon Tier 2 access or higher.
   * @param gameId The game ID.
   * @isInt gameId
   */
  @Get('{gameId}/preview')
  @Middlewares(
    requirePatreonTier(2, { allowWebsitePage: true }),
    validateGamePreview,
  )
  public async getGamePreview(@Path() gameId: number): Promise<GamePreview> {
    this.setHeader('Cache-Control', 'no-store');
    return await getGamePreview(gameId);
  }

  /**
   * Returns up to 500 rows of pregame features, one per team per game.
   * This endpoint requires Patreon Tier 2 access or higher. Earlier seasons require Tier 3 access or higher.
   * @param season The season to return.
   * @param gameId Filters results to the specified game ID.
   * @param teamId Filters results to the specified team ID.
   * @param date Filters results to the specified Eastern date (YYYY-MM-DD).
   * @param cursor The nextCursor value from the previous page.
   * @isInt season
   * @isInt gameId
   * @isInt teamId
   * @maxLength cursor 1024
   */
  @Get('pregame/features')
  @Middlewares(requirePatreonTier(2), validatePregameFeatures)
  public async getPregameFeatures(
    @Query() season: number,
    @Query() gameId?: number,
    @Query() teamId?: number,
    @Query() date?: string,
    @Query() cursor?: string,
  ): Promise<PregameFeatures> {
    this.setHeader('Cache-Control', 'no-store');
    return await getPregameFeatures({
      season,
      gameId,
      teamId,
      date,
      cursor,
    });
  }

  /**
   * Returns up to 3,000 games that match the filters, ordered by start date.
   * @param startDateRange Includes games starting at or after this ISO 8601 timestamp.
   * @param endDateRange Includes games starting at or before this ISO 8601 timestamp.
   * @param team Filters results to the specified team name.
   * @param conference Filters results to the specified conference abbreviation.
   * @param season Filters results to the specified season.
   * @param seasonType Filters results to the specified season type.
   * @param status Filters results to the specified game status.
   * @param tournament Filters results to the specified tournament, such as NCAA or NIT.
   * @isInt season
   */
  @Get()
  public async getGames(
    @Query() startDateRange?: Date,
    @Query() endDateRange?: Date,
    @Query() team?: string,
    @Query() conference?: string,
    @Query() season?: number,
    @Query() seasonType?: SeasonType,
    @Query() status?: GameStatus,
    @Query() tournament?: string,
  ): Promise<GameInfo[]> {
    return await getGames(
      startDateRange,
      endDateRange,
      team,
      conference,
      season,
      seasonType,
      status,
      tournament,
    );
  }

  /**
   * Returns broadcast records for up to 3,000 games that match the filters, ordered by start date.
   * @param startDateRange Includes games starting at or after this ISO 8601 timestamp.
   * @param endDateRange Includes games starting at or before this ISO 8601 timestamp.
   * @param team Filters results to the specified team name.
   * @param conference Filters results to the specified conference abbreviation.
   * @param season Filters results to the specified season.
   * @param seasonType Filters results to the specified season type.
   * @param tournament Filters results to the specified tournament, such as NCAA or NIT.
   */
  @Get('media')
  public async getBroadcasts(
    @Query() startDateRange?: Date,
    @Query() endDateRange?: Date,
    @Query() team?: string,
    @Query() conference?: string,
    @Query() season?: number,
    @Query() seasonType?: SeasonType,
    @Query() tournament?: string,
  ): Promise<GameMediaInfo[]> {
    return await getBroadcasts(
      startDateRange,
      endDateRange,
      team,
      conference,
      season,
      seasonType,
      tournament,
    );
  }

  /**
   * Returns team box scores and advanced metrics for up to 3,000 games that match the filters, ordered by start date.
   * @param startDateRange Includes games starting at or after this ISO 8601 timestamp.
   * @param endDateRange Includes games starting at or before this ISO 8601 timestamp.
   * @param team Filters results to the specified team name.
   * @param conference Filters results to the specified conference abbreviation.
   * @param season Filters results to the specified season.
   * @param seasonType Filters results to the specified season type.
   * @param tournament Filters results to the specified tournament, such as NCAA or NIT.
   */
  @Get('teams')
  public async getGameTeams(
    @Query() startDateRange?: Date,
    @Query() endDateRange?: Date,
    @Query() team?: string,
    @Query() conference?: string,
    @Query() season?: number,
    @Query() seasonType?: SeasonType,
    @Query() tournament?: string,
  ): Promise<GameBoxScoreTeam[]> {
    return await getGameTeamStatistics(
      startDateRange,
      endDateRange,
      team,
      conference,
      season,
      seasonType,
      tournament,
    );
  }

  /**
   * Returns player box scores and advanced metrics for up to 1,000 games that match the filters, ordered by start date.
   * @param startDateRange Includes games starting at or after this ISO 8601 timestamp.
   * @param endDateRange Includes games starting at or before this ISO 8601 timestamp.
   * @param team Filters results to the specified team name.
   * @param conference Filters results to the specified conference abbreviation.
   * @param season Filters results to the specified season.
   * @param seasonType Filters results to the specified season type.
   * @param tournament Filters results to the specified tournament, such as NCAA or NIT.
   */
  @Get('players')
  public async getGamePlayers(
    @Query() startDateRange?: Date,
    @Query() endDateRange?: Date,
    @Query() team?: string,
    @Query() conference?: string,
    @Query() season?: number,
    @Query() seasonType?: SeasonType,
    @Query() tournament?: string,
  ): Promise<GameBoxScorePlayers[]> {
    return await getGamePlayerStatistics(
      startDateRange,
      endDateRange,
      team,
      conference,
      season,
      seasonType,
      tournament,
    );
  }
}

@Route('scoreboard')
@Middlewares(middlewares.standard)
@Tags('games')
export class ScoreboardController extends Controller {
  /**
   * Returns live scoreboard data. This endpoint requires Patreon Tier 1 access or higher.
   * @param conference Filters results to the specified conference abbreviation.
   */
  @Get()
  @Middlewares(requirePatreonTier(1))
  public async getScoreboard(
    @Query() conference?: string,
  ): Promise<ScoreboardGame[]> {
    return await getScoreboard(conference);
  }
}

@Route('records')
@Middlewares(middlewares.standard)
@Tags('games')
export class RecordsController extends Controller {
  /**
   * Returns team records and splits. Provide at least a season or team.
   * @param season Filters results to the specified season. Omit to return only seasons the team played.
   * @param team Filters results to the specified team name. Omit when using teamId.
   * @param conference Filters results to the specified conference abbreviation.
   * @param teamId Filters results to the specified team ID.
   * @isInt season
   * @isInt teamId
   */
  @Get()
  public async getRecords(
    @Request() request: ExpressRequest,
    @Query() season?: number,
    @Query() team?: string,
    @Query() conference?: string,
    @Query() teamId?: number,
  ): Promise<TeamRecords[]> {
    this.setHeader('Cache-Control', 'no-store');
    return getRecords(request.query, { season, team, conference, teamId });
  }
}
