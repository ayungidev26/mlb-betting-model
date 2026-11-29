import { getStatsSeason, publishSeasonStats } from "../../lib/seasonStats.js"
// Data contract reference: see docs/data-contracts.md for canonical Game, OddsRecord, Prediction, Edge, and matchKey shapes.
import { redis } from "../../lib/upstash.js"
import { getEasternDateKey } from "../../lib/cronSchedule.js"
import { requireOperationalRouteAccess } from "../../lib/apiSecurity.js"
import { sendRouteError } from "../../lib/apiErrors.js"
import { fetchJsonWithRetry } from "../../lib/upstreamFetch.js"
import { publishStatsCandidate, validateStatsCandidate } from "../../lib/statsQuality.js"
import {
  buildLeaguePitchingContext,
  fetchSavantPitcherStatMap,
  getAdvancedPitcherStats,
  normalizePitcherStatRecord,
  parseInningsPitched
} from "../../lib/pitcherStats.js"
import {
  enforceIpRateLimit,
  enforceJobLock,
  releaseJobLock
} from "../../lib/apiGuards.js"

const FETCH_PITCHER_STATS_RATE_LIMIT = {
  keyPrefix: "mlb:limit:fetchPitcherStats",
  limit: 6,
  windowSeconds: 60,
  routeName: "fetchPitcherStats"
}
const FETCH_PITCHER_STATS_LOCK = {
  key: "mlb:lock:fetchPitcherStats",
  ttlSeconds: 180,
  routeName: "fetchPitcherStats"
}

const PITCHER_PAGE_LIMIT = 1000
const PEOPLE_BATCH_SIZE = 100
const MLB_REQUEST_CONCURRENCY = 5
const LOW_FETCHED_PITCHERS_THRESHOLD = 200
const SAVED_DELTA_WARNING_THRESHOLD = 0.15
// A transient provider incident should not take the entire model offline. Pitcher
// season totals remain useful for several days, and the quality gate below still
// requires the cache to cover every announced starter on the current slate.
const MAX_FALLBACK_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000

function createPitcherQualityError(metadata) {
  const error = new Error(
    `Pitcher refresh failed quality gates: ${metadata?.reasons?.join(", ") || "unknown reason"}`
  )
  error.code = "UPSTREAM_DATA_INCOMPLETE"
  return error
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length)
  let nextIndex = 0

  async function runWorker() {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      results[index] = await worker(items[index], index)
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length)
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))
  return results
}

async function fetchTeamPitchingStats(season) {
  const teamsUrl = "https://statsapi.mlb.com/api/v1/teams?sportId=1"
  const teamsData = await fetchJsonWithRetry(teamsUrl)
  const statsByTeam = await mapWithConcurrency(
    teamsData.teams || [],
    MLB_REQUEST_CONCURRENCY,
    async team => {
      try {
        const statsUrl =
          `https://statsapi.mlb.com/api/v1/teams/${team.id}/stats?stats=season&group=pitching&season=${season}&gameType=R`

        const statsData = await fetchJsonWithRetry(statsUrl)
        const stat = statsData.stats?.[0]?.splits?.[0]?.stat

        if (stat) {
          return stat
        }
      } catch (error) {
        console.warn(
          "fetchPitcherStats: unable to fetch team pitching stats",
          team?.id,
          error?.message || error
        )
      }

      return null
    }
  )

  return statsByTeam.filter(Boolean)
}

async function fetchAllPitchingStatSplits(season) {
  const splits = []
  let offset = 0

  while (true) {
    const statsUrl =
      `https://statsapi.mlb.com/api/v1/stats?stats=season&group=pitching&season=${season}&gameType=R&sportIds=1&playerPool=ALL&limit=${PITCHER_PAGE_LIMIT}&offset=${offset}`

    const statsData = await fetchJsonWithRetry(statsUrl)
    const pageSplits = statsData.stats?.[0]?.splits || []

    if (pageSplits.length === 0) {
      break
    }

    splits.push(...pageSplits)

    if (pageSplits.length < PITCHER_PAGE_LIMIT) {
      break
    }

    offset += pageSplits.length
  }

  return splits
}

