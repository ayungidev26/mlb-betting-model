// Data contract reference: see docs/data-contracts.md for canonical Game, OddsRecord, Prediction, Edge, and matchKey shapes.
import { displayMlbTeamName } from "../../lib/teamNames.js"
import { redis } from "../../lib/upstash.js"
import { requireOperationalRouteAccess } from "../../lib/apiSecurity.js"
import { sendRouteError } from "../../lib/apiErrors.js"
import { historicalDate, prepareHistoricalEvaluation } from "../../lib/historicalGames.js"
import { buildMlbGameIdentity } from "../../lib/gameIdentity.js"
import { loadSeasonScoringEligibility } from "../../lib/seasonScoringEligibility.js"
import { evaluatePredictions, expandDateRangeInclusive, inferPredictedWinner } from "../../lib/evaluation.js"

function parsePersist(rawPersist) {
  if (rawPersist === undefined || rawPersist === null) {
    return { ok: true, value: true }
  }

  if (typeof rawPersist === "boolean") {
    return { ok: true, value: rawPersist }
  }

  if (typeof rawPersist === "string") {
    const normalized = rawPersist.trim().toLowerCase()

    if (normalized === "true") {
      return { ok: true, value: true }
    }

    if (normalized === "false") {
      return { ok: true, value: false }
    }
  }

  return {
    ok: false,
    message: "persist must be a boolean"
  }
}

function parseDateRange(body = {}) {
  const dateFrom = body?.dateFrom
  const dateTo = body?.dateTo

  if (typeof dateFrom !== "string" || typeof dateTo !== "string") {
    return {
      ok: false,
      message: "dateFrom and dateTo are required as YYYY-MM-DD strings"
    }
  }

  try {
    const dates = expandDateRangeInclusive(dateFrom, dateTo)

    return {
      ok: true,
      dateFrom,
      dateTo,
      dates
    }
  } catch (error) {
    return {
      ok: false,
      message: error?.message || "Invalid date range"
    }
  }
}

function summarizeUnmatched(unmatchedRecords = []) {
  const byReason = {}
  const byType = {}

  for (const record of unmatchedRecords) {
    const reason = record?.reason || "unknown"
    const type = record?.type || "unknown"

    byReason[reason] = (byReason[reason] || 0) + 1
    byType[type] = (byType[type] || 0) + 1
  }

  return {
    total: unmatchedRecords.length,
    byReason,
    byType
  }
}

function mergeUnmatchedStats(targetStats, sourceStats) {
  targetStats.total += sourceStats.total

  for (const [reason, count] of Object.entries(sourceStats.byReason)) {
    targetStats.byReason[reason] = (targetStats.byReason[reason] || 0) + count
  }

  for (const [type, count] of Object.entries(sourceStats.byType)) {
    targetStats.byType[type] = (targetStats.byType[type] || 0) + count
  }
}

function addScoredPick(groups, key, correct) {
  const totals = groups.get(key) ?? { scored: 0, correct: 0 }
  totals.scored += 1
  totals.correct += Number(correct)
  groups.set(key, totals)
}

function summarizeGroups(groups, keys = [...groups.keys()].sort()) {
  return keys.filter(key => groups.has(key)).map(key => ({ key, ...groups.get(key) }))
}

const CONFIDENCE_BUCKETS = [0, 50, 55, 60, 70]

function getSeasonFromDate(dateKey) {
  return Number.parseInt(String(dateKey).slice(0, 4), 10)
}

/**
 * Operational endpoint that evaluates stored daily predictions against historical finals.
 *
 * Request body:
 *   {
 *     "dateFrom": "YYYY-MM-DD", // required
 *     "dateTo": "YYYY-MM-DD",   // required
 *     "persist": true             // optional, defaults to true
 *   }
 *
 * Redis keys:
 *   - reads predictions: mlb:predictions:<date>
 *   - reads history:     mlb:games:historical:<season>
 *   - writes summary:    mlb:evaluation:<date> (when persist !== false)
 */
export default async function handler(req, res) {
  if (!requireOperationalRouteAccess(req, res)) {
    return
  }

  try {
    const parsedDateRange = parseDateRange(req?.body)

    if (!parsedDateRange.ok) {
      return res.status(400).json({
        error: "Invalid request body",
        code: "INVALID_REQUEST_BODY",
        details: parsedDateRange.message
      })
    }

    const parsedPersist = parsePersist(req?.body?.persist)

    if (!parsedPersist.ok) {
      return res.status(400).json({
        error: "Invalid request body",
        code: "INVALID_REQUEST_BODY",
        details: parsedPersist.message
      })
    }

    const result = await evaluateArchivedPredictions({ ...parsedDateRange, persist: parsedPersist.value, seasonScoring: req.body?.seasonScoring === true })
    return res.status(200).json(result)
  } catch (error) {
    return sendRouteError(res, "evaluatePredictions", error)
  }
}

