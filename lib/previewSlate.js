const dateKey = "2026-07-18"

const awayPitching = { stats: { wins: 8, losses: 4, innings: 106.2, era: 3.28, whip: 1.12, fip: 3.41, xera: 3.36 } }
const homePitching = { stats: { wins: 7, losses: 6, innings: 97.1, era: 4.02, whip: 1.25, fip: 3.92, xera: 4.08 } }
const awayOffense = {
  rating: 108,
  stats: { overall: { weightedRunsCreatedPlus: 112, ops: 0.769, isolatedPower: 0.183, strikeoutRate: 0.219, walkRate: 0.089 } }
}
const homeOffense = {
  rating: 98,
  stats: { overall: { weightedRunsCreatedPlus: 96, ops: 0.711, isolatedPower: 0.148, strikeoutRate: 0.237, walkRate: 0.076 } }
}

export const previewSlate = {
  dateKey,
  slate: { status: "scheduled" },
  games: [
    {
      gameId: "preview-1",
      date: `${dateKey}T23:05:00Z`,
      lifecycle: "upcoming",
      awayTeam: "Los Angeles Dodgers",
      homeTeam: "Boston Red Sox",
      awayPitcher: "Yoshinobu Yamamoto",
      homePitcher: "Brayan Bello",
      awayWinProbability: 0.61,
      homeWinProbability: 0.39,
      pitcherModel: { away: awayPitching, home: homePitching },
      offenseModel: { away: awayOffense, home: homeOffense },
      bullpenModel: {
        away: { rating: 85, stats: { era: 3.54, fip: 3.68 } },
        home: { rating: 68, stats: { era: 4.07, fip: 4.18 } }
      },
      ballpark: {
        venue: "Fenway Park",
        classification: "hitter-friendly",
        runFactor: 1.07,
        homeRunFactor: 0.97,
        leftHandedHitterFactor: 1.03,
        rightHandedHitterFactor: 1.08
      },
      ballparkModel: {
        away: { expectedRuns: 4.9, ratingAdjustment: 2.4, factors: { handednessFactor: 1.03 } },
        home: { expectedRuns: 4.1, ratingAdjustment: 1.8, factors: { handednessFactor: 1.08 } }
      },
      edge: 0.064,
      recommendedBet: "Los Angeles Dodgers",
      recommendation: "Bet",
      bestOdds: -120,
      bestSportsbookName: "FanDuel",
      draftKingsOdds: -125,
      fanDuelOdds: -120,
      teamMoneylines: {
        away: { draftKings: -125, fanDuel: -120 },
        home: { draftKings: 108, fanDuel: 104 }
      }
    },
    {
      gameId: "preview-2",
      date: `${dateKey}T20:10:00Z`,
      lifecycle: "live",
      awayTeam: "Seattle Mariners",
      homeTeam: "Houston Astros",
      awayPitcher: "Logan Gilbert",
      homePitcher: "Hunter Brown",
      pitcherModel: {
        away: { stats: { wins: 10, losses: 4, innings: 112.1, era: 3.07, whip: 1.09, fip: 3.25, xera: 3.19 } },
        home: { stats: { wins: 9, losses: 5, innings: 105.2, era: 3.31, whip: 1.15, fip: 3.48, xera: 3.39 } }
      },
      awayWinProbability: 0.48,
      homeWinProbability: 0.52,
      edge: 0.025,
      recommendedBet: "Houston Astros",
      recommendation: "Bet",
      bestOdds: 102,
      bestSportsbookName: "DraftKings",
      draftKingsOdds: 102,
      fanDuelOdds: -105,
      teamMoneylines: {
        away: { draftKings: -120, fanDuel: -115 },
        home: { draftKings: 102, fanDuel: -105 }
      }
    },
    {
      gameId: "preview-3",
      date: `${dateKey}T17:10:00Z`,
      lifecycle: "completed",
      awayTeam: "Philadelphia Phillies",
      homeTeam: "New York Mets",
      awayPitcher: "Zack Wheeler",
      homePitcher: "Kodai Senga",
      pitcherModel: {
        away: { stats: { wins: 11, losses: 3, innings: 118.0, era: 2.81, whip: 1.02, fip: 3.03, xera: 2.94 } },
        home: { stats: { wins: 6, losses: 4, innings: 80.1, era: 3.67, whip: 1.27, fip: 3.80, xera: 3.72 } }
      },
      awayWinProbability: 0.57,
      homeWinProbability: 0.43,
      edge: 0.015,
      recommendedBet: "Philadelphia Phillies",
      recommendation: "Pass",
      bestOdds: -125,
      bestSportsbookName: "DraftKings",
      draftKingsOdds: -125,
      fanDuelOdds: -130,
      teamMoneylines: {
        away: { draftKings: -125, fanDuel: -130 },
        home: { draftKings: 110, fanDuel: 110 }
      }
    },
    {
      gameId: "preview-4",
      date: "2026-07-19T01:40:00Z",
      lifecycle: "upcoming",
      awayTeam: "San Francisco Giants",
      homeTeam: "San Diego Padres",
      recommendation: "Pass"
    }
  ]
}