async function fetchPitcherMetadataById(pitcherIds = []) {
  const batches = []

  for (let index = 0; index < pitcherIds.length; index += PEOPLE_BATCH_SIZE) {
    batches.push(pitcherIds.slice(index, index + PEOPLE_BATCH_SIZE))
  }

  const batchResults = await mapWithConcurrency(
    batches,
    MLB_REQUEST_CONCURRENCY,
    async batch => {
      const batchMetadata = {}

      try {
        const peopleUrl = `https://statsapi.mlb.com/api/v1/people?personIds=${batch.join(",")}`
        const peopleData = await fetchJsonWithRetry(peopleUrl)

        for (const person of peopleData.people || []) {
          batchMetadata[String(person.id)] = {
            throwingHand: person?.pitchHand?.code || null,
            active: typeof person?.active === "boolean" ? person.active : null,
            fullName: person?.fullName || null,
            teamName: person?.currentTeam?.name || null,
            teamAbbr: person?.currentTeam?.abbreviation || null
          }
        }
      } catch (error) {
        console.warn(
          "fetchPitcherStats: unable to fetch pitcher metadata batch",
          batch.length,
          error?.message || error
        )
      }

      return batchMetadata
    }
  )

  return Object.assign({}, ...batchResults)
}

function dedupePitcherSplits(splits = []) {
  const dedupedById = new Map()
  let missingStatsCount = 0
  let duplicateCount = 0

  for (const split of splits) {
    const playerId = split?.player?.id
    const stat = split?.stat

    if (!playerId || !stat) {
      missingStatsCount += 1
      continue
    }

    const key = String(playerId)

    if (!dedupedById.has(key)) {
      dedupedById.set(key, split)
      continue
    }

    duplicateCount += 1

    const existing = dedupedById.get(key)
    const existingInnings = parseInningsPitched(existing?.stat?.inningsPitched) || 0
    const incomingInnings = parseInningsPitched(stat?.inningsPitched) || 0

    if (incomingInnings > existingInnings) {
      dedupedById.set(key, split)
    }
  }

  return {
    dedupedSplits: Array.from(dedupedById.values()),
    missingStatsCount,
    duplicateCount
  }
}

function buildPitcherStatsFromSplits({
  splits,
  pitcherMetadataById,
  savantPitcherStats,
  leagueContext
}) {
  const pitchersById = {}
  const pitcherNameAliasMap = {}
  const savedPitcherIds = new Set()
  let inactivePitchers = 0
  let duplicateNameCollisions = 0

  for (const split of splits) {
    const playerId = split?.player?.id
    const stat = split?.stat

    if (!playerId || !stat) {
      continue
    }

    const playerIdKey = String(playerId)
    const metadata = pitcherMetadataById[playerIdKey] || null

    if (metadata?.active === false) {
      inactivePitchers += 1
    }

    const pitcherName =
      split?.player?.fullName ||
      metadata?.fullName ||
      `Pitcher ${playerIdKey}`
    const teamName = split?.team?.name || metadata?.teamName || null
    const teamAbbr = split?.team?.abbreviation || metadata?.teamAbbr || null

    const advancedStat = getAdvancedPitcherStats(
      playerId,
      pitcherName,
      savantPitcherStats
    )

    pitchersById[playerIdKey] = {
      pitcherId: playerId,
      pitcherName,
      fullName: pitcherName,
      teamName,
      teamAbbr,
      throwingHand: metadata?.throwingHand || null,
      ...normalizePitcherStatRecord(stat, advancedStat, leagueContext)
    }
    const existingAliasIds = pitcherNameAliasMap[pitcherName] || []

    if (existingAliasIds.length > 0) {
      duplicateNameCollisions += 1
    }

    pitcherNameAliasMap[pitcherName] = [...existingAliasIds, playerId]

    savedPitcherIds.add(playerIdKey)
  }

  const pitcherStats = {
    version: "v3",
    byId: pitchersById,
    aliasMap: pitcherNameAliasMap
  }

  return {
    pitcherStats,
    savedPitchers: savedPitcherIds.size,
    inactivePitchers,
    duplicateNameCollisions
  }
}

async function savePitcherStats(redisClient, pitcherStats, statsMeta) {
  await redisClient.set("mlb:stats:pitchers", pitcherStats)
  await redisClient.set("mlb:stats:pitchers:meta", statsMeta)
}

