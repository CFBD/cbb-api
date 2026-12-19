import type {
  CountRecord,
  Coverage,
  ShotBucket,
} from '../teams/seasonOverviewTypes';
import type { TeamSeason } from '../teams/types';
import { GameStatus, SeasonType } from '../enums';

export interface GameInfo {
  /**
   * @isInt
   */
  id: number;
  sourceId: string;
  seasonLabel: string;
  /**
   * @isInt
   */
  season: number;
  seasonType: SeasonType;
  startDate: Date;
  startTimeTbd: boolean;
  neutralSite: boolean;
  conferenceGame: boolean;
  gameType: string | null;
  tournament: string | null;
  gameNotes: string | null;
  status: GameStatus;
  /**
   * @isInt
   */
  attendance: number | null;
  /**
   * @isInt
   */
  homeTeamId: number;
  homeTeam: string;
  /**
   * @isInt
   */
  homeConferenceId: number | null;
  homeConference: string | null;
  /**
   * @isInt
   */
  homeSeed: number | null;
  /**
   * @isInt
   */
  homePoints: number | null;
  /**
   * @isInt
   */
  homePeriodPoints: number[] | null;
  homeWinner: boolean | null;
  /**
   * @isInt
   */
  homeTeamEloStart: number | null;
  /**
   * @isInt
   */
  homeTeamEloEnd: number | null;
  /**
   * @isInt
   */
  awayTeamId: number;
  awayTeam: string;
  /**
   * @isInt
   */
  awayConferenceId: number | null;
  awayConference: string | null;
  /**
   * @isInt
   */
  awaySeed: number | null;
  /**
   * @isInt
   */
  awayPoints: number | null;
  /**
   * @isInt
   */
  awayPeriodPoints: number[] | null;
  awayWinner: boolean | null;
  /**
   * @isInt
   */
  awayTeamEloStart: number | null;
  /**
   * @isInt
   */
  awayTeamEloEnd: number | null;
  excitement: number | null;
  /**
   * @isInt
   */
  venueId: number | null;
  venue: string | null;
  city: string | null;
  state: string | null;
}

export interface GameMediaInfo {
  /**
   * @isInt
   */
  gameId: number;
  /**
   * @isInt
   */
  season: number;
  seasonLabel: string;
  seasonType: SeasonType;
  tournament: string | null;
  startDate: Date;
  startTimeTbd: boolean;
  /**
   * @isInt
   */
  homeTeamId: number;
  homeTeam: string;
  homeConference: string | null;
  /**
   * @isInt
   */
  awayTeamId: number;
  awayTeam: string;
  awayConference: string | null;
  neutralSite: boolean;
  conferenceGame: boolean;
  gameType: string | null;
  notes: string | null;
  broadcasts: {
    broadcastType: string;
    broadcastName: string;
  }[];
}

export interface ScoreboardGame {
  /**
   * @isInt
   */
  id: number;
  /**
   * @isDateTime
   */
  startDate: Date;
  startTimeTbd: boolean;
  tv: string | null;
  neutralSite: boolean;
  conferenceGame: boolean;
  status: GameStatus;
  /**
   * @isInt
   */
  period: number | null;
  clock: string | null;
  venue: string | null;
  city: string | null;
  state: string | null;
  homeTeam: {
    /**
     * @isInt
     */
    id: number;
    name: string;
    location: string | null;
    conference: string | null;
    conferenceAbbreviation: string | null;
    /**
     * @isInt
     */
    points: number | null;
    /**
     * @isInt
     */
    lineScores: number[] | null;
  };
  awayTeam: {
    /**
     * @isInt
     */
    id: number;
    name: string;
    location: string | null;
    conference: string | null;
    conferenceAbbreviation: string | null;
    /**
     * @isInt
     */
    points: number | null;
    /**
     * @isInt
     */
    lineScores: number[] | null;
  };
  betting: {
    spread: number | null;
    overUnder: number | null;
    homeMoneyline: number | null;
    awayMoneyline: number | null;
  };
}

