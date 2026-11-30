import { buildPublicPageError } from "./apiErrors.js"
import {
  getBestOddsForSelection,
  getSportsbookOddsForSelection
} from "./oddsHelpers.js"
import { getEasternDateKey } from "./cronSchedule.js"

function normalizeEdges(edges = []) {
  return Array.isArray(edges)
    ? edges.filter((edge) => edge?.matchKey)
    : []
}

function getFallbackSelectionFromPrediction(game) {
  if (typeof game?.homeWinProbability !== "number" || typeof game?.awayWinProbability !== "number") {
    return null
  }

  if (game.homeWinProbability === game.awayWinProbability) {
    return game.awayTeam || game.homeTeam || null
  }

  return game.homeWinProbability > game.awayWinProbability
    ? game.homeTeam
    : game.awayTeam
}

function buildFallbackOddsFields(game, gameOdds) {
  const fallbackSelection = getFallbackSelectionFromPrediction(game)

  if (!fallbackSelection || !gameOdds) {
    return {
      bestOdds: null,
      bestSportsbook: null,
      bestSportsbookName: null,
      draftKingsOdds: null,
      fanDuelOdds: null
    }
  }

  const bestLine = getBestOddsForSelection(gameOdds.sportsbooks || [], fallbackSelection)
  const fallbackOdds =
    fallbackSelection === game.homeTeam
      ? gameOdds.homeMoneyline
      : gameOdds.awayMoneyline

  const primarySportsbookName = gameOdds.sportsbookName || gameOdds.sportsbook || null
  const draftKingsLine = getSportsbookOddsForSelection(
    gameOdds.sportsbooks || [],
    fallbackSelection,
    ["draftkings"]
  )
  const fanDuelLine = getSportsbookOddsForSelection(
    gameOdds.sportsbooks || [],
    fallbackSelection,
    ["fanduel"]
  )

  return {
    bestOdds: bestLine?.odds ?? (typeof fallbackOdds === "number" ? fallbackOdds : null),
    bestSportsbook: bestLine?.sportsbook ?? gameOdds.sportsbook ?? null,
    bestSportsbookName: bestLine?.sportsbookName || primarySportsbookName,
    draftKingsOdds: typeof draftKingsLine?.odds === "number" ? draftKingsLine.odds : null,
    fanDuelOdds: typeof fanDuelLine?.odds === "number" ? fanDuelLine.odds : null
  }
}

function getTeamMoneylines(game, gameOdds) {
  if (!gameOdds) return {}

  const sportsbooks = Array.isArray(gameOdds.sportsbooks) ? gameOdds.sportsbooks : []
  const primaryBook = String(gameOdds.sportsbook || "").toLowerCase()
  const forTeam = (team, primaryPrice) => {
    const forBook = (book) => getSportsbookOddsForSelection(sportsbooks, team, [book])?.odds ??
      (primaryBook === book && typeof primaryPrice === "number" ? primaryPrice : null)

    return { draftKings: forBook("draftkings"), fanDuel: forBook("fanduel") }
  }

  return {
    teamMoneylines: {
      away: forTeam(game.awayTeam, gameOdds.awayMoneyline),
      home: forTeam(game.homeTeam, gameOdds.homeMoneyline)
    }
  }
}

