import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/router"
import SeasonRecap, { formatSeasonDate } from "../components/SeasonRecap"

import {
  getGameBetType
} from "../lib/gameFilters"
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

function formatEdge(value) {
  return typeof value === "number"
    ? `${(value * 100).toFixed(1)}%`
    : "No edge"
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

function formatGameTime(value) {
  if (!value) {
    return "Time TBD"
  }

  return new Date(value).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  })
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

function formatBetTypeLabel(value) {
  if (!value || value === "all") {
    return "All bet types"
  }

  return value
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

function probabilityToMoneyline(probability) {
  if (typeof probability !== "number" || probability <= 0 || probability >= 1) {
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

function getPitcherStatLine(stats) {
  if (!stats) {
    return "ERA N/A • FIP N/A • xERA N/A"
  }

  return [
    `ERA ${formatMetricValue(stats.era)}`,
    `FIP ${formatMetricValue(stats.fip)}`,
    `xERA ${formatMetricValue(stats.xera)}`
  ].join(" • ")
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

function getRecommendedSideProbability(game) {
  if (!game?.recommendedBet) {
    return null
  }

  if (game.recommendedBet === game.homeTeam) {
    return game.homeWinProbability
  }

  if (game.recommendedBet === game.awayTeam) {
    return game.awayWinProbability
  }

  return null
}

function getOddsComparison(game) {
  const modelProbability = getRecommendedSideProbability(game)
  const modelOdds = probabilityToMoneyline(modelProbability)
  const bestSportsbookName = game?.bestSportsbookName || game?.sportsbookName || game?.bestSportsbook || game?.sportsbook || null

  return {
    bestOdds: typeof game?.bestOdds === "number"
      ? formatMoneyline(game.bestOdds)
      : "N/A",
    bestSportsbook: bestSportsbookName || "Sportsbook unavailable",
    modelOdds: modelOdds !== null
      ? formatMoneyline(modelOdds)
      : "N/A"
  }
}

function formatBestOddsSummary(game) {
  const sportsbook = game?.bestSportsbookName || game?.sportsbookName || game?.bestSportsbook || game?.sportsbook || "Sportsbook unavailable"
  const odds = typeof game?.bestOdds === "number"
    ? formatMoneyline(game.bestOdds)
    : "N/A"

  return `${sportsbook} (${odds})`
}

function getGameIdentifier(game, index = 0) {
  return game?.matchKey || game?.gameId || `${game?.homeTeam}-${game?.awayTeam}-${index}`
}

function getBallparkSummary(ballpark) {
  if (!ballpark) {
    return "Neutral park baseline"
  }

  return [
    ballpark.venue || "Unknown park",
    formatClassification(ballpark.classification),
    `Run ${formatFactor(ballpark.runFactor)}`,
    `HR ${formatFactor(ballpark.homeRunFactor)}`
  ].join(" • ")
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

function DashboardStat({ label, value, emphasis = false, tone = "default" }) {
  return (
    <div className={`statCard statCard--${tone} ${emphasis ? "statCard--emphasis" : ""}`}>
      <span className="statCard__label">{label}</span>
      <strong className="statCard__value">{value}</strong>
    </div>
  )
}

function SectionBlock({ kicker, title, subtitle, children }) {
  return (
    <section className="contentBlock">
      <div className="contentBlock__header">
        <div>
          <p className="contentBlock__kicker">{kicker}</p>
          <h3 className="contentBlock__title">{title}</h3>
        </div>
        {subtitle ? <p className="contentBlock__subtitle">{subtitle}</p> : null}
      </div>
      {children}
    </section>
  )
}

function PitcherPanel({ side, team, pitcher, probability, details }) {
  return (
    <div className="detailCard detailCard--compact">
      <div className="detailCard__row detailCard__row--start">
        <div>
          <p className="detailCard__eyebrow">{side}</p>
          <h4 className="detailCard__title">{team}</h4>
        </div>
        <div className="detailCard__value">{formatPercent(probability)}</div>
      </div>

      <p className="detailCard__headline">{pitcher || "TBD"}</p>
      <p className="detailCard__copy">{getPitcherStatLine(details?.stats)}</p>
    </div>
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

function SummaryInfoList({ items }) {
  return (
    <dl className="summaryInfoList">
      {items.map((item) => (
        <div className="summaryInfoList__item" key={item.label}>
          <dt className="summaryInfoList__label">{item.label}</dt>
          <dd className="summaryInfoList__value">{item.value}</dd>
        </div>
      ))}
    </dl>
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

          return (
            <tr key={side}>
              <th scope="row">{team}</th>
              {books.map(({ key }, index) => {
                const price = prices[index]
                const isBest = price === bestPrice
                return (
                  <td key={key} className={isBest ? "moneylineTable__best" : undefined}>
                    {price === null ? <abbr title="Unavailable">N/A</abbr> : formatMoneyline(price)}
                    {isBest && <span className="moneylineTable__label">Best</span>}
                  </td>
                )
              })}
            </tr>
          )
        })}
      </tbody>
      <style jsx>{`
        .moneylineTable {
          width: 100%;
          border-collapse: collapse;
          font-size: 0.875rem;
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

function GameDetailCard({ game, edgeTier, recommendedSide, betType, index = 0 }) {
  const awayPitcherDetails = game.pitcherModel?.away || null
  const homePitcherDetails = game.pitcherModel?.home || null
  const awayBullpenDetails = game.bullpenModel?.away || null
  const homeBullpenDetails = game.bullpenModel?.home || null
  const ballparkModel = game.ballparkModel || null
  const awayOffenseDetails = game.offenseModel?.away || null
  const homeOffenseDetails = game.offenseModel?.home || null
  const oddsComparison = getOddsComparison(game)
  const isCompleted = game.lifecycle === "completed"

  return (
    <article
      className={`gameCard gameCard--${edgeTier.tone}`}
      key={getGameIdentifier(game, index)}
    >
      <div className="gameCard__header">
        <div>
          <p className="gameCard__meta">{isCompleted ? `Final · ${formatGameTime(game.date)}` : formatGameTime(game.date)}</p>
          <h2 className="gameCard__title">
            <span>{game.awayTeam}</span>
            <span className="vs">@</span>
            <span>{game.homeTeam}</span>
          </h2>
          <p className="gameCard__submeta">{getBallparkSummary(game.ballpark)}</p>
        </div>
        <div className="tagRow tagRow--tight">
          <span className="tag tag--muted">{formatBetTypeLabel(betType)}</span>
          {isCompleted && <span className="tag tag--muted">Final</span>}
          <span className={`tag tag--${edgeTier.tone}`}>{edgeTier.label}</span>
        </div>
      </div>

      <div className="gameCard__body">
        <SectionBlock
          kicker="Matchup"
          title="Projected winner odds"
          subtitle="Starter snapshot"
        >
          <div className="stack">
            <PitcherPanel
              side="Away"
              team={game.awayTeam}
              pitcher={game.awayPitcher}
              probability={game.awayWinProbability}
              details={awayPitcherDetails}
            />

            <PitcherPanel
              side="Home"
              team={game.homeTeam}
              pitcher={game.homePitcher}
              probability={game.homeWinProbability}
              details={homePitcherDetails}
            />
          </div>
        </SectionBlock>

        <SectionBlock
          kicker="Offense"
          title="Lineup comparison"
          subtitle="Quick team strength snapshot"
        >
          <OffenseComparison
            awayTeam={game.awayTeam}
            homeTeam={game.homeTeam}
            awayOffense={awayOffenseDetails}
            homeOffense={homeOffenseDetails}
          />
        </SectionBlock>

        <SectionBlock
          kicker="Context"
          title="Pitching and bullpen"
          subtitle="Model inputs"
        >
          <div className="stack">
            <InfoList
              items={[
                { label: `${game.awayTeam} starter`, value: getPitcherStatLine(awayPitcherDetails?.stats) },
                { label: `${game.homeTeam} starter`, value: getPitcherStatLine(homePitcherDetails?.stats) }
              ]}
            />
            <InfoList
              items={[
                { label: `${game.awayTeam} bullpen`, value: getBullpenSummary(awayBullpenDetails) },
                { label: `${game.homeTeam} bullpen`, value: getBullpenSummary(homeBullpenDetails) }
              ]}
            />
          </div>
        </SectionBlock>

        <SectionBlock
          kicker="Environment"
          title="Ballpark factors"
          subtitle="Venue-adjusted offense context"
        >
          <div className="stack">
            <BallparkPanel ballpark={game.ballpark} venue={game.venue} />
            <InfoList
              items={[
                { label: `${game.awayTeam} park impact`, value: getBallparkAdjustmentSummary(ballparkModel?.away) },
                { label: `${game.homeTeam} park impact`, value: getBallparkAdjustmentSummary(ballparkModel?.home) },
                { label: "LHH factor", value: formatFactor(game.ballpark?.leftHandedHitterFactor) },
                { label: "RHH factor", value: formatFactor(game.ballpark?.rightHandedHitterFactor) }
              ]}
            />
          </div>
        </SectionBlock>

        <SectionBlock
          kicker="Edge"
          title="Bet summary"
          subtitle={isCompleted ? "Historical pregame snapshot" : "Recommendation"}
        >
          <div className="stack">
            <div className="detailCard detailCard--highlight">
              <p className="detailCard__eyebrow">{isCompleted ? "Pregame pick" : "Recommended side"}</p>
              <h4 className="detailCard__hero">{recommendedSide}</h4>
              <p className="detailCard__copy">
                {oddsComparison.bestSportsbook
                  ? `${isCompleted ? "Last captured book" : "Best book"}: ${oddsComparison.bestSportsbook}`
                  : "Sportsbook line pending"}
              </p>
            </div>

            <MoneylineTable game={game} />

            <div className="metricGrid">
              <DashboardStat label="Model edge" value={formatEdge(game.edge)} emphasis tone={edgeTier.tone} />
              <DashboardStat label={isCompleted ? "Last captured odds" : "Best odds"} value={oddsComparison.bestOdds} tone={edgeTier.tone} />
              <DashboardStat label="Fair odds" value={oddsComparison.modelOdds} tone="muted" />
              <DashboardStat label={isCompleted ? "Pregame pick" : "Recommendation"} value={game.recommendation || recommendedSide} tone={edgeTier.tone} />
            </div>
          </div>
        </SectionBlock>
      </div>
    </article>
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
    if (!isGameModalOpen) {
      return undefined
    }

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setSelectedGameIdentifier(null)
      }
    }

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    window.addEventListener("keydown", handleEscape)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener("keydown", handleEscape)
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
              <p className="sectionIntro__copy">Select a game card to open the full matchup breakdown.</p>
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
              const recommendedSide = game.recommendedBet || edgeTier.recommendation
              const betType = getGameBetType(game)
              const awayPitcherStats = game.pitcherModel?.away?.stats || null
              const homePitcherStats = game.pitcherModel?.home?.stats || null
              const awayPitcherLabel = game.awayPitcher
                ? `SP ${game.awayPitcher} - ${game.awayTeam}`
                : `${game.awayTeam} · Starter TBD`
              const homePitcherLabel = game.homePitcher
                ? `SP ${game.homePitcher} - ${game.homeTeam}`
                : `${game.homeTeam} · Starter TBD`
              const oddsComparison = getOddsComparison(game)
              const isCompleted = game.lifecycle === "completed"

              return (
                <article
                  className={`summaryCard summaryCard--${edgeTier.tone}`}
                  key={`top-play-${gameIdentifier}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedGameIdentifier(gameIdentifier)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      setSelectedGameIdentifier(gameIdentifier)
                    }
                  }}
                  aria-label={`Open game details for ${game.awayTeam} at ${game.homeTeam}`}
                >
                  <section className="summaryCard__section summaryCard__section--matchup" aria-label="Matchup">
                    <div className="summaryCard__headerBadges">
                      {game.lifecycle === "live" && <span className="tag tag--danger">Live</span>}
                      <span className={`tag tag--${edgeTier.tone}`}>{edgeTier.label}</span>
                    </div>
                    <h3 className="summaryCard__title">
                      <span>{game.awayTeam}</span>
                      <span className="vs">@</span>
                      <span>{game.homeTeam}</span>
                    </h3>
                    <p className="summaryCard__time">
                      {isCompleted ? `Final · ${formatGameTimeEastern(game.date)}` : formatGameTimeEastern(game.date)}
                    </p>
                  </section>

                  <section className="summaryCard__section" aria-label="Starting pitchers">
                    <p className="summaryCard__sectionTitle">Starting pitchers</p>
                    <div className="summaryStatStack">
                      <div className="summaryStatLine">
                        <span className="summaryStatLine__team">{awayPitcherLabel}</span>
                        <span className="summaryStatLine__stats">
                          W-L {formatPitcherRecord(awayPitcherStats)} • IP {formatPitcherInnings(awayPitcherStats)} • ERA {formatMetricValue(awayPitcherStats?.era)} • WHIP {formatMetricValue(awayPitcherStats?.whip)} • FIP {formatMetricValue(awayPitcherStats?.fip)} • xERA {formatMetricValue(awayPitcherStats?.xera)}
                        </span>
                      </div>
                      <div className="summaryStatLine">
                        <span className="summaryStatLine__team">{homePitcherLabel}</span>
                        <span className="summaryStatLine__stats">
                          W-L {formatPitcherRecord(homePitcherStats)} • IP {formatPitcherInnings(homePitcherStats)} • ERA {formatMetricValue(homePitcherStats?.era)} • WHIP {formatMetricValue(homePitcherStats?.whip)} • FIP {formatMetricValue(homePitcherStats?.fip)} • xERA {formatMetricValue(homePitcherStats?.xera)}
                        </span>
                      </div>
                    </div>
                  </section>

                  <section className="summaryCard__section" aria-label="Betting summary">
                    <p className="summaryCard__sectionTitle">Betting summary</p>
                    <MoneylineTable game={game} />
                    <SummaryInfoList
                      items={[
                        { label: "Edge", value: formatEdge(game.edge) },
                        { label: "Bet type", value: formatBetTypeLabel(betType) },
                        { label: isCompleted ? "Pregame pick" : "Recommendation", value: recommendedSide },
                        { label: isCompleted ? "Last captured odds" : "Best odds", value: formatBestOddsSummary(game) },
                        { label: "Model fair odds", value: oddsComparison.modelOdds }
                      ]}
                    />
                  </section>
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
        <div
          className="gameDetailsModal"
          role="dialog"
          aria-modal="true"
          aria-label={`Game details for ${selectedGameData.game.awayTeam} at ${selectedGameData.game.homeTeam}`}
          onClick={() => setSelectedGameIdentifier(null)}
        >
          <div
            className="gameDetailsModal__panel"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="gameDetailsModal__header">
              <h3 className="gameDetailsModal__title">Game breakdown</h3>
              <button
                type="button"
                className="gameDetailsModal__close"
                onClick={() => setSelectedGameIdentifier(null)}
              >
                Close
              </button>
            </div>

            <GameDetailCard
              game={selectedGameData.game}
              edgeTier={getEdgeTier(selectedGameData.game.edge)}
              recommendedSide={selectedGameData.game.recommendedBet || getEdgeTier(selectedGameData.game.edge).recommendation}
              betType={getGameBetType(selectedGameData.game)}
              index={selectedGameData.index}
            />
          </div>
        </div>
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
        .gameCard,
        .emptyState,
        .notice {
          background: rgba(15, 23, 42, 0.82);
          border: 1px solid rgba(148, 163, 184, 0.16);
          border-radius: 24px;
          box-shadow: 0 18px 40px rgba(2, 6, 23, 0.28);
          backdrop-filter: blur(14px);
        }

        .shellCard,
        .gameCard,
        .emptyState,
        .notice,
        .contentBlock,
        .detailCard,
        .statCard,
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
        .contentBlock__kicker,
        .detailCard__eyebrow,
        .filterControl__label,
        .statCard__label {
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
        .contentBlock__subtitle,
        .detailCard__copy,
        .emptyState__copy,
        .gameCard__meta,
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
        .metricGrid,
        .summaryGrid,
        .filterGrid {
          display: grid;
          gap: 14px;
        }

        .hero__stats,
        .filterGrid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }

        .statCard {
          min-height: 92px;
          padding: 16px;
          border-radius: 18px;
          background: rgba(30, 41, 59, 0.72);
          border: 1px solid rgba(148, 163, 184, 0.14);
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          gap: 8px;
        }

        .statCard__value {
          font-size: 1rem;
          line-height: 1.35;
          color: #f8fafc;
        }

        .statCard--emphasis .statCard__value {
          font-size: 1.7rem;
          letter-spacing: -0.03em;
        }

        .statCard--success,
        .tag--success,
        .summaryCard--success,
        .gameCard--success {
          border-color: rgba(74, 222, 128, 0.32);
        }

        .statCard--warning,
        .tag--warning,
        .summaryCard--warning,
        .gameCard--warning {
          border-color: rgba(250, 204, 21, 0.3);
        }

        .statCard--danger,
        .tag--danger,
        .summaryCard--danger,
        .gameCard--danger {
          border-color: rgba(248, 113, 113, 0.28);
        }

        .statCard--success {
          background: rgba(20, 83, 45, 0.28);
        }

        .statCard--warning {
          background: rgba(113, 63, 18, 0.26);
        }

        .statCard--danger {
          background: rgba(127, 29, 29, 0.24);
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

        .tagRow {
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
        }

        .tagRow--tight {
          justify-content: flex-end;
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
          padding: 22px;
          border-radius: 22px;
          border: 1px solid rgba(148, 163, 184, 0.16);
          background: rgba(15, 23, 42, 0.7);
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr) minmax(0, 1.35fr);
          gap: 20px;
          overflow-wrap: anywhere;
          cursor: pointer;
          transition: transform 0.2s ease, border-color 0.2s ease, background 0.2s ease;
        }

        .summaryCard:hover {
          transform: translateY(-2px);
          border-color: rgba(96, 165, 250, 0.55);
          background: rgba(15, 23, 42, 0.88);
        }

        .summaryCard:focus-visible {
          outline: 2px solid rgba(147, 197, 253, 0.9);
          outline-offset: 2px;
        }

        .gameCard__header,
        .detailCard__row,
        .contentBlock__header {
          display: flex;
          justify-content: space-between;
          gap: 14px;
          align-items: flex-start;
        }

        .summaryCard__meta,
        .gameCard__meta {
          margin: 0;
          font-size: 0.9rem;
        }

        .summaryCard__title,
        .gameCard__title {
          margin-bottom: 0;
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
          align-items: center;
          line-height: 1.25;
          color: #f8fafc;
        }

        .gameCard__submeta {
          margin: 8px 0 0;
          color: #cbd5e1;
          font-size: 0.92rem;
        }

        .summaryCard__title {
          font-size: 1.3rem;
          margin: 0;
        }

        .gameCard__title {
          font-size: 1.4rem;
        }

        .vs {
          color: #60a5fa;
          font-weight: 800;
        }

        .metricGrid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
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
          padding-left: 20px;
          border-left: 1px solid rgba(148, 163, 184, 0.14);
        }

        .summaryCard__section--matchup {
          padding-left: 0;
          border-left: 0;
        }

        .summaryCard__sectionTitle {
          margin: 0;
          font-size: 0.76rem;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: #94a3b8;
          font-weight: 700;
        }

        .summaryStatStack {
          display: grid;
          gap: 10px;
        }

        .summaryStatLine {
          display: grid;
          gap: 4px;
          min-width: 0;
        }

        .summaryStatLine__team {
          font-size: 0.8rem;
          font-weight: 700;
          color: #e2e8f0;
          line-height: 1.4;
        }

        .summaryStatLine__stats {
          font-size: 0.9rem;
          color: #94a3b8;
          line-height: 1.55;
          overflow-wrap: anywhere;
        }

        .summaryInfoList {
          margin: 0;
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px 14px;
        }

        .summaryInfoList__item {
          margin: 0;
          min-width: 0;
          padding: 10px 12px;
          border-radius: 14px;
          background: rgba(30, 41, 59, 0.6);
          border: 1px solid rgba(148, 163, 184, 0.14);
          display: grid;
          gap: 6px;
          align-content: start;
        }

        .summaryInfoList__label {
          margin: 0;
          font-size: 0.74rem;
          font-weight: 700;
          letter-spacing: 0.04em;
          text-transform: uppercase;
          color: #94a3b8;
          line-height: 1.3;
        }

        .summaryInfoList__value {
          margin: 0;
          color: #f8fafc;
          line-height: 1.5;
          font-size: 0.92rem;
          overflow-wrap: anywhere;
        }

        .gamesGrid {
          display: grid;
          gap: 18px;
        }

        .gameDetailsModal {
          position: fixed;
          inset: 0;
          z-index: 80;
          background: rgba(2, 6, 23, 0.82);
          backdrop-filter: blur(6px);
          padding: 24px;
          display: flex;
          justify-content: center;
          align-items: flex-start;
          overflow-y: auto;
        }

        .gameDetailsModal__panel {
          width: min(1320px, 100%);
          display: grid;
          gap: 14px;
          margin: 0 auto;
        }

        .gameDetailsModal__header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
        }

        .gameDetailsModal__title {
          margin: 0;
          font-size: 1rem;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: #cbd5e1;
        }

        .gameDetailsModal__close {
          border: 1px solid rgba(148, 163, 184, 0.28);
          background: rgba(15, 23, 42, 0.88);
          color: #e2e8f0;
          border-radius: 999px;
          padding: 8px 12px;
          font-size: 0.82rem;
          font-weight: 700;
          cursor: pointer;
        }

        .gameDetailsModal__close:hover {
          border-color: rgba(96, 165, 250, 0.55);
          background: rgba(30, 41, 59, 0.96);
        }

        .gameCard {
          padding: 24px;
          display: flex;
          flex-direction: column;
          gap: 20px;
          background: rgba(15, 23, 42, 0.8);
        }

        .gameCard--success {
          background: linear-gradient(180deg, rgba(22, 101, 52, 0.14), rgba(15, 23, 42, 0.82) 20%);
        }

        .gameCard--warning {
          background: linear-gradient(180deg, rgba(161, 98, 7, 0.14), rgba(15, 23, 42, 0.82) 20%);
        }

        .gameCard--danger {
          background: linear-gradient(180deg, rgba(127, 29, 29, 0.14), rgba(15, 23, 42, 0.82) 20%);
        }

        .gameCard--loading {
          overflow: hidden;
          position: relative;
        }

        .gameCard--loading::after {
          content: "";
          position: absolute;
          inset: 0;
          transform: translateX(-100%);
          background: linear-gradient(90deg, transparent, rgba(191, 219, 254, 0.08), transparent);
          animation: shimmer 1.4s ease-in-out infinite;
        }

        .gameCard__body {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 16px;
        }

        .contentBlock {
          padding: 18px;
          border-radius: 20px;
          background: rgba(15, 23, 42, 0.54);
          border: 1px solid rgba(148, 163, 184, 0.12);
          display: flex;
          flex-direction: column;
          gap: 16px;
        }

        .contentBlock__title {
          margin: 6px 0 0;
          font-size: 1.05rem;
          color: #f8fafc;
        }

        .contentBlock__subtitle {
          margin-bottom: 0;
          font-size: 0.88rem;
          max-width: 180px;
        }

        .stack {
          display: flex;
          flex-direction: column;
          gap: 12px;
        }

        .detailCard {
          padding: 16px;
          border-radius: 18px;
          background: rgba(30, 41, 59, 0.72);
          border: 1px solid rgba(148, 163, 184, 0.12);
        }

        .detailCard--compact {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .detailCard--highlight {
          background: linear-gradient(180deg, rgba(59, 130, 246, 0.14), rgba(30, 41, 59, 0.8));
        }

        .detailCard__row--start {
          align-items: flex-start;
        }

        .detailCard__title,
        .detailCard__hero,
        .detailCard__headline {
          margin-bottom: 0;
          color: #f8fafc;
        }

        .detailCard__title {
          font-size: 1.05rem;
        }

        .detailCard__hero {
          font-size: 1.3rem;
        }

        .detailCard__headline {
          font-size: 0.98rem;
          font-weight: 700;
        }

        .detailCard__value {
          font-size: 1.25rem;
          font-weight: 800;
          color: #f8fafc;
          white-space: nowrap;
        }

        .detailCard--comparison {
          display: flex;
          flex-direction: column;
          gap: 14px;
        }

        .ballparkPanel {
          gap: 16px;
        }

        .ballparkPanel__header,
        .ballparkPanel__eyebrowRow,
        .ballparkPanel__metrics {
          display: flex;
        }

        .ballparkPanel__header {
          justify-content: space-between;
          gap: 12px;
          align-items: flex-start;
        }

        .ballparkPanel__eyebrowRow {
          align-items: center;
          gap: 8px;
          margin-bottom: 8px;
        }

        .ballparkPanel__info {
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

        .ballparkPanel__metrics {
          gap: 10px;
          flex-wrap: wrap;
        }

        .ballparkMetric {
          flex: 1 1 140px;
          min-width: 0;
          padding: 12px 14px;
          border-radius: 14px;
          background: rgba(15, 23, 42, 0.72);
          border: 1px solid rgba(148, 163, 184, 0.12);
          display: grid;
          gap: 6px;
        }

        .ballparkMetric__label {
          font-size: 0.76rem;
          font-weight: 700;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: #94a3b8;
        }

        .ballparkMetric__value {
          color: #f8fafc;
          font-size: 1rem;
        }

        .parkBadge {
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

        .parkBadge--pitcher {
          background: rgba(20, 83, 45, 0.28);
          border-color: rgba(74, 222, 128, 0.32);
          color: #86efac;
        }

        .parkBadge--neutral {
          background: rgba(51, 65, 85, 0.56);
          border-color: rgba(148, 163, 184, 0.22);
          color: #e2e8f0;
        }

        .parkBadge--hitter {
          background: rgba(154, 52, 18, 0.32);
          border-color: rgba(251, 146, 60, 0.34);
          color: #fdba74;
        }

        .comparisonTable,
        .comparisonTable__body {
          display: grid;
          gap: 10px;
        }

        .comparisonTable__header,
        .comparisonTable__row {
          display: grid;
          grid-template-columns: minmax(120px, 1.2fr) repeat(2, minmax(0, 1fr));
          gap: 12px;
          align-items: center;
        }

        .comparisonTable__header {
          padding-bottom: 10px;
          border-bottom: 1px solid rgba(148, 163, 184, 0.14);
        }

        .comparisonTable__row {
          padding: 10px 0;
          border-bottom: 1px solid rgba(148, 163, 184, 0.08);
        }

        .comparisonTable__row:last-child {
          border-bottom: 0;
          padding-bottom: 0;
        }

        .comparisonTable__spacer,
        .comparisonTable__label {
          color: #cbd5e1;
          font-size: 0.8rem;
          line-height: 1.4;
        }

        .comparisonTable__team {
          font-size: 0.82rem;
          font-weight: 800;
          color: #f8fafc;
          text-align: center;
        }

        .comparisonTable__value {
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: stretch;
          min-height: 40px;
          padding: 8px 10px;
          border-radius: 14px;
          background: rgba(15, 23, 42, 0.72);
          border: 1px solid rgba(148, 163, 184, 0.12);
          color: #f8fafc;
          font-size: 0.9rem;
          text-align: center;
          gap: 6px;
        }

        .comparisonTable__valueText {
          display: block;
        }

        .comparisonTable__value--stronger {
          border-color: rgba(59, 130, 246, 0.55);
          box-shadow: inset 0 0 0 1px rgba(59, 130, 246, 0.18);
        }

        .comparisonTable__barTrack {
          display: block;
          width: 100%;
          height: 6px;
          border-radius: 999px;
          background: rgba(148, 163, 184, 0.22);
          overflow: hidden;
        }

        .comparisonTable__barFill {
          display: block;
          height: 100%;
          border-radius: inherit;
          background: rgba(148, 163, 184, 0.58);
        }

        .comparisonTable__barFill--stronger {
          background: linear-gradient(90deg, #38bdf8, #3b82f6);
        }

        .comparisonHighlights {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 12px;
          padding-top: 2px;
        }

        .comparisonHighlights__item {
          padding-top: 12px;
          border-top: 1px solid rgba(148, 163, 184, 0.1);
        }

        .detailList {
          display: grid;
          gap: 12px;
        }

        .detailList__item {
          display: grid;
          gap: 6px;
        }

        .detailList__label {
          font-size: 0.8rem;
          font-weight: 700;
          color: #e2e8f0;
        }

        .detailList__value {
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
          .gameCard__body {
            grid-template-columns: 1fr;
          }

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
          .sectionIntro,
          .gameCard__header,
          .contentBlock__header,
          .detailCard__row,
          .ballparkPanel__header {
            flex-direction: column;
          }

          .hero__stats,
          .hero__kpis,
          .filterGrid,
          .metricGrid,
          .comparisonHighlights {
            grid-template-columns: 1fr;
          }

          .topNav {
            padding: 10px 12px;
          }

          .tagRow--tight {
            justify-content: flex-start;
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
          .gameCard,
          .emptyState {
            padding: 20px;
          }

          .gameDetailsModal {
            padding: 12px;
          }

          .gameDetailsModal__panel {
            gap: 10px;
          }

          .comparisonTable__header,
          .comparisonTable__row {
            grid-template-columns: minmax(92px, 1fr) repeat(2, minmax(0, 1fr));
            gap: 8px;
          }

          .comparisonTable__label,
          .comparisonTable__team,
          .comparisonTable__value {
            font-size: 0.76rem;
          }

          .summaryInfoList {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </main>
  )
}