export interface GameBoxScoreTeam {
  /**
   * @isInt
   */
  gameId: number;
  /**
   * @isInt
   */
  season: number;
  seasonLabel: string;
  seasonType: SeasonType;
  tournament: string | null;
  startDate: Date;
  startTimeTbd: boolean;
  /**
   * @isInt
   */
  teamId: number;
  team: string;
  conference: string | null;
  /**
   * @isInt
   */
  teamSeed: number | null;
  /**
   * @isInt
   */
  opponentId: number;
  opponent: string;
  opponentConference: string | null;
  /**
   * @isInt
   */
  opponentSeed: number | null;
  neutralSite: boolean;
  isHome: boolean;
  conferenceGame: boolean;
  gameType: string | null;
  notes: string | null;
  gameMinutes: number | null;
  pace: number | null;
  teamStats: GameBoxScoreTeamStats;
  opponentStats: GameBoxScoreTeamStats;
}

export interface GameBoxScoreTeamStats {
  fieldGoals: {
    made: number | null;
    attempted: number | null;
    pct: number | null;
  };
  twoPointFieldGoals: {
    made: number | null;
    attempted: number | null;
    pct: number | null;
  };
  threePointFieldGoals: {
    made: number | null;
    attempted: number | null;
    pct: number | null;
  };
  freeThrows: {
    made: number | null;
    attempted: number | null;
    pct: number | null;
  };
  rebounds: {
    offensive: number | null;
    defensive: number | null;
    total: number | null;
  };
  turnovers: {
    total: number | null;
    teamTotal: number | null;
  };
  fouls: {
    total: number | null;
    technical: number | null;
    flagrant: number | null;
  };
  points: {
    total: number | null;
    largestLead: number | null;
    byPeriod: number[] | null;
    inPaint: number | null;
    offTurnovers: number | null;
    fastBreak: number | null;
  };
  fourFactors: {
    effectiveFieldGoalPct: number | null;
    turnoverRatio: number | null;
    offensiveReboundPct: number | null;
    freeThrowRate: number | null;
  };
  assists: number | null;
  blocks: number | null;
  steals: number | null;
  possessions: number | null;
  rating: number | null;
  trueShooting: number | null;
  gameScore: number | null;
}

export interface GameBoxScorePlayers {
  /**
   * @isInt
   */
  gameId: number;
  /**
   * @isInt
   */
  season: number;
  seasonLabel: string;
  seasonType: SeasonType;
  tournament: string | null;
  startDate: Date;
  startTimeTbd: boolean;
  /**
   * @isInt
   */
  teamId: number;
  team: string;
  conference: string | null;
  /**
   * @isInt
   */
  teamSeed: number | null;
  /**
   * @isInt
   */
  opponentId: number;
  opponent: string;
  opponentConference: string | null;
  /**
   * @isInt
   */
  opponentSeed: number | null;
  neutralSite: boolean;
  isHome: boolean;
  conferenceGame: boolean;
  gameType: string | null;
  notes: string | null;
  gameMinutes: number | null;
  gamePace: number | null;
  players: {
    /**
     * @isInt
     */
    athleteId: number;
    athleteSourceId: string;
    name: string;
    /** Blank when the position is unavailable. */
    position: string;
    starter: boolean | null;
    ejected: boolean | null;
    minutes: number | null;
    points: number | null;
    turnovers: number | null;
    fouls: number | null;
    assists: number | null;
    steals: number | null;
    blocks: number | null;
    usage: number | null;
    offensiveRating: number | null;
    defensiveRating: number | null;
    netRating: number | null;
    effectiveFieldGoalPct: number | null;
    trueShootingPct: number | null;
    gameScore: number | null;
    assistsTurnoverRatio: number | null;
    freeThrowRate: number | null;
    offensiveReboundPct: number | null;
    fieldGoals: {
      made: number | null;
      attempted: number | null;
      pct: number | null;
    };
    twoPointFieldGoals: {
      made: number | null;
      attempted: number | null;
      pct: number | null;
    };
    threePointFieldGoals: {
      made: number | null;
      attempted: number | null;
      pct: number | null;
    };
    freeThrows: {
      made: number | null;
      attempted: number | null;
      pct: number | null;
    };
    rebounds: {
      offensive: number | null;
      defensive: number | null;
      total: number | null;
    };
  }[];
}

