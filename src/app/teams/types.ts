export interface TeamInfo {
  /**
   * @isInt
   */
  id: number;
  sourceId: string;
  school: string;
  mascot: string | null;
  abbreviation: string | null;
  displayName: string | null;
  shortDisplayName: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
  /**
   * @isInt
   */
  currentVenueId: number | null;
  currentVenue: string | null;
  currentCity: string | null;
  currentState: string | null;
  /**
   * @isInt
   */
  conferenceId: number | null;
  conference: string | null;
  logos: string[] | null;
}

export interface TeamRoster {
  /**
   * @isInt
   */
  teamId: number;
  teamSourceId: string;
  team: string;
  conference: string | null;
  season: number;
  players: TeamRosterPlayer[];
}

export interface TeamRosterPlayer {
  /**
   * @isInt
   */
  id: number;
  sourceId: string;
  name: string;
  firstName: string | null;
  lastName: string | null;
  /**
   * @isInt
   */
  jersey: string | null;
  position: string | null;
  height: number | null;
  weight: number | null;
  hometown: {
    city: string | null;
    state: string | null;
    country: string | null;
    latitude: number | null;
    longitude: number | null;
    countyFips: string | null;
  };
  /**
   * @isDate
   */
  dateOfBirth: Date | null;
  startSeason: number;
  endSeason: number;
}

export interface MatchupGame {
  gameId: number;
  season: number;
  seasonType: string;
  date: string;
  startTimeTbd: boolean;
  neutralSite: boolean;
  venue: string | null;
  team1Id: number;
  team2Id: number;
  team1Score: number | null;
  team2Score: number | null;
  homeTeamId: number | null;
  winnerId: number | null;
  winner: string | null;
  scoreConflict: boolean;
  team1HasProfile: boolean;
  team2HasProfile: boolean;
}

export interface Matchup {
  team1: string;
  team2: string;
  team1Id: number;
  team2Id: number;
  minSeason: number;
  maxSeason: number;
  team1Wins: number;
  team2Wins: number;
  unresolved: number;
  unknownEligibilityGames: number;
  scoreConflictGames: number;
  games: MatchupGame[];
}

export interface TeamSeason {
  season: number;
  teamId: number;
  team: string;
  conference: string;
  unknownEligibilityGames: number;
}

export interface TeamATS extends TeamSeason {
  games: number;
  atsWins: number;
  atsLosses: number;
  atsPushes: number;
  avgCoverMargin: number | null;
  eligibleGames: number;
  unusableResultGames: number;
  missingSpreadGames: number;
  providerCounts: { providerId: number; provider: string; games: number }[];
}