function logPitcherPipelineWarnings({ pitchersFetched, pitchersSaved }) {
  if (pitchersFetched < LOW_FETCHED_PITCHERS_THRESHOLD) {
    console.warn("fetchPitcherStats: unusually low pitcher fetch count", {
      pitchersFetched,
      threshold: LOW_FETCHED_PITCHERS_THRESHOLD
    })
  }

  const dropoffRate = pitchersFetched > 0
    ? (pitchersFetched - pitchersSaved) / pitchersFetched
    : 0

  if (dropoffRate >= SAVED_DELTA_WARNING_THRESHOLD) {
    console.warn("fetchPitcherStats: pitchers saved differs significantly from fetched", {
      pitchersFetched,
      pitchersSaved,
      dropoffRate: Number(dropoffRate.toFixed(3)),
      threshold: SAVED_DELTA_WARNING_THRESHOLD
    })
  }
}

function getCacheTimestamp(metadata = {}) {
  // `lastUpdatedAt` is advanced when a fallback is served. Prefer the timestamp
  // of the underlying data so repeated fallbacks cannot make stale data appear
  // freshly fetched forever.
  const timestamp = Date.parse(
    metadata.dataLastUpdatedAt || metadata.lastUpdatedAt || metadata.generatedAt || ""
  )
  return Number.isFinite(timestamp) ? timestamp : null
}

function mergePitcherStats(cachedStats, refreshedStats) {
  if (!refreshedStats?.byId) {
    return cachedStats
  }

  const byId = {
    ...(cachedStats?.byId || {}),
    ...refreshedStats.byId
  }
  const aliasMap = { ...(cachedStats?.aliasMap || {}) }

  for (const [name, pitcherIds] of Object.entries(refreshedStats.aliasMap || {})) {
    aliasMap[name] = [...new Set([...(aliasMap[name] || []), ...pitcherIds])]
  }

  return {
    ...cachedStats,
    ...refreshedStats,
    byId,
    aliasMap
  }
}

async function useLastKnownGoodPitcherStats(redisClient, {
  games,
  season,
  refreshError,
  refreshedStats = null
}) {
  const [cachedStats, cachedMetadata] = await Promise.all([
    redisClient.get("mlb:stats:pitchers"),
    redisClient.get("mlb:stats:pitchers:meta")
  ])
  const cachedAt = getCacheTimestamp(cachedMetadata)
  const cacheAgeMs = cachedAt === null ? null : Date.now() - cachedAt

  if (
    !cachedStats?.byId ||
    getStatsSeason(cachedMetadata) !== season ||
    cacheAgeMs === null ||
    cacheAgeMs < 0 ||
    cacheAgeMs > MAX_FALLBACK_CACHE_AGE_MS
  ) {
    throw refreshError
  }

  // A partial refresh can contain a newly announced starter even when it is too
  // small to replace the full cache. Overlay it on the last-known-good season
  // snapshot so the quality gate evaluates the best data available from both.
  const fallbackStats = mergePitcherStats(cachedStats, refreshedStats)
  const quality = validateStatsCandidate({
    kind: "pitchers",
    candidate: fallbackStats,
    games,
    minimumPitchers: LOW_FETCHED_PITCHERS_THRESHOLD
  })

  if (quality.status !== "healthy") {
    throw refreshError
  }

  const fallbackMetadata = {
    ...cachedMetadata,
    ...quality,
    season,
    dateKey: getEasternDateKey(),
    generatedAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(),
    dataLastUpdatedAt: cachedMetadata.dataLastUpdatedAt || cachedMetadata.lastUpdatedAt || cachedMetadata.generatedAt,
    fallbackUsed: true,
    fallbackReason: refreshError?.code || refreshError?.name || "UPSTREAM_ERROR",
    cacheAgeMs,
    source: `${cachedMetadata.source || "statsapi.mlb.com"} (last-known-good fallback)`
  }

  await publishSeasonStats(redisClient, { kind: "pitchers", candidate: fallbackStats, metadata: fallbackMetadata })

  console.warn("fetchPitcherStats: serving recent last-known-good cache", {
    fallbackReason: fallbackMetadata.fallbackReason,
    cacheAgeMs,
    records: quality.records
  })

  return {
    pitchersFetched: 0,
    pitchersSaved: quality.records,
    fallbackUsed: true,
    sample: Object.values(fallbackStats.byId).slice(0, 3),
    metadata: fallbackMetadata
  }
}