function mergeGamesWithEdges(games = [], edges = [], odds = []) {
  const edgesByMatchKey = normalizeEdges(edges).reduce((map, edge) => {
    const existing = map.get(edge.matchKey)

    if (!existing || (edge.edge ?? 0) > (existing.edge ?? 0)) {
      map.set(edge.matchKey, edge)
    }

    return map
  }, new Map())
  const oddsByMatchKey = Array.isArray(odds)
    ? odds.reduce((map, record) => {
      if (record?.matchKey) {
        map.set(record.matchKey, record)
      }

      return map
    }, new Map())
    : new Map()

  return games.map((game) => {
    const matchedEdge = edgesByMatchKey.get(game.matchKey)
    const matchedOdds = oddsByMatchKey.get(game.matchKey)
    const fallbackOddsFields = buildFallbackOddsFields(game, matchedOdds)
    const teamMoneylines = getTeamMoneylines(game, matchedOdds)

    return matchedEdge
      ? {
          ...game,
          ...teamMoneylines,
          edge: matchedEdge.edge,
          recommendedBet: matchedEdge.team,
          recommendedOdds: matchedEdge.odds,
          sportsbook: matchedEdge.sportsbook,
          sportsbookName: matchedEdge.sportsbookName || matchedEdge.sportsbook,
          bestOdds: matchedEdge.bestOdds ?? matchedEdge.odds ?? null,
          bestSportsbook: matchedEdge.bestSportsbook || matchedEdge.sportsbook || null,
          bestSportsbookName: matchedEdge.bestSportsbookName || matchedEdge.sportsbookName || matchedEdge.sportsbook || null,
          draftKingsOdds: typeof matchedEdge.draftKingsOdds === "number" ? matchedEdge.draftKingsOdds : null,
          fanDuelOdds: typeof matchedEdge.fanDuelOdds === "number" ? matchedEdge.fanDuelOdds : null,
          impliedProbability: matchedEdge.impliedProbability,
          recommendation: matchedEdge.recommendation || "Bet",
          ...(game.lifecycle === "completed" ? { marketStatus: "historical" } : {})
        }
      : {
          ...game,
          ...teamMoneylines,
          edge: null,
          recommendedBet: null,
          recommendedOdds: null,
          sportsbook: null,
          sportsbookName: null,
          bestOdds: fallbackOddsFields.bestOdds,
          bestSportsbook: fallbackOddsFields.bestSportsbook,
          bestSportsbookName: fallbackOddsFields.bestSportsbookName,
          draftKingsOdds: fallbackOddsFields.draftKingsOdds,
          fanDuelOdds: fallbackOddsFields.fanDuelOdds,
          impliedProbability: null,
          recommendation: "Pass"
        }
  })
}

function sortGamesByEdge(games = []) {
  return [...games].sort((leftGame, rightGame) => {
    const lifecycleOrder = { live: 0, upcoming: 1, completed: 2 }
    const lifecycleDifference =
      (lifecycleOrder[leftGame?.lifecycle] ?? 1) -
      (lifecycleOrder[rightGame?.lifecycle] ?? 1)

    if (lifecycleDifference !== 0) {
      return lifecycleDifference
    }

    const leftEdge = typeof leftGame?.edge === "number" ? leftGame.edge : Number.NEGATIVE_INFINITY
    const rightEdge = typeof rightGame?.edge === "number" ? rightGame.edge : Number.NEGATIVE_INFINITY

    return rightEdge - leftEdge
  })
}

export function classifyDashboardFreshness({ predictionMetadata, edgeMetadata, oddsMetadata, expectedDateKey = getEasternDateKey() } = {}) {
  const metadata = [predictionMetadata, oddsMetadata, edgeMetadata]
  if (metadata.every(item => !item)) return { status: "healthy", message: "Showing cached predictions (legacy metadata)." }
  if (metadata.some(item => !item)) return { status: "unavailable", message: "Current slate metadata is unavailable; recommendations are hidden." }
  if (metadata.some(item => item.status && item.status !== "healthy")) return { status: "degraded", message: "A pipeline refresh is degraded; recommendations are hidden." }
  if (metadata.some(item => item.dateKey !== expectedDateKey)) return { status: "stale", message: "Cached recommendations are stale; current recommendations are hidden." }
  if (edgeMetadata.predictionGeneratedAt !== predictionMetadata.generatedAt || edgeMetadata.oddsGeneratedAt !== (oddsMetadata.generatedAt || oddsMetadata.fetchedAt)) {
    return { status: "stale", message: "Pipeline inputs do not share the same lineage; recommendations are hidden." }
  }
  return { status: "healthy", message: "Showing current verified predictions." }
}

