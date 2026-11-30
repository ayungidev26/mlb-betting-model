import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/router"
import SeasonRecap, { formatSeasonDate } from "../components/SeasonRecap"

import { getEasternDateKey } from "../lib/cronSchedule"
import { getSessionExpirationTimestamp, readSessionCookie } from "../lib/appAuth"

export async function getServerSideProps(context) {
  context.res.setHeader("Cache-Control", "private, no-store")
  const sessionToken = readSessionCookie(context.req?.headers?.cookie || "")
  const isSlatePreview = context.query?.preview === "slate"
  let dashboard

  if (isSlatePreview) {
    const { previewSlate } = await import("../lib/previewSlate")
    dashboard = previewSlate
  } else {
    const [{ redis }, { loadDashboardSlate }] = await Promise.all([
      import("../lib/upstash"),
      import("../lib/dashboardSlate")
    ])
    dashboard = await loadDashboardSlate(redis)
  }

  return {
    props: {
      dashboard,
      isSlatePreview,
      sessionExpiresAt: getSessionExpirationTimestamp(sessionToken)
    }
  }
}

function formatPercent(value) {
  return typeof value === "number"
    ? `${(value * 100).toFixed(1)}%`
    : "N/A"
}

function formatEdgeBadge(label, game) {
  const recommendation = game.recommendation === "Pass" ? "Pass" : game.recommendedBet
  const percentage = Number.isFinite(game.edge) ? formatPercent(game.edge) : null
  return [label, percentage, recommendation].filter(Boolean).join(" · ")
}

function formatMoneyline(value) {
  if (typeof value !== "number") {
    return "N/A"
  }

  return value > 0 ? `+${value}` : `${value}`
}

function formatMetricValue(value, digits = 2) {
  return typeof value === "number"
    ? value.toFixed(digits)
    : "N/A"
}

function formatOffenseRate(value) {
  return typeof value === "number"
    ? `${(value * 100).toFixed(1)}%`
    : "N/A"
}

function formatOffenseRatingValue(value) {
  return typeof value === "number"
    ? Math.round(value).toString()
    : "N/A"
}

function formatFactor(value) {
  return typeof value === "number"
    ? `${value.toFixed(2)}x`
    : "1.00x"
}

function formatClassification(value) {
  if (!value) {
    return "Neutral"
  }

  return value
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

function getParkClassificationTone(value) {
  if (value === "pitcher-friendly") {
    return "pitcher"
  }

  if (value === "hitter-friendly") {
    return "hitter"
  }

  return "neutral"
}

function formatGameTimeEastern(value) {
  if (!value) {
    return "Time TBD (ET)"
  }

  return `${new Date(value).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York"
  })} ET`
}

function formatTodayHeadingDate(dateKey) {
  return new Date(dateKey).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric"
  })
}

function probabilityToMoneyline(probability) {
  if (!Number.isFinite(probability) || probability <= 0 || probability >= 1) {
    return null
  }

  if (probability >= 0.5) {
    return Math.round((-probability / (1 - probability)) * 100)
  }

  return Math.round(((1 - probability) / probability) * 100)
}

function getEdgeTier(edge) {
  if (typeof edge !== "number" || edge < 0.02) {
    return {
      tone: "danger",
      label: "No edge",
      recommendation: "Pass"
    }
  }

  if (edge > 0.05) {
    return {
      tone: "success",
      label: "Strong edge",
      recommendation: "Best bet"
    }
  }

  return {
    tone: "warning",
    label: "Moderate edge",
    recommendation: "Worth a look"
  }
}

function formatPitcherRecord(stats) {
  if (!stats) {
    return "N/A"
  }

  const wins = typeof stats.wins === "number" ? stats.wins : null
  const losses = typeof stats.losses === "number" ? stats.losses : null

  if (wins === null || losses === null) {
    return "N/A"
  }

  return `${wins}-${losses}`
}

function formatPitcherInnings(stats) {
  return typeof stats?.innings === "number"
    ? stats.innings.toFixed(1)
    : "N/A"
}

function getBullpenLabel(rating) {
  if (typeof rating !== "number") {
    return "No bullpen read"
  }

  if (rating >= 100) {
    return "Elite bullpen"
  }

  if (rating >= 80) {
    return "Above-average bullpen"
  }

  if (rating >= 60) {
    return "Stable bullpen"
  }

  if (rating >= 40) {
    return "Mixed bullpen form"
  }

  return "Volatile bullpen"
}

function getBullpenSummary(details) {
  if (!details?.stats && typeof details?.rating !== "number") {
    return "Bullpen data pending"
  }

  const stats = details?.stats || {}
  const rating = typeof details?.rating === "number"
    ? Math.round(details.rating)
    : null

  return [
    rating !== null ? `${getBullpenLabel(details.rating)} (${rating})` : getBullpenLabel(details?.rating),
    `ERA ${formatMetricValue(stats.era)}`,
    `FIP ${formatMetricValue(stats.fip)}`
  ].join(" • ")
}

function getOddsComparison(game) {
  const bestSportsbookName = game?.bestSportsbookName || game?.sportsbookName || game?.bestSportsbook || game?.sportsbook || null

  return {
    bestOdds: typeof game?.bestOdds === "number"
      ? formatMoneyline(game.bestOdds)
      : "N/A",
    bestSportsbook: bestSportsbookName || "Sportsbook unavailable"
  }
}

function getGameIdentifier(game, index = 0) {
  return game?.matchKey || game?.gameId || `${game?.homeTeam}-${game?.awayTeam}-${index}`
}

function getBallparkAdjustmentSummary(details) {
  if (!details) {
    return "Neutral park adjustment"
  }

  return [
    `Expected runs ${formatMetricValue(details.expectedRuns)}`,
    `Rating adj ${typeof details.ratingAdjustment === "number" ? (details.ratingAdjustment > 0 ? "+" : "") + details.ratingAdjustment.toFixed(1) : "0.0"}`,
    `Handedness ${formatFactor(details.factors?.handednessFactor)}`
  ].join(" • ")
}

function MatchupSection({ title, children }) {
  return (
    <section className="matchupSection" aria-label={title}>
      <h3>{title}</h3>
      <div className="matchupSection__body">{children}</div>
    </section>
  )
}

