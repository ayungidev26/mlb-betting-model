import { buildMlbGameIdentity } from "./gameIdentity.js"
import { historicalDate } from "./historicalGames.js"
import { classifyMlbGameType } from "./mlbGameEligibility.js"
import { fetchJsonWithRetry } from "./upstreamFetch.js"

export async function loadSeasonScoringEligibility({ dateFrom, dateTo }) {
  const schedule = await fetchJsonWithRetry(
    `https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=${dateFrom}&endDate=${dateTo}`
  )
  if (!Array.isArray(schedule.dates) || !schedule.dates.length) {
    throw new Error("MLB schedule is unavailable for season scoring")
  }

  const excludedTypes = new Map()
  const postponedDates = new Set()
  for (const { date, games } of schedule.dates) {
    for (const game of games) {
      const key = buildMlbGameIdentity(game.gamePk)
      if (!key) continue
      const type = classifyMlbGameType(game.gameType)
      if (type === "spring" || type === "exhibition") {
        excludedTypes.set(key, type === "spring" ? "springTraining" : game.gameType === "A" ? "allStar" : "exhibition")
      }
      if (game.status?.detailedState === "Postponed") {
        postponedDates.add(`${date}|${key}`)
      }
    }
  }

  return (prediction, archiveDate, finalsById) => {
    const gameId = prediction.gamePk ?? prediction.gameId
    const key = /^\d+$/.test(String(gameId)) ? buildMlbGameIdentity(gameId) : prediction.matchKey
    const exclusion = excludedTypes.get(key)
    if (exclusion) return exclusion
    if (prediction.seasonType === "spring") return "springTraining"
    if (prediction.seasonType === "exhibition") return "exhibition"
    if (postponedDates.has(`${archiveDate}|${key}`)) return "postponedOrRelisted"
    const final = finalsById.get(key)
    return final && historicalDate(final) !== archiveDate ? "postponedOrRelisted" : null
  }
}