export default async function handler(req, res) {
  if (!requireOperationalRouteAccess(req, res)) {
    return
  }

  let lockToken = null

  try {
    if (!await enforceIpRateLimit(req, res, redis, FETCH_PITCHER_STATS_RATE_LIMIT)) {
      return
    }

    lockToken = await enforceJobLock(req, res, redis, FETCH_PITCHER_STATS_LOCK)

    if (!lockToken) {
      return
    }

    const dateKey = getEasternDateKey()
    const season = Number(dateKey.slice(0, 4))
    const games = await redis.get("mlb:games:today")
    const currentGames = Array.isArray(games) ? games : []

    // Only the season splits are required to publish the pitcher cache. Team
    // context and Savant enrichments have safe fallbacks, so fetch all three
    // independent sources concurrently and do not let an enrichment outage
    // take down the daily stats pipeline.
    let rawPitcherSplits
    let teamPitchingStats
    let savantPitcherStats

    try {
      [rawPitcherSplits, teamPitchingStats, savantPitcherStats] = await Promise.all([
        fetchAllPitchingStatSplits(season),
        fetchTeamPitchingStats(season).catch(error => {
          console.warn(
            "fetchPitcherStats: unable to load team pitching context",
            error?.message || error
          )
          return []
        }),
        fetchSavantPitcherStatMap(season).catch(error => {
          console.warn(
            "fetchPitcherStats: unable to load Baseball Savant metrics",
            error?.message || error
          )
          return null
        })
      ])
    } catch (error) {
      const fallback = await useLastKnownGoodPitcherStats(redis, {
        games: currentGames,
        season,
        refreshError: error
      })
      return res.status(200).json(fallback)
    }
    const leagueContext = buildLeaguePitchingContext(teamPitchingStats)
    const {
      dedupedSplits,
      missingStatsCount,
      duplicateCount
    } = dedupePitcherSplits(rawPitcherSplits)

    const pitcherIds = dedupedSplits
      .map(split => split?.player?.id)
      .filter(Boolean)

    const pitcherMetadataById = await fetchPitcherMetadataById(pitcherIds)

    const {
      pitcherStats,
      savedPitchers,
      inactivePitchers,
      duplicateNameCollisions
    } = buildPitcherStatsFromSplits({
      splits: dedupedSplits,
      pitcherMetadataById,
      savantPitcherStats,
      leagueContext
    })

    const sample = Object.values(pitcherStats?.byId || {}).slice(0, 3)
    const pitchersFetched = rawPitcherSplits.length
    const pitchersSaved = savedPitchers
    const statsMeta = {
      ...validateStatsCandidate({ kind: "pitchers", candidate: pitcherStats, games: currentGames, minimumPitchers: currentGames.length ? LOW_FETCHED_PITCHERS_THRESHOLD : 0 }),
      lastUpdatedAt: new Date().toISOString(),
      dateKey,
      source: "statsapi.mlb.com + baseballsavant.mlb.com",
      version: pitcherStats.version,
      season,
      records: Object.keys(pitcherStats?.byId || {}).length,
      fetchedPitchers: pitchersFetched,
      pitchersFetched,
      dedupedPitchers: dedupedSplits.length,
      duplicatePitchers: duplicateCount,
      duplicateNameCollisions,
      missingStats: missingStatsCount,
      inactivePitchers,
      savedPitchers: pitchersSaved,
      pitchersSaved
    }

    const publication = await publishStatsCandidate(redis, { kind: "pitchers", candidate: pitcherStats, metadata: statsMeta })
    logPitcherPipelineWarnings({ pitchersFetched, pitchersSaved })
    if (!publication.published) {
      const fallback = await useLastKnownGoodPitcherStats(redis, {
        games: currentGames,
        season,
        refreshError: createPitcherQualityError(statsMeta),
        refreshedStats: pitcherStats
      })
      return res.status(200).json(fallback)
    }

    console.info("fetchPitcherStats summary", {
      pitchersFetched,
      dedupedPitchers: dedupedSplits.length,
      pitchersSaved,
      missingStatsCount,
      duplicateCount,
      duplicateNameCollisions,
      inactivePitchers,
      sample
    })

    res.status(200).json({
      pitchersFetched,
      pitchersSaved,
      sample,
      metadata: statsMeta
    })
  } catch (error) {
    return sendRouteError(res, "fetchPitcherStats", error)
  } finally {
    await releaseJobLock(redis, FETCH_PITCHER_STATS_LOCK.key, lockToken)
  }
}