function InfoList({ items }) {
  return (
    <div className="detailCard">
      <div className="detailList">
        {items.map((item) => (
          <div className="detailList__item" key={item.label}>
            <span className="detailList__label">{item.label}</span>
            <span className="detailList__value">{item.value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function StartingPitcherTable({ game, includeProjection = false }) {
  const away = game.pitcherModel?.away?.stats
  const home = game.pitcherModel?.home?.stats
  const rows = [
    ...(includeProjection
      ? [["Model win probability", formatPercent(game.awayWinProbability), formatPercent(game.homeWinProbability)]]
      : []),
    ["W–L", formatPitcherRecord(away), formatPitcherRecord(home)],
    ["IP", formatPitcherInnings(away), formatPitcherInnings(home)],
    ...["ERA", "WHIP", "FIP", "xERA"].map((label) => {
      const key = label.toLowerCase()
      return [label, formatMetricValue(away?.[key]), formatMetricValue(home?.[key])]
    })
  ]

  return (
    <>
      <table className="starterTable">
        <caption>Starting pitchers</caption>
        <thead>
          <tr>
            <th scope="col">Stat</th>
            <th scope="col">{game.awayPitcher || "Away TBD"}</th>
            <th scope="col">{game.homePitcher || "Home TBD"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, awayValue, homeValue]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{awayValue}</td>
              <td>{homeValue}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <style jsx>{`
        .starterTable {
          width: 100%;
          border-collapse: collapse;
          overflow-wrap: anywhere;
          font-size: 0.875rem;
        }

        caption {
          padding-bottom: 6px;
          text-align: left;
          color: #cbd5e1;
          font-weight: 700;
        }

        th, td {
          padding: 3px 6px;
          border-bottom: 1px solid rgba(148, 163, 184, 0.14);
          text-align: center;
        }

        th:first-child {
          text-align: left;
          color: #a9bbd3;
        }

        td {
          font-variant-numeric: tabular-nums;
        }
      `}</style>
    </>
  )
}

function MoneylineTable({ game }) {
  const books = [
    { key: "draftKings", name: "DraftKings", legacyOdds: game.draftKingsOdds },
    { key: "fanDuel", name: "FanDuel", legacyOdds: game.fanDuelOdds }
  ]

  return (
    <table className="moneylineTable">
      <caption>{game.lifecycle === "completed" ? "Last captured moneylines" : "Sportsbook moneylines"}</caption>
      <thead>
        <tr>
          <th scope="col">Team</th>
          {books.map(({ key, name }) => <th key={key} scope="col">{name}</th>)}
          <th scope="col">Model fair odds</th>
        </tr>
      </thead>
      <tbody>
        {["away", "home"].map((side) => {
          const team = game[`${side}Team`]
          const prices = books.map(({ key, legacyOdds }) => {
            const price = game.teamMoneylines?.[side]?.[key] ??
              (team === game.recommendedBet ? legacyOdds : null)
            return Number.isFinite(price) && Math.abs(price) >= 100 ? price : null
          })
          const bestPrice = Math.max(...prices.map((price) => price ?? -Infinity))
          const isPick = team === game.recommendedBet && game.recommendation !== "Pass"
          const fairOdds = probabilityToMoneyline(game[`${side}WinProbability`])

          return (
            <tr key={side}>
              <th scope="row">{team}</th>
              {books.map(({ key }, index) => {
                const price = prices[index]
                const isBest = isPick && price === bestPrice
                return (
                  <td key={key} className={isBest ? "moneylineTable__best" : undefined}>
                    {price === null ? <abbr title="Unavailable">N/A</abbr> : formatMoneyline(price)}
                    {isBest && <span className="moneylineTable__label">Best</span>}
                  </td>
                )
              })}
              <td>{formatMoneyline(fairOdds)}</td>
            </tr>
          )
        })}
      </tbody>
      <style jsx>{`
        .moneylineTable {
          width: 100%;
          border-collapse: collapse;
          font-size: 0.875rem;
          overflow-wrap: anywhere;
        }

        caption {
          padding-bottom: 6px;
          text-align: left;
          color: #cbd5e1;
          font-weight: 700;
        }

        th, td {
          padding: 8px 6px;
          border-bottom: 1px solid rgba(148, 163, 184, 0.2);
          text-align: center;
          vertical-align: middle;
        }

        th:first-child {
          text-align: left;
        }

        thead th {
          color: #cbd5e1;
        }

        td {
          font-variant-numeric: tabular-nums;
        }

        .moneylineTable__best {
          background: rgba(20, 83, 45, 0.44);
          color: #bbf7d0;
          font-weight: 700;
        }

        .moneylineTable__label {
          display: block;
          font-size: 0.75rem;
        }
      `}</style>
    </table>
  )
}

function ParkClassificationBadge({ classification }) {
  const tone = getParkClassificationTone(classification)

  return (
    <span className={`parkBadge parkBadge--${tone}`}>
      {formatClassification(classification)}
    </span>
  )
}

function BallparkPanel({ ballpark, venue }) {
  const classification = ballpark?.classification || "neutral"
  const parkName = ballpark?.venue || venue || "Unknown park"

  return (
    <div className="detailCard detailCard--compact ballparkPanel">
      <div className="ballparkPanel__header">
        <div>
          <div className="ballparkPanel__eyebrowRow">
            <span className="detailCard__eyebrow">Ballpark</span>
            <span
              className="ballparkPanel__info"
              role="img"
              aria-label="Ballpark factors info"
              title="Park factors compare how a stadium changes scoring and home run output versus league average. 1.00x is neutral."
            >
              ⓘ
            </span>
          </div>
          <h4 className="detailCard__title">{parkName}</h4>
        </div>
        <ParkClassificationBadge classification={classification} />
      </div>

      <div className="ballparkPanel__metrics" aria-label="Ballpark factor summary">
        <div className="ballparkMetric">
          <span className="ballparkMetric__label">Run factor</span>
          <strong className="ballparkMetric__value">{formatFactor(ballpark?.runFactor)}</strong>
        </div>
        <div className="ballparkMetric">
          <span className="ballparkMetric__label">Home run factor</span>
          <strong className="ballparkMetric__value">{formatFactor(ballpark?.homeRunFactor)}</strong>
        </div>
      </div>
    </div>
  )
}

function OffenseComparison({ awayTeam, homeTeam, awayOffense, homeOffense }) {
  const awayStats = awayOffense?.stats?.overall || null
  const homeStats = homeOffense?.stats?.overall || null
  const awayDerived = awayOffense?.derived || null
  const homeDerived = homeOffense?.derived || null
  const buildBarComparison = (awayRaw, homeRaw) => {
    const awayNumber = typeof awayRaw === "number" && Number.isFinite(awayRaw) ? awayRaw : null
    const homeNumber = typeof homeRaw === "number" && Number.isFinite(homeRaw) ? homeRaw : null

    if (awayNumber === null || homeNumber === null) {
      return null
    }

    const strongestValue = Math.max(awayNumber, homeNumber)
    if (strongestValue <= 0) {
      return {
        awayWidth: 0,
        homeWidth: 0,
        awayIsStronger: false,
        homeIsStronger: false
      }
    }

    return {
      awayWidth: (awayNumber / strongestValue) * 100,
      homeWidth: (homeNumber / strongestValue) * 100,
      awayIsStronger: awayNumber > homeNumber,
      homeIsStronger: homeNumber > awayNumber
    }
  }

  const comparisonRows = [
    {
      label: "Offense Rating",
      awayValue: formatOffenseRatingValue(awayOffense?.rating),
      homeValue: formatOffenseRatingValue(homeOffense?.rating)
    },
    {
      label: "wRC+",
      awayValue: formatMetricValue(awayStats?.weightedRunsCreatedPlus, 1),
      homeValue: formatMetricValue(homeStats?.weightedRunsCreatedPlus, 1),
      barComparison: buildBarComparison(awayStats?.weightedRunsCreatedPlus, homeStats?.weightedRunsCreatedPlus)
    },
    {
      label: "OPS",
      awayValue: formatMetricValue(awayStats?.ops, 3),
      homeValue: formatMetricValue(homeStats?.ops, 3),
      barComparison: buildBarComparison(awayStats?.ops, homeStats?.ops)
    },
    {
      label: "Power (ISO)",
      awayValue: formatMetricValue(awayStats?.isolatedPower, 3),
      homeValue: formatMetricValue(homeStats?.isolatedPower, 3),
      barComparison: buildBarComparison(awayStats?.isolatedPower, homeStats?.isolatedPower)
    },
    {
      label: "Plate Discipline (K% / BB%)",
      awayValue: `${formatOffenseRate(awayStats?.strikeoutRate)} / ${formatOffenseRate(awayStats?.walkRate)}`,
      homeValue: `${formatOffenseRate(homeStats?.strikeoutRate)} / ${formatOffenseRate(homeStats?.walkRate)}`
    }
  ]

  return (
    <div className="detailCard detailCard--comparison">
      <div className="comparisonTable" role="table" aria-label="Team offense comparison">
        <div className="comparisonTable__header" role="row">
          <span className="comparisonTable__spacer" aria-hidden="true" />
          <span className="comparisonTable__team" role="columnheader">{awayTeam}</span>
          <span className="comparisonTable__team" role="columnheader">{homeTeam}</span>
        </div>

        <div className="comparisonTable__body" role="rowgroup">
          {comparisonRows.map((row) => (
            <div className="comparisonTable__row" role="row" key={row.label}>
              <span className="comparisonTable__label" role="rowheader">{row.label}</span>
              <strong
                className={`comparisonTable__value${row.barComparison?.awayIsStronger ? " comparisonTable__value--stronger" : ""}`}
                role="cell"
              >
                <span className="comparisonTable__valueText">{row.awayValue}</span>
                {row.barComparison ? (
                  <span className="comparisonTable__barTrack" aria-hidden="true">
                    <span
                      className={`comparisonTable__barFill${row.barComparison.awayIsStronger ? " comparisonTable__barFill--stronger" : ""}`}
                      style={{ width: `${row.barComparison.awayWidth}%` }}
                    />
                  </span>
                ) : null}
              </strong>
              <strong
                className={`comparisonTable__value${row.barComparison?.homeIsStronger ? " comparisonTable__value--stronger" : ""}`}
                role="cell"
              >
                <span className="comparisonTable__valueText">{row.homeValue}</span>
                {row.barComparison ? (
                  <span className="comparisonTable__barTrack" aria-hidden="true">
                    <span
                      className={`comparisonTable__barFill${row.barComparison.homeIsStronger ? " comparisonTable__barFill--stronger" : ""}`}
                      style={{ width: `${row.barComparison.homeWidth}%` }}
                    />
                  </span>
                ) : null}
              </strong>
            </div>
          ))}
        </div>
      </div>

      <div className="comparisonHighlights" aria-label="Additional offense context">
        <div className="comparisonHighlights__item">
          <span className="detailCard__eyebrow">{awayTeam} split</span>
          <p className="detailCard__copy">
            vs {awayDerived?.opposingPitcherHand || "?"}: {formatMetricValue(
              awayDerived?.offenseVsHandedness,
              awayDerived?.offenseVsHandedness > 2 ? 1 : 3
            )} • Recent form {formatOffenseRatingValue(awayDerived?.recentOffenseForm)}
          </p>
        </div>
        <div className="comparisonHighlights__item">
          <span className="detailCard__eyebrow">{homeTeam} split</span>
          <p className="detailCard__copy">
            vs {homeDerived?.opposingPitcherHand || "?"}: {formatMetricValue(
              homeDerived?.offenseVsHandedness,
              homeDerived?.offenseVsHandedness > 2 ? 1 : 3
            )} • Recent form {formatOffenseRatingValue(homeDerived?.recentOffenseForm)}
          </p>
        </div>
      </div>
    </div>
  )
}

function GameDetailCard({ game }) {
  const edgeTier = getEdgeTier(game.edge)
  const oddsComparison = getOddsComparison(game)
  const isCompleted = game.lifecycle === "completed"

  return (
    <div className="matchupDetails">
      <div className="matchupDetails__overview">
        <section className="matchupDetails__section" aria-label="Odds and recommendation">
          {isCompleted && <p className="matchupDetails__meta">Historical pregame snapshot</p>}
          <p className="matchupDetails__recommendation">
            <span>{isCompleted ? "Pregame pick" : "Recommendation"}</span>
            {formatEdgeBadge(edgeTier.label, game)}
          </p>
          <MoneylineTable game={game} />
          {oddsComparison.bestOdds !== "N/A" && (
            <p className="matchupDetails__meta">
              {isCompleted ? "Last captured odds" : "Best odds"} · {oddsComparison.bestOdds} at {oddsComparison.bestSportsbook}
            </p>
          )}
        </section>

        <section className="matchupDetails__section" aria-label="Pitchers and win probability">
          <StartingPitcherTable game={game} includeProjection />
        </section>
      </div>

      <div className="matchupDetails__analysis">
        <MatchupSection title="Lineup comparison">
          <OffenseComparison
            awayTeam={game.awayTeam}
            homeTeam={game.homeTeam}
            awayOffense={game.offenseModel?.away}
            homeOffense={game.offenseModel?.home}
          />
        </MatchupSection>

        <div className="matchupDetails__context">
          <MatchupSection title="Bullpen comparison">
            <InfoList
              items={[
                { label: game.awayTeam, value: getBullpenSummary(game.bullpenModel?.away) },
                { label: game.homeTeam, value: getBullpenSummary(game.bullpenModel?.home) }
              ]}
            />
          </MatchupSection>

          <MatchupSection title="Ballpark factors">
            <BallparkPanel ballpark={game.ballpark} venue={game.venue} />
            <InfoList
              items={[
                { label: `${game.awayTeam} park impact`, value: getBallparkAdjustmentSummary(game.ballparkModel?.away) },
                { label: `${game.homeTeam} park impact`, value: getBallparkAdjustmentSummary(game.ballparkModel?.home) },
                { label: "Left-handed hitter factor", value: formatFactor(game.ballpark?.leftHandedHitterFactor) },
                { label: "Right-handed hitter factor", value: formatFactor(game.ballpark?.rightHandedHitterFactor) }
              ]}
            />
          </MatchupSection>
        </div>
      </div>
    </div>
  )
}

function EmptyState({ message, isRefreshing }) {
  return (
    <section className="emptyState" aria-live="polite">
      <div className="emptyState__icon" aria-hidden="true">⚾</div>
      <p className="eyebrow emptyState__eyebrow">No predictions yet</p>
      <h2 className="emptyState__title">We&apos;re waiting for the latest board to populate.</h2>
      <p className="emptyState__copy">
        {message || "Predictions will appear here as soon as the cache is refreshed with today&apos;s games."}
      </p>
      <div className="emptyState__actions">
        <span className="tag tag--muted">
          {isRefreshing ? "Checking for fresh predictions..." : "No action needed — we&apos;ll keep trying."}
        </span>
      </div>
    </section>
  )
}

function EmptySlate({ status, season, closeout, nextRegularSeasonDate }) {
  if (status === "offseason") {
    return (
      <section className="shellCard offseason" aria-labelledby="offseason-title">
        <header>
          <h2 id="offseason-title">MLB offseason</h2>
          <p>Daily picks return when the regular season starts.</p>
          {nextRegularSeasonDate && (
            <p>
              MLB lists <strong><time dateTime={nextRegularSeasonDate}>{formatSeasonDate(nextRegularSeasonDate)}</time></strong> as the regular-season start.
            </p>
          )}
          <a href={nextRegularSeasonDate ? `https://www.mlb.com/schedule/${nextRegularSeasonDate}` : "https://www.mlb.com/schedule"}>
            View the MLB schedule
          </a>
        </header>
        <SeasonRecap season={season} closeout={closeout} compact />
        <style jsx>{`
          .offseason { display: grid; gap: 26px; padding: clamp(18px, 4vw, 30px); }
          header { display: grid; justify-items: start; gap: 8px; }
          h2 { margin: 0; font-size: clamp(1.65rem, 4vw, 2.3rem); }
          p { margin: 0; color: #cbd5e1; line-height: 1.5; }
          a { color: #bfdbfe; text-underline-offset: 3px; }
        `}</style>
      </section>
    )
  }

  return (
    <section className="emptyState" aria-labelledby="empty-slate-title">
      <h2 className="emptyState__title" id="empty-slate-title">
        {{
          empty: "No MLB games scheduled today",
          ineligible: "No eligible MLB games today",
          unavailable: "Today’s MLB schedule is unavailable"
        }[status]}
      </h2>
    </section>
  )
}

export default function Home({ dashboard, isSlatePreview = false, sessionExpiresAt = null }) {
  const router = useRouter()
  const [viewModel, setViewModel] = useState(dashboard)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [selectedGameIdentifier, setSelectedGameIdentifier] = useState(null)
  const matchupDialogRef = useRef(null)
  const matchupTriggerRef = useRef(null)

  useEffect(() => {
    let request
    let dateKey = dashboard.dateKey
    setViewModel(dashboard)
    if (isSlatePreview) return

    async function refresh() {
      request?.abort()
      const controller = new AbortController()
      request = controller
      setIsRefreshing(true)

      try {
        const response = await fetch("/api/dashboard", { signal: controller.signal, cache: "no-store" })
        if (!response.ok) throw new Error("Dashboard refresh failed")
        const next = await response.json()
        if (next.dateKey !== getEasternDateKey()) throw new Error("Dashboard date changed")
        if (!controller.signal.aborted) {
          dateKey = next.dateKey
          setViewModel(next)
        }
      } catch {
        if (!controller.signal.aborted) {
          dateKey = getEasternDateKey()
          setViewModel({ games: [], slate: { status: "unavailable" }, dateKey })
        }
      } finally {
        if (!controller.signal.aborted) setIsRefreshing(false)
      }
    }

    function checkDate() {
      const currentDate = getEasternDateKey()
      if (currentDate === dateKey) return
      dateKey = currentDate
      setViewModel({ games: [], slate: { status: "unavailable" }, dateKey })
      refresh()
    }

    window.addEventListener("focus", refresh)
    const dateCheck = window.setInterval(checkDate, 30_000)
    checkDate()

    return () => {
      request?.abort()
      window.removeEventListener("focus", refresh)
      window.clearInterval(dateCheck)
    }
  }, [dashboard, isSlatePreview])

  const { slate, freshness, error } = viewModel
  const emptySlate = slate.status === "scheduled" ? null : slate
  const activeGames = Array.isArray(viewModel.games) ? viewModel.games : []
  const activeSummary = viewModel.summary
  const actionableGames = activeGames.filter((game) => game?.lifecycle !== "completed")
  const recommendationCount = actionableGames.filter((game) => typeof game?.edge === "number").length
  const passCount = actionableGames.filter((game) => game?.recommendation === "Pass").length
  const noEdgeCount = actionableGames.filter((game) => getEdgeTier(game?.edge).label === "No edge").length
  const gamesLoadedCount = activeGames.length
  const displayedGames = activeGames
  const topPlays = displayedGames
  const hasGames = activeGames.length > 0
  const hasDisplayedGames = displayedGames.length > 0
  const todayGamesDisplay = String(gamesLoadedCount)
  const recommendedBetsDisplay = String(recommendationCount)
  const passDisplay = String(passCount)
  const noEdgeDisplay = String(noEdgeCount)
  const headingDateDisplay = formatTodayHeadingDate(viewModel.dateKey)
  const showEmptyState = !error && !hasGames
  const selectedGameData = useMemo(() => {
    if (!selectedGameIdentifier) {
      return null
    }

    const selectedIndex = displayedGames.findIndex((game, index) => (
      getGameIdentifier(game, index) === selectedGameIdentifier
    ))

    if (selectedIndex < 0) {
      return null
    }

    return {
      game: displayedGames[selectedIndex],
      index: selectedIndex
    }
  }, [displayedGames, selectedGameIdentifier])

  const isGameModalOpen = Boolean(selectedGameData)

  const handleGoToStats = useCallback(() => {
    router.push("/stats")
  }, [router])

  const handleLogout = useCallback(async (reason = "manual") => {
    try {
      if (reason === "manual") setIsRefreshing(true)

      await fetch("/api/logout", {
        method: "POST"
      })
    } catch (logoutError) {
      // Swallow network errors so the redirect still clears the local session view.
    } finally {
      await router.push(reason === "expired" ? "/login?error=expired" : "/login")
    }
  }, [router])

  useEffect(() => {
    if (typeof sessionExpiresAt !== "number") {
      return undefined
    }

    const remainingMs = sessionExpiresAt - Date.now()

    if (remainingMs <= 0) {
      handleLogout("expired")
      return undefined
    }

    const timeoutId = window.setTimeout(() => {
      handleLogout("expired")
    }, remainingMs)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [handleLogout, sessionExpiresAt])

  useEffect(() => {
    if (!selectedGameIdentifier) {
      return undefined
    }

    const gameStillVisible = displayedGames.some((game, index) => (
      getGameIdentifier(game, index) === selectedGameIdentifier
    ))

    if (!gameStillVisible) {
      setSelectedGameIdentifier(null)
    }
  }, [displayedGames, selectedGameIdentifier])

  useEffect(() => {
    const dialog = matchupDialogRef.current
    if (!isGameModalOpen || !dialog) return

    const trigger = matchupTriggerRef.current
    const previousOverflow = document.body.style.overflow
    dialog.showModal()
    document.body.style.overflow = "hidden"

    return () => {
      dialog.close()
      document.body.style.overflow = previousOverflow
      if (trigger?.isConnected) trigger.focus()
    }
  }, [isGameModalOpen])

  return (
    <main className="dashboard">
      <section className="topNav shellCard">
        <div className="topNav__masthead">
          <h1 className="topNav__title">MLB Betting Edges</h1>
          <button
            type="button"
            className="actionButton actionButton--button"
            onClick={() => handleLogout("manual")}
          >
            Logout
          </button>
        </div>
      </section>

      <nav className="actionRow" aria-label="Dashboard sections">
        <button
          type="button"
          className="actionButton actionButton--button actionButton--active"
          aria-current="page"
        >
          Today&apos;s Games
        </button>
        <button
          type="button"
          className="actionButton actionButton--button"
          onClick={handleGoToStats}
        >
          Stats
        </button>
        {!isSlatePreview && (
          <a className="actionButton" href="/?preview=slate">
            Test slate
          </a>
        )}
      </nav>

      {isSlatePreview && (
        <p className="notice notice--info">
          Test slate · Sample matchups, stats, and odds. <a href="/">Return to dashboard</a>
        </p>
      )}

      {isRefreshing && (
        <div className="notice notice--info" role="status" aria-live="polite">
          <span className="loadingSpinner" aria-hidden="true" />
          <span>Refreshing the MLB dashboard…</span>
        </div>
      )}

      {error && (
        <p className="notice notice--error">
          Error loading cached predictions: {error}
        </p>
      )}
      {!error && freshness && freshness.status !== "healthy" && (
        <p className="notice notice--error" role="alert">
          Data status: {freshness.status}. {freshness.message}
        </p>
      )}

      {!emptySlate && !error && topPlays.length > 0 && (
        <section id="todays-games" className="shellCard boardSection" aria-label="Top Plays">
          <div className="sectionIntro">
            <div>
              <h2 className="sectionTitle">Today&apos;s Games · {headingDateDisplay}</h2>
              <p className="sectionIntro__copy">Select View matchup for the full breakdown.</p>
            </div>
            <div className="sectionStats">
              <span className="tag tag--muted">Today&apos;s Games {todayGamesDisplay}</span>
              <span className="tag tag--success">Recommended Bets {recommendedBetsDisplay}</span>
              <span className="tag tag--warning">Pass {passDisplay}</span>
              <span className="tag tag--danger">No Edge Bets {noEdgeDisplay}</span>
            </div>
          </div>

          <div className="summaryGrid">
            {topPlays.map((game, index) => {
              const gameIdentifier = getGameIdentifier(game, index)
              const edgeTier = getEdgeTier(game.edge)
              const isCompleted = game.lifecycle === "completed"

              return (
                <article
                  className={`summaryCard summaryCard--${edgeTier.tone}`}
                  key={`top-play-${gameIdentifier}`}
                >
                  <section className="summaryCard__section summaryCard__section--matchup" aria-label="Matchup">
                    <div className="summaryCard__headerBadges">
                      {game.lifecycle === "live" && <span className="tag tag--danger">Live</span>}
                      <span className={`tag tag--edge tag--${edgeTier.tone}`}>{formatEdgeBadge(edgeTier.label, game)}</span>
                    </div>
                    <h3 className="summaryCard__title">
                      <span>{game.awayTeam}</span>
                      <span className="vs">@</span>
                      <span>{game.homeTeam}</span>
                    </h3>
                    <p className="summaryCard__time">
                      {isCompleted ? `Final · ${formatGameTimeEastern(game.date)}` : formatGameTimeEastern(game.date)}
                    </p>
                    <button
                      type="button"
                      className="actionButton summaryCard__details"
                      aria-haspopup="dialog"
                      aria-label={`View matchup: ${game.awayTeam} at ${game.homeTeam}`}
                      onClick={(event) => {
                        matchupTriggerRef.current = event.currentTarget
                        setSelectedGameIdentifier(gameIdentifier)
                      }}
                    >
                      View matchup
                    </button>
                  </section>

                  <div className="summaryCard__section">
                    <StartingPitcherTable game={game} />
                  </div>

                  <div className="summaryCard__section">
                    <MoneylineTable game={game} />
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      {!error && showEmptyState && (
        emptySlate
          ? <EmptySlate {...emptySlate} />
          : <EmptyState message={activeSummary?.message} isRefreshing={isRefreshing} />
      )}

      {!error && hasDisplayedGames && isGameModalOpen && selectedGameData && (
        <dialog
          ref={matchupDialogRef}
          className="gameDetailsModal"
          aria-labelledby="matchup-title"
          onCancel={(event) => {
            event.preventDefault()
            setSelectedGameIdentifier(null)
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectedGameIdentifier(null)
          }}
        >
          <div className="gameDetailsModal__panel">
            <header className="gameDetailsModal__header">
              <div>
                <h2 id="matchup-title">{selectedGameData.game.awayTeam} @ {selectedGameData.game.homeTeam}</h2>
                <p>{formatGameTimeEastern(selectedGameData.game.date)}</p>
              </div>
              <button
                type="button"
                className="actionButton actionButton--button"
                onClick={() => setSelectedGameIdentifier(null)}
              >
                Close
              </button>
            </header>
            <GameDetailCard game={selectedGameData.game} />
          </div>
        </dialog>
      )}

      <style jsx>{`
        :global(body) {
          margin: 0;
          font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          background:
            radial-gradient(circle at top, rgba(59, 130, 246, 0.14), transparent 34%),
            linear-gradient(180deg, #0f172a 0%, #111827 100%);
          color: #e5eefb;
        }

        .dashboard {
          min-height: 100vh;
          max-width: 1320px;
          margin: 0 auto;
          padding: 40px 24px 64px;
          display: grid;
          gap: 24px;
        }

        .shellCard,
        .emptyState,
        .notice {
          background: rgba(15, 23, 42, 0.82);
          border: 1px solid rgba(148, 163, 184, 0.16);
          border-radius: 24px;
          box-shadow: 0 18px 40px rgba(2, 6, 23, 0.28);
          backdrop-filter: blur(14px);
        }

        .shellCard,
        .emptyState,
        .notice,
        .gameDetailsModal :global(.detailCard),
        .filterControl__select,
        .tag {
          box-sizing: border-box;
        }

        .topNav {
          display: grid;
          gap: 14px;
          padding: 20px 24px;
        }

        .topNav__masthead {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
        }

        .topNav__title {
          margin: 0;
          font-size: clamp(1.6rem, 3vw, 2.2rem);
        }

        .actionButton {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 132px;
          padding: 10px 16px;
          border-radius: 999px;
          border: 1px solid rgba(148, 163, 184, 0.28);
          background: rgba(15, 23, 42, 0.78);
          text-decoration: none;
          color: #e2e8f0;
          font-weight: 700;
          font-size: 0.9rem;
          line-height: 1.2;
          transition: background 0.2s ease, border-color 0.2s ease, transform 0.2s ease;
        }

        .actionButton:hover {
          transform: translateY(-1px);
          border-color: rgba(96, 165, 250, 0.45);
          background: rgba(30, 41, 59, 0.96);
        }

        .actionButton:focus-visible {
          outline: 2px solid rgba(147, 197, 253, 0.9);
          outline-offset: 3px;
        }

        .actionButton--button {
          font: inherit;
          cursor: pointer;
        }

        .actionButton--active {
          border-color: rgba(96, 165, 250, 0.9);
          background: rgba(30, 64, 175, 0.7);
        }

        .actionRow {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
          margin: 6px 0 8px;
        }

        .eyebrow,
        .gameDetailsModal :global(.detailCard__eyebrow),
        .filterControl__label {
          margin: 0;
          font-size: 0.74rem;
          font-weight: 700;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: #93c5fd;
        }

        h1,
        h2,
        h3,
        h4,
        p {
          margin-top: 0;
        }

        .hero__summaryLine,
        .hero__copy,
        .sectionIntro__copy,
        .gameDetailsModal :global(.detailCard__copy),
        .emptyState__copy,
        .summaryCard__meta {
          color: #94a3b8;
          line-height: 1.6;
        }

        .hero__summaryLine {
          margin: 8px 0 0;
          max-width: 720px;
          font-size: 0.95rem;
          line-height: 1.55;
          color: #9fb2cd;
        }

        .hero__stats,
        .summaryGrid,
        .filterGrid {
          display: grid;
          gap: 14px;
        }

        .hero__stats,
        .filterGrid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }

        .tag--success,
        .summaryCard--success {
          border-color: rgba(74, 222, 128, 0.32);
        }

        .tag--warning,
        .summaryCard--warning {
          border-color: rgba(250, 204, 21, 0.3);
        }

        .tag--danger,
        .summaryCard--danger {
          border-color: rgba(248, 113, 113, 0.28);
        }

        .notice {
          padding: 16px 18px;
          color: #dbeafe;
        }

        .notice--info {
          display: inline-flex;
          align-items: center;
          gap: 12px;
          background: rgba(30, 64, 175, 0.18);
          border-color: rgba(96, 165, 250, 0.26);
        }

        .notice--error {
          background: rgba(127, 29, 29, 0.32);
          border-color: rgba(248, 113, 113, 0.3);
        }

        .loadingSpinner {
          width: 18px;
          height: 18px;
          border-radius: 999px;
          border: 2px solid rgba(191, 219, 254, 0.24);
          border-top-color: #bfdbfe;
          animation: spin 0.85s linear infinite;
          flex-shrink: 0;
        }

        .boardSection {
          padding: 24px;
        }

        .sectionIntro {
          display: flex;
          justify-content: space-between;
          gap: 20px;
          align-items: center;
          margin-bottom: 18px;
        }

        .sectionIntro__eyebrow {
          margin-bottom: 10px;
        }

        .sectionTitle {
          margin: 0;
          font-size: clamp(1.5rem, 3vw, 2rem);
          line-height: 1.1;
        }

        .sectionStats {
          display: flex;
          flex-wrap: wrap;
          justify-content: flex-end;
          gap: 10px;
        }

        .filterControl {
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        .filterControl__select {
          width: 100%;
          appearance: none;
          padding: 14px 16px;
          border-radius: 16px;
          border: 1px solid rgba(148, 163, 184, 0.16);
          background: rgba(30, 41, 59, 0.72);
          color: #f8fafc;
          font-size: 0.95rem;
        }

        .filterControl__select:focus {
          outline: 2px solid rgba(96, 165, 250, 0.5);
          outline-offset: 2px;
        }

        .tag {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 34px;
          padding: 8px 12px;
          border-radius: 999px;
          border: 1px solid rgba(148, 163, 184, 0.2);
          background: rgba(30, 41, 59, 0.68);
          color: #e2e8f0;
          font-size: 0.8rem;
          font-weight: 700;
          white-space: nowrap;
        }

        .tag--edge {
          max-width: 100%;
          white-space: normal;
          overflow-wrap: anywhere;
        }

        .tag--muted {
          color: #cbd5e1;
        }

        .tag--success {
          background: rgba(20, 83, 45, 0.28);
          color: #86efac;
        }

        .tag--warning {
          background: rgba(120, 53, 15, 0.28);
          color: #fde68a;
        }

        .tag--danger {
          background: rgba(127, 29, 29, 0.26);
          color: #fca5a5;
        }

        .summaryCard {
          padding: 16px;
          border-radius: 16px;
          border: 1px solid rgba(148, 163, 184, 0.16);
          background: rgba(15, 23, 42, 0.7);
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr) minmax(0, 1.35fr);
          gap: 16px;
          overflow-wrap: anywhere;
        }

        .summaryCard__details {
          align-self: flex-start;
          margin-top: auto;
          cursor: pointer;
        }

        .summaryCard__meta {
          margin: 0;
          font-size: 0.9rem;
        }

        .summaryCard__title {
          margin-bottom: 0;
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
          align-items: center;
          line-height: 1.25;
          color: #f8fafc;
        }

        .summaryCard__title {
          font-size: 1.3rem;
          margin: 0;
        }

        .vs {
          color: #60a5fa;
          font-weight: 800;
        }

        .summaryCard__headerBadges {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }

        .summaryCard__time {
          margin: 0;
          font-size: 0.86rem;
          line-height: 1.45;
          color: #cbd5e1;
        }

        .summaryCard__section {
          display: flex;
          flex-direction: column;
          gap: 10px;
          min-width: 0;
          padding-left: 16px;
          border-left: 1px solid rgba(148, 163, 184, 0.14);
        }

        .summaryCard__section--matchup {
          padding-left: 0;
          border-left: 0;
        }

        .gamesGrid {
          display: grid;
          gap: 18px;
        }

        .gameDetailsModal {
          width: min(1120px, calc(100% - 24px));
          max-height: calc(100dvh - 24px);
          padding: 0;
          border: 1px solid rgba(148, 163, 184, 0.28);
          border-radius: 18px;
          background: #0f172a;
          color: #e5eefb;
          overflow: auto;
        }

        .gameDetailsModal::backdrop {
          background: rgba(2, 6, 23, 0.82);
          backdrop-filter: blur(6px);
        }

        .gameDetailsModal__header {
          position: sticky;
          top: 0;
          z-index: 1;
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 12px;
          padding: 16px;
          background: #0f172a;
          border-bottom: 1px solid rgba(148, 163, 184, 0.2);
        }

        .gameDetailsModal__header h2 {
          margin: 0;
          font-size: clamp(1rem, 3vw, 1.35rem);
        }

        .gameDetailsModal__header p {
          margin: 4px 0 0;
          color: #b0c1d8;
        }

        .gameDetailsModal__header .actionButton {
          min-width: 0;
        }

        .gameDetailsModal :global(.matchupDetails) {
          display: grid;
          gap: 10px;
          padding: 16px;
        }

        .gameDetailsModal :global(.matchupDetails__overview),
        .gameDetailsModal :global(.matchupDetails__analysis) {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          align-items: start;
          gap: 10px;
        }

        .gameDetailsModal :global(.matchupDetails__context) {
          min-width: 0;
          display: grid;
          gap: 10px;
        }

        .gameDetailsModal :global(.matchupDetails__section),
        .gameDetailsModal :global(.matchupSection) {
          min-width: 0;
          border: 1px solid rgba(148, 163, 184, 0.2);
          border-radius: 12px;
          background: rgba(30, 41, 59, 0.48);
        }

        .gameDetailsModal :global(.matchupDetails__section),
        .gameDetailsModal :global(.matchupSection__body) {
          padding: 12px;
        }

        .gameDetailsModal :global(.matchupDetails__recommendation),
        .gameDetailsModal :global(.matchupDetails__meta) {
          margin: 0 0 10px;
        }

        .gameDetailsModal :global(.matchupDetails__recommendation) {
          font-weight: 700;
        }

        .gameDetailsModal :global(.matchupDetails__recommendation span) {
          display: block;
          margin-bottom: 4px;
          color: #b0c1d8;
          font-size: 0.875rem;
        }

        .gameDetailsModal :global(.matchupDetails__meta) {
          font-size: 0.875rem;
          color: #b0c1d8;
        }

        .gameDetailsModal :global(table + .matchupDetails__meta) {
          margin: 10px 0 0;
        }

        .gameDetailsModal :global(.matchupSection > h3) {
          margin: 0;
          padding: 12px 12px 0;
          font-size: 1rem;
        }

        .gameDetailsModal :global(.matchupSection__body) {
          display: grid;
          gap: 10px;
        }

        .gameDetailsModal :global(.detailCard) {
          min-width: 0;
          overflow-wrap: anywhere;
        }

        .gameDetailsModal :global(.detailCard--compact) {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .gameDetailsModal :global(.detailCard__title) {
          margin-bottom: 0;
          color: #f8fafc;
        }

        .gameDetailsModal :global(.detailCard__title) {
          font-size: 1.05rem;
        }

        .gameDetailsModal :global(.detailCard--comparison) {
          display: flex;
          flex-direction: column;
          gap: 14px;
        }

        .gameDetailsModal :global(.ballparkPanel) {
          gap: 16px;
        }

        .gameDetailsModal :global(.ballparkPanel__header),
        .gameDetailsModal :global(.ballparkPanel__eyebrowRow),
        .gameDetailsModal :global(.ballparkPanel__metrics) {
          display: flex;
        }

        .gameDetailsModal :global(.ballparkPanel__header) {
          justify-content: space-between;
          gap: 10px;
          align-items: flex-start;
        }

        .gameDetailsModal :global(.ballparkPanel__eyebrowRow) {
          align-items: center;
          gap: 8px;
          margin-bottom: 8px;
        }

        .gameDetailsModal :global(.ballparkPanel__info) {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 20px;
          height: 20px;
          border-radius: 999px;
          border: 1px solid rgba(148, 163, 184, 0.22);
          color: #cbd5e1;
          font-size: 0.78rem;
          cursor: help;
        }

        .gameDetailsModal :global(.ballparkPanel__metrics) {
          gap: 10px;
          flex-wrap: wrap;
        }

        .gameDetailsModal :global(.ballparkMetric) {
          flex: 1 1 140px;
          min-width: 0;
          padding: 12px 14px;
          border-radius: 14px;
          background: rgba(15, 23, 42, 0.72);
          border: 1px solid rgba(148, 163, 184, 0.12);
          display: grid;
          gap: 6px;
        }

        .gameDetailsModal :global(.ballparkMetric__label) {
          font-size: 0.76rem;
          font-weight: 700;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: #94a3b8;
        }

        .gameDetailsModal :global(.ballparkMetric__value) {
          color: #f8fafc;
          font-size: 1rem;
        }

        .gameDetailsModal :global(.parkBadge) {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 34px;
          padding: 8px 12px;
          border-radius: 999px;
          font-size: 0.8rem;
          font-weight: 800;
          white-space: nowrap;
          border: 1px solid transparent;
        }

        .gameDetailsModal :global(.parkBadge--pitcher) {
          background: rgba(20, 83, 45, 0.28);
          border-color: rgba(74, 222, 128, 0.32);
          color: #86efac;
        }

        .gameDetailsModal :global(.parkBadge--neutral) {
          background: rgba(51, 65, 85, 0.56);
          border-color: rgba(148, 163, 184, 0.22);
          color: #e2e8f0;
        }

        .gameDetailsModal :global(.parkBadge--hitter) {
          background: rgba(154, 52, 18, 0.32);
          border-color: rgba(251, 146, 60, 0.34);
          color: #fdba74;
        }

        .gameDetailsModal :global(.comparisonTable),
        .gameDetailsModal :global(.comparisonTable__body) {
          display: grid;
          gap: 10px;
        }

        .gameDetailsModal :global(.comparisonTable__header),
        .gameDetailsModal :global(.comparisonTable__row) {
          display: grid;
          grid-template-columns: minmax(120px, 1.2fr) repeat(2, minmax(0, 1fr));
          gap: 10px;
          align-items: center;
        }

        .gameDetailsModal :global(.comparisonTable__header) {
          padding-bottom: 10px;
          border-bottom: 1px solid rgba(148, 163, 184, 0.14);
        }

        .gameDetailsModal :global(.comparisonTable__row) {
          padding: 4px 0;
          border-bottom: 1px solid rgba(148, 163, 184, 0.08);
        }

        .gameDetailsModal :global(.comparisonTable__row:last-child) {
          border-bottom: 0;
          padding-bottom: 0;
        }

        .gameDetailsModal :global(.comparisonTable__spacer),
        .gameDetailsModal :global(.comparisonTable__label) {
          color: #cbd5e1;
          font-size: 0.8rem;
          line-height: 1.4;
        }

        .gameDetailsModal :global(.comparisonTable__team) {
          font-size: 0.82rem;
          font-weight: 800;
          color: #f8fafc;
          text-align: center;
        }

        .gameDetailsModal :global(.comparisonTable__value) {
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: stretch;
          padding: 4px 6px;
          border-radius: 8px;
          background: rgba(15, 23, 42, 0.72);
          border: 1px solid rgba(148, 163, 184, 0.12);
          color: #f8fafc;
          font-size: 0.9rem;
          text-align: center;
          gap: 6px;
        }

        .gameDetailsModal :global(.comparisonTable__valueText) {
          display: block;
        }

        .gameDetailsModal :global(.comparisonTable__value--stronger) {
          border-color: rgba(59, 130, 246, 0.55);
          box-shadow: inset 0 0 0 1px rgba(59, 130, 246, 0.18);
        }

        .gameDetailsModal :global(.comparisonTable__barTrack) {
          display: block;
          width: 100%;
          height: 4px;
          border-radius: 999px;
          background: rgba(148, 163, 184, 0.22);
          overflow: hidden;
        }

        .gameDetailsModal :global(.comparisonTable__barFill) {
          display: block;
          height: 100%;
          border-radius: inherit;
          background: rgba(148, 163, 184, 0.58);
        }

        .gameDetailsModal :global(.comparisonTable__barFill--stronger) {
          background: linear-gradient(90deg, #38bdf8, #3b82f6);
        }

        .gameDetailsModal :global(.comparisonHighlights) {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px;
          padding-top: 2px;
        }

        .gameDetailsModal :global(.comparisonHighlights__item) {
          padding-top: 6px;
          border-top: 1px solid rgba(148, 163, 184, 0.1);
        }

        .gameDetailsModal :global(.detailList) {
          display: grid;
          gap: 10px;
        }

        .gameDetailsModal :global(.detailList__item) {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr);
          align-items: baseline;
          gap: 8px;
        }

        .gameDetailsModal :global(.detailList__label) {
          font-size: 0.8rem;
          font-weight: 700;
          color: #e2e8f0;
        }

        .gameDetailsModal :global(.detailList__value) {
          color: #94a3b8;
          line-height: 1.55;
          font-size: 0.92rem;
        }

        .emptyState {
          padding: 32px 28px;
          text-align: center;
          background:
            linear-gradient(180deg, rgba(59, 130, 246, 0.12), rgba(15, 23, 42, 0.9) 40%),
            rgba(15, 23, 42, 0.88);
        }

        .emptyState__icon {
          width: 64px;
          height: 64px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border-radius: 999px;
          margin-bottom: 16px;
          background: rgba(191, 219, 254, 0.12);
          border: 1px solid rgba(191, 219, 254, 0.18);
          font-size: 1.75rem;
        }

        .emptyState__eyebrow {
          margin-bottom: 8px;
        }

        .emptyState__title {
          margin-bottom: 10px;
          font-size: clamp(1.5rem, 3vw, 2rem);
        }

        .emptyState__copy {
          max-width: 640px;
          margin: 0 auto;
          color: #cbd5e1;
        }

        .emptyState__actions {
          margin-top: 18px;
          display: flex;
          justify-content: center;
        }

        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }

        @keyframes shimmer {
          100% {
            transform: translateX(100%);
          }
        }

        @media (max-width: 1080px) {

          .hero {
            grid-template-columns: 1fr;
            gap: 16px;
            align-items: start;
          }

          .hero__kpis {
            justify-self: stretch;
            max-width: none;
          }

          .hero__account {
            justify-content: flex-start;
          }
        }

        @media (max-width: 900px) {
          .gameDetailsModal :global(.matchupDetails__analysis) {
            grid-template-columns: minmax(0, 1fr);
          }

          .sectionIntro,
          .gameDetailsModal :global(.ballparkPanel__header) {
            flex-direction: column;
          }

          .hero__stats,
          .hero__kpis,
          .filterGrid,
          .gameDetailsModal :global(.comparisonHighlights) {
            grid-template-columns: 1fr;
          }

          .topNav {
            padding: 10px 12px;
          }

          .summaryCard {
            grid-template-columns: 1fr;
            gap: 14px;
          }

          .summaryCard__section:not(.summaryCard__section--matchup) {
            padding: 12px 0 0;
            border-left: 0;
            border-top: 1px solid rgba(148, 163, 184, 0.14);
          }
        }

        @media (max-width: 640px) {
          .dashboard {
            padding: 24px 16px 48px;
          }

          .hero,
          .boardSection,
          .emptyState {
            padding: 20px;
          }

          .gameDetailsModal :global(.matchupDetails__overview) {
            grid-template-columns: minmax(0, 1fr);
          }

          .gameDetailsModal :global(.comparisonTable__header),
          .gameDetailsModal :global(.comparisonTable__row) {
            grid-template-columns: minmax(92px, 1fr) repeat(2, minmax(0, 1fr));
            gap: 8px;
          }

          .gameDetailsModal :global(.comparisonTable__label),
          .gameDetailsModal :global(.comparisonTable__team),
          .gameDetailsModal :global(.comparisonTable__value) {
            font-size: 0.76rem;
          }
        }
      `}</style>
    </main>
  )
}
