import type { Request as ExpressRequest } from 'express';
import { getMatchup, getTeamsATS } from './results';
import { getTeamDirectory } from './directory';
import { getTeamSeasonOverview } from './seasonOverview';
import { TeamDirectory, TeamSeasonOverview } from './seasonOverviewTypes';
import {
  Route,
  Tags,
  Controller,
  Get,
  Query,
  Middlewares,
  Path,
  Request,
} from 'tsoa';
import { getTeamRoster, getTeams } from './service';
import { TeamInfo, TeamRoster, Matchup, TeamATS } from './types';

import middlewares from '../../config/middleware';

@Route('teams')
@Middlewares(middlewares.standard)
@Tags('teams')
export class TeamsController extends Controller {
  /**
   * Returns historical matchups between two teams.
   * @param team1 The first team name. Provide either team1 or team1Id.
   * @param team2 The second team name. Provide either team2 or team2Id.
   * @param minSeason Includes games in or after this season.
   * @param maxSeason Includes games in or before this season.
   * @param team1Id The first team's ID.
   * @param team2Id The second team's ID.
   * @isInt team1Id
   * @isInt team2Id
   * @isInt minSeason
   * @isInt maxSeason
   */
  @Get('matchup')
  public async getMatchup(
    @Request() request: ExpressRequest,
    @Query() team1?: string,
    @Query() team2?: string,
    @Query() minSeason?: number,
    @Query() maxSeason?: number,
    @Query() team1Id?: number,
    @Query() team2Id?: number,
  ): Promise<Matchup> {
    this.setHeader('Cache-Control', 'no-store');
    return getMatchup(request.query, {
      team1,
      team2,
      minSeason,
      maxSeason,
      team1Id,
      team2Id,
    });
  }

  /**
   * Returns against-the-spread records for a season.
   * @param season The season to return.
   * @param team Filters results to the specified team name. Omit when using teamId.
   * @param conference Filters results to the specified conference abbreviation.
   * @param teamId Filters results to the specified team ID.
   * @isInt season
   * @isInt teamId
   */
  @Get('ats')
  public async getTeamsATS(
    @Request() request: ExpressRequest,
    @Query() season: number,
    @Query() team?: string,
    @Query() conference?: string,
    @Query() teamId?: number,
  ): Promise<TeamATS[]> {
    this.setHeader('Cache-Control', 'no-store');
    return getTeamsATS(request.query, { season, team, conference, teamId });
  }

  /** Returns full team directory and metadata for the specified season.
   * @isInt season
   */
  @Get('directory')
  public async getDirectory(@Query() season: number): Promise<TeamDirectory> {
    return getTeamDirectory(season);
  }

  /** Returns a stored full-season team overview
   * @param teamId Team ID filter
   * @param season Season filter
   * @isInt teamId
   * @isInt season
   */
  @Get('{teamId}/season/{season}/overview')
  public async getOverview(
    @Path() teamId: number,
    @Path() season: number,
  ): Promise<TeamSeasonOverview> {
    return getTeamSeasonOverview(teamId, season);
  }

  /**
   * Returns team and conference information.
   * @param conference Filters results to the specified conference abbreviation.
   * @param season Returns conference membership for the specified season.
   * @isInt season
   */
  @Get()
  public async getTeams(
    @Query() conference?: string,
    @Query() season?: number,
  ): Promise<TeamInfo[]> {
    return await getTeams(conference, season);
  }

  /**
   * Returns team rosters for a season.
   * @param season The season to return.
   * @param team Filters results to the specified team name.
   * @isInt season
   */
  @Get('roster')
  public async getTeamRoster(
    @Query() season: number,
    @Query() team?: string,
  ): Promise<TeamRoster[]> {
    return await getTeamRoster(season, team);
  }
}