export async function evaluateArchivedPredictions({ dates, dateFrom, dateTo, persist, seasonScoring = false }) {
  const seasonSet = new Set(dates.map(getSeasonFromDate))
  const historicalBySeason = new Map()

  for (const season of seasonSet) {
    const seasonGames = await redis.get(`mlb:games:historical:${season}`)
    historicalBySeason.set(season, Array.isArray(seasonGames) ? seasonGames : [])
  }

  const exclusionReason = seasonScoring ? await loadSeasonScoringEligibility({ dateFrom, dateTo }) : null
  const finalsById = new Map()
  if (seasonScoring) {
    for (const finals of historicalBySeason.values()) {
      for (const final of finals) {
        const id = buildMlbGameIdentity(final.gamePk)
        if (id) finalsById.set(id, final)
      }
    }
  }
  const excludedPicks = {}

  const aggregate = {
    gamesPredicted: 0,
    gamesMatchedToFinal: 0,
    correctPredictions: 0,
    brierNumerator: 0
  }

  const aggregateUnmatched = {
    total: 0,
    byReason: {},
    byType: {}
  }

  const byMonth = new Map()
  const byConfidence = new Map()
  const byTeam = new Map()
  const bySide = new Map()
  const perDay = []
  const archivedPredictions = new Map()
  const readBatchSize = 20
  for (let offset = 0; offset < dates.length; offset += readBatchSize) {
    const batch = dates.slice(offset, offset + readBatchSize)
    const predictions = await Promise.all(batch.map(date => redis.get(`mlb:predictions:${date}`)))
    batch.forEach((date, index) => archivedPredictions.set(date, predictions[index]))
  }

  for (const dateKey of dates) {
    const season = getSeasonFromDate(dateKey)
    const seasonResults = historicalBySeason.get(season) || []
    const dateResults = seasonResults
      .filter((game) => historicalDate(game) === dateKey)

    const predictions = archivedPredictions.get(dateKey)
    const eligiblePredictions = (Array.isArray(predictions) ? predictions : []).filter(prediction => {
      const reason = exclusionReason?.(prediction, dateKey, finalsById)
      if (!reason) return true
      if (inferPredictedWinner(prediction.homeWinProbability, prediction.awayWinProbability).winner) {
        excludedPicks[reason] = (excludedPicks[reason] || 0) + 1
      }
      return false
    })
    const inputs = prepareHistoricalEvaluation(eligiblePredictions, dateResults)

    const evaluation = evaluatePredictions(inputs.predictions, inputs.finals)
    const unmatchedStats = summarizeUnmatched(evaluation.unmatchedRecords)

    aggregate.gamesPredicted += evaluation.metrics.gamesPredicted
    aggregate.gamesMatchedToFinal += evaluation.metrics.gamesMatchedToFinal
    for (const { correct, prediction, predictedWinner, result } of evaluation.matchedRecords) {
      const probability = prediction[`${predictedWinner}WinProbability`]
      const confidenceBucket = CONFIDENCE_BUCKETS.findLast(min => probability >= min / 100)
      const pickedTeam = displayMlbTeamName(result[`${predictedWinner}Team`]) || "Unknown team"

      aggregate.correctPredictions += Number(correct)
      addScoredPick(byMonth, dateKey.slice(0, 7), correct)
      addScoredPick(byConfidence, confidenceBucket, correct)
      addScoredPick(byTeam, pickedTeam, correct)
      addScoredPick(bySide, predictedWinner, correct)
    }
    aggregate.brierNumerator += evaluation.metrics.brierScore * evaluation.metrics.gamesMatchedToFinal
    mergeUnmatchedStats(aggregateUnmatched, unmatchedStats)

    const daySummary = {
      date: dateKey,
      season,
      sourceKeys: {
        predictions: `mlb:predictions:${dateKey}`,
        historical: `mlb:games:historical:${season}`
      },
      metrics: evaluation.metrics,
      unmatchedStats,
      generatedAt: new Date().toISOString()
    }

    if (persist) {
      await redis.set(`mlb:evaluation:${dateKey}`, daySummary)
    }

    perDay.push(daySummary)
  }

  const gamesMatchedToFinal = aggregate.gamesMatchedToFinal

  return {
    ok: true,
    dateRange: {
      dateFrom: dateFrom,
      dateTo: dateTo,
      totalDays: dates.length
    },
    persist: persist,
    aggregate: {
      gamesPredicted: aggregate.gamesPredicted,
      gamesMatchedToFinal,
      correctPredictions: aggregate.correctPredictions,
      ...(seasonScoring && { excludedPicks }),
      breakdowns: {
        month: summarizeGroups(byMonth),
        confidence: summarizeGroups(byConfidence, CONFIDENCE_BUCKETS),
        team: summarizeGroups(byTeam),
        side: summarizeGroups(bySide, ["home", "away"])
      },
      coverageRate: aggregate.gamesPredicted === 0 ? 0 : gamesMatchedToFinal / aggregate.gamesPredicted,
      accuracy: gamesMatchedToFinal === 0 ? 0 : aggregate.correctPredictions / gamesMatchedToFinal,
      brierScore: gamesMatchedToFinal === 0 ? 0 : aggregate.brierNumerator / gamesMatchedToFinal
    },
    unmatchedStats: aggregateUnmatched,
    perDay
  }
}