export function buildHomePageViewModel({ predictions, edges = [], odds = [], predictionMetadata, edgeMetadata, oddsMetadata, expectedDateKey } = {}) {
  const cachedPredictions = Array.isArray(predictions)
    ? predictions.filter(Boolean)
    : []
  const freshness = classifyDashboardFreshness({ predictionMetadata, edgeMetadata, oddsMetadata, expectedDateKey })
  const canShowMarkets = freshness.status === "healthy"
  const games = sortGamesByEdge(mergeGamesWithEdges(cachedPredictions, canShowMarkets ? edges : [], canShowMarkets ? odds : []))
  const recommendedBets = games.filter((game) => (
    game.lifecycle !== "completed" && typeof game.edge === "number"
  )).length

  return {
    games,
    ...(predictionMetadata || edgeMetadata || oddsMetadata ? { freshness } : {}),
    summary: {
      predictionsCreated: cachedPredictions.length,
      recommendedBets,
      message: cachedPredictions.length > 0
        ? (predictionMetadata || edgeMetadata || oddsMetadata ? freshness.message : "Showing cached predictions.")
        : "No cached predictions are available yet."
    }
  }
}

export async function buildHomePageProps(loadPageData) {
  try {
    const viewModel = buildHomePageViewModel(await loadPageData())

    return {
      props: {
        ...viewModel,
        error: ""
      }
    }
  } catch (error) {
    return {
      props: {
        games: [],
        summary: {
          predictionsCreated: 0,
          recommendedBets: 0,
          message: "Cached predictions are currently unavailable."
        },
        error: buildPublicPageError(
          "homePageProps",
          error,
          "Cached predictions are currently unavailable."
        )
      }
    }
  }
}

export function buildPublicApiUrl(req, path) {
  const configuredOrigin = process.env.DEPLOYMENT_ORIGIN
  if (!configuredOrigin) throw new Error("DEPLOYMENT_ORIGIN is not configured")
  const origin = new URL(configuredOrigin).origin
  const requestHost = req?.headers?.host
  if (requestHost && requestHost !== new URL(origin).host) {
    throw new Error("Unexpected request host")
  }
  return new URL(path, `${origin}/`).toString()
}

async function loadPublicJson(req, path, fetchImpl = fetch) {
  const url = buildPublicApiUrl(req, path)
  const cookie = req?.headers?.cookie
  const response = cookie
    ? await fetchImpl(url, { headers: { cookie }, redirect: "error" })
    : await fetchImpl(url)

  if (!response.ok) {
    throw new Error(`${path} returned ${response.status}`)
  }

  return response.json()
}

export async function loadCachedPredictionsFromApi(req, fetchImpl = fetch) {
  const payload = await loadPublicJson(req, "/api/predictions", fetchImpl)

  return payload.predictions
}

export async function loadCachedEdgesFromApi(req, fetchImpl = fetch) {
  const payload = await loadPublicJson(req, "/api/edges", fetchImpl)

  return payload.edges
}

export async function loadCachedOddsFromApi(req, fetchImpl = fetch) {
  const payload = await loadPublicJson(req, "/api/odds", fetchImpl)

  return payload.odds
}

export async function loadHomePageData(req, fetchImpl = fetch) {
  const [predictionPayload, edgePayload, oddsPayload] = await Promise.all([
    loadPublicJson(req, "/api/predictions", fetchImpl),
    loadPublicJson(req, "/api/edges", fetchImpl),
    loadPublicJson(req, "/api/odds", fetchImpl)
  ])

  return {
    predictions: predictionPayload.predictions,
    edges: edgePayload.edges,
    odds: oddsPayload.odds,
    ...(predictionPayload.metadata ? { predictionMetadata: predictionPayload.metadata } : {}),
    ...(edgePayload.metadata ? { edgeMetadata: edgePayload.metadata } : {}),
    ...(oddsPayload.metadata ? { oddsMetadata: oddsPayload.metadata } : {})
  }
}