export interface TeamRecord {
  games: number;
  wins: number;
  losses: number;
  unresolved: number;
}

export interface TeamRecords extends TeamSeason {
  total: TeamRecord;
  conferenceGames: TeamRecord;
  homeGames: TeamRecord;
  awayGames: TeamRecord;
  neutralSiteGames: TeamRecord;
  regularSeason: TeamRecord;
  postseason: TeamRecord;
  unknownConferenceGames: number;
  unknownLocationGames: number;
  scoreConflictGames: number;
  complete: boolean;
}

export interface GameParticipant {
  teamId: number | null;
  school: string;
  sourceId: string | null;
  conferenceId: number | null;
  conference: string | null;
  member: boolean;
  seed: number | null;
  rank: number | null;
  pollState: 'ranked' | 'unranked' | 'unavailable';
  points: number | null;
}
export interface GameDetails {
  gameId: number;
  season: number;
  seasonLabel: string;
  seasonType: 'regular' | 'postseason';
  basketballDate: string | null;
  tipoff: string | null;
  startTimeTbd: boolean;
  status: 'scheduled' | 'in_progress' | 'final';
  statusCheckedAt: string;
  neutralSite: boolean;
  conferenceGame: boolean;
  tournament: string | null;
  venue: {
    id: number;
    name: string;
    city: string | null;
    state: string | null;
  } | null;
  home: GameParticipant;
  away: GameParticipant;
  pollDate: string | null;
  detailReason:
    | 'final'
    | 'unresolved_participant'
    | 'date_unknown'
    | 'status_unconfirmed'
    | null;
}
export interface GameIssue {
  section: string;
  reason:
    | 'no_games'
    | 'no_source_rows'
    | 'incomplete_inputs'
    | 'zero_denominator'
    | 'unclassified_shots'
    | 'nonmember'
    | 'ambiguous'
    | 'unsafe_cutoff'
    | 'source_error';
}
export interface GameContext {
  broadcasts: { type: string; name: string }[];
  market: {
    providerId: number;
    provider: string;
    homeSpread: number | null;
    total: number | null;
    homeMoneyline: number | null;
    awayMoneyline: number | null;
    quoteAt: string | null;
  } | null;
}
export interface ScheduleGame extends GameDetails, GameContext {
  issues: GameIssue[];
}
export interface GameSchedule {
  selection: 'today' | 'next' | 'explicit' | 'none';
  date: string | null;
  nextDate: string | null;
  assembledAt: string;
  coverage: {
    visibleGames: number;
    malformedGames: number;
    unresolvedGames: number;
    affiliationConflicts: number;
  };
  games: ScheduleGame[];
  nextCursor: string | null;
}
export interface PregameFactors {
  effectiveFieldGoalPct: number | null;
  turnoverPct: number | null;
  offensiveReboundPct: number | null;
  freeThrowRate: number | null;
}
export interface PregameRest {
  previousGameId: number | null;
  previousDate: string | null;
  days: number | null;
  backToBack: boolean | null;
}
export interface PregameRatings {
  targetDate: string;
  date: string | null;
  series: 'published' | 'replay' | null;
  createdAt: string | null;
  createdBeforeCutoff: boolean | null;
  games: number | null;
  offense: number | null;
  defense: number | null;
  net: number | null;
  offenseRank: number | null;
  defenseRank: number | null;
  netRank: number | null;
  srs: number | null;
}
export interface PregameTeam {
  name: string;
  member: boolean;
  conferenceId: number | null;
  conference: string | null;
}
export interface PregameInputs {
  team: PregameTeam;
  opponent: PregameTeam;
  record: CountRecord & { scoreConflicts: number };
  efficiency: {
    coveredGames: number;
    paceGames: number;
    pace: number | null;
    offense: PregameFactors;
    defense: PregameFactors;
  };
  recent: CountRecord & { scoredGames: number; meanMargin: number | null };
  rest: PregameRest;
  ratings: PregameRatings;
  startElo: number | null;
  market: {
    timing: 'observed' | 'unverified' | 'missing';
    providerId: number | null;
    provider: string | null;
    spread: number | null;
    total: number | null;
    observedAt: string | null;
    unverifiedSpread: number | null;
    unverifiedTotal: number | null;
  };
  issues: { section: string; reason: string }[];
}
export interface PregameFeature extends PregameInputs {
  gameId: number;
  teamId: number;
  opponentId: number;
  season: number;
  seasonType: 'regular' | 'postseason';
  tipoff: string;
  basketballDate: string;
  isHome: boolean;
  neutralSite: boolean;
  conferenceGame: boolean;
  venueId: number | null;
  origin: 'captured' | 'replay';
  observedAt: string | null;
  writtenAt: string;
  targetAt: string;
  cutoffAt: string;
}
export interface PregameFeatures {
  season: number;
  availability: 'available' | 'pending' | 'withheld' | null;
  reason:
    | 'scheduled'
    | 'time_tbd'
    | 'ineligible'
    | 'hidden'
    | 'invalid_pair'
    | 'fixture_changed'
    | 'missing_capture'
    | null;
  rows: PregameFeature[];
  nextCursor: string | null;
}
export interface PreviewMeeting {
  gameId: number;
  season: number;
  basketballDate: string;
  homeTeamId: number | null;
  team1Id: number;
  team2Id: number;
  team1Score: number | null;
  team2Score: number | null;
  winnerId: number | null;
  neutralSite: boolean;
  scoreConflict: boolean;
  opponentName: string | null;
}
export interface PreviewPlayer {
  athleteId: number;
  name: string;
  games: number;
  minutes: number;
  minutesPerGame: number | null;
  pointsPerGame: number | null;
  usagePct: number | null;
  usageGames: number;
}
export interface PreviewShooting {
  coverage: Coverage;
  trackedAttempts: number;
  buckets: ShotBucket[];
}
export interface PreviewTeam {
  overall: CountRecord | null;
  conference: CountRecord | null;
  ats: {
    eligibleGames: number;
    games: number;
    atsWins: number;
    atsLosses: number;
    atsPushes: number;
    missingSpreadGames: number;
    unusableResultGames: number;
  } | null;
  recentResults: PreviewMeeting[];
  rest: (PregameRest & { provisional: boolean }) | null;
  ratings: PregameRatings | null;
  startElo: number | null;
  statsSeason: number | null;
  generatedAt: string | null;
  efficiency: {
    coverage: Coverage;
    pace: number | null;
    paceGames: number;
    offense: PregameFactors;
    defense: PregameFactors;
  } | null;
  shooting: PreviewShooting | null;
  opponentShooting: PreviewShooting | null;
  leaders: {
    coverage: Coverage;
    scorers: PreviewPlayer[];
    usage: PreviewPlayer[];
  } | null;
}
export interface GameAnalysis extends GameContext {
  cutoffAt: string;
  provisional: boolean;
  home: PreviewTeam;
  away: PreviewTeam;
  series: {
    team1Wins: number;
    team2Wins: number;
    unresolved: number;
    streakTeamId: number | null;
    streakWins: number;
    meetings: PreviewMeeting[];
  } | null;
}
export interface GamePreview {
  game: GameDetails;
  assembledAt: string;
  analysis: GameAnalysis | null;
  issues: GameIssue[];
}
