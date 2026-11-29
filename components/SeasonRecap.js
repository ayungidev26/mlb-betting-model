import Link from "next/link"
import { displayMlbTeamName } from "../lib/teamNames"
import WinnerAccuracyBreakdown from "./WinnerAccuracyBreakdown"

export function formatSeasonDate(dateKey) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(dateKey))
}

const formatCount = new Intl.NumberFormat("en-US")
const formatAccuracy = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 })

export default function SeasonRecap({ season, closeout, compact = false }) {
  const { gamesMatchedToFinal, gamesPredicted, correctPredictions, accuracy, excludedPicks } = closeout?.evaluation || {}
  const exclusionLabels = {
    springTraining: "spring training",
    allStar: "All-Star Game",
    exhibition: "other exhibition",
    postponedOrRelisted: "postponed or relisted"
  }
  const excludedEntries = Object.entries(excludedPicks ?? {}).filter(([reason, count]) => exclusionLabels[reason] && count > 0)
  const excludedCount = excludedEntries.reduce((total, [, count]) => total + count, 0)
  const hasArchiveCounts = Number.isInteger(gamesPredicted) && gamesPredicted >= 0
    && Number.isInteger(gamesMatchedToFinal) && gamesMatchedToFinal >= 0 && gamesMatchedToFinal <= gamesPredicted
  const hasAccuracy = hasArchiveCounts && gamesMatchedToFinal > 0 && Number.isFinite(accuracy)
    && accuracy >= 0 && accuracy <= 1
  const ratingsByTeam = new Map()
  for (const [name, rating] of Object.entries(closeout?.ratings ?? {})) {
    if (!Number.isFinite(rating)) continue
    const team = displayMlbTeamName(name)
    if (name === team || !ratingsByTeam.has(team)) ratingsByTeam.set(team, rating)
  }
  const standings = [...ratingsByTeam]
    .sort(([teamA, ratingA], [teamB, ratingB]) => ratingB - ratingA || teamA.localeCompare(teamB, "en-US"))
  const recapHref = `/stats?season=${season}&view=recap`

  return (
    <section className="recap" id="season-recap" aria-labelledby="season-recap-title">
      <h2 id="season-recap-title">{season} model recap</h2>
      {!closeout ? <p>The season recap is pending.</p> : (
        <div className={`recapGrid${compact ? "" : " recapGrid--full"}`}>
          <section className="recapCard" aria-labelledby="season-performance-title">
            <h3 id="season-performance-title">Prediction performance</h3>
            <dl className="performanceMetrics">
              <div>
                <dt>Winner accuracy</dt>
                <dd>{hasAccuracy ? formatAccuracy.format(accuracy) : "Unavailable"}</dd>
                {hasAccuracy && Number.isInteger(correctPredictions) && correctPredictions >= 0
                  && correctPredictions <= gamesMatchedToFinal && (
                    <dd className="metricDetail">{formatCount.format(correctPredictions)} correct of {formatCount.format(gamesMatchedToFinal)} scored</dd>
                  )}
              </div>
              <div>
                <dt>Scoring coverage</dt>
                <dd>{hasArchiveCounts && gamesPredicted > 0
                  ? formatAccuracy.format(gamesMatchedToFinal / gamesPredicted) : "Unavailable"}</dd>
                {hasArchiveCounts && (
                  <dd className="metricDetail">{formatCount.format(gamesMatchedToFinal)} of {formatCount.format(gamesPredicted)} {excludedPicks ? "eligible" : "archived"} picks scored</dd>
                )}
              </div>
            </dl>
            {excludedCount > 0 && (
              <p>
                {formatCount.format(excludedCount)} archive entries excluded from coverage
                ({excludedEntries.map(([reason, count]) => `${formatCount.format(count)} ${exclusionLabels[reason]}`).join(", ")}).
              </p>
            )}
            <p>Winner accuracy is calculated from predictions matched to a final score.</p>
            {compact ? <Link href={`${recapHref}#season-recap`}>View model recap</Link>
              : <WinnerAccuracyBreakdown breakdowns={closeout.evaluation?.breakdowns} />}
          </section>
          <section className="recapCard" id="final-team-elo" aria-labelledby="final-team-elo-title">
            <h3 id="final-team-elo-title">Final team Elo</h3>
            {standings.length ? (
              <>
                <p>{compact ? "Leading teams by the model’s end-of-season rating." : "Teams ranked by the model’s end-of-season rating."}</p>
                <ol>
                  {(compact ? standings.slice(0, 5) : standings).map(([team, rating]) => (
                    <li key={team}><span>{team}</span><strong>{formatCount.format(Math.round(rating))}</strong></li>
                  ))}
                </ol>
                {compact && <Link href={`${recapHref}#final-team-elo`}>View full Elo rankings</Link>}
              </>
            ) : <p>Final team ratings are unavailable.</p>}
          </section>
        </div>
      )}
      <style jsx>{`
        .recap { display: grid; gap: 14px; color: #e2e8f0; }
        h2, h3, p { margin: 0; }
        p { color: #cbd5e1; line-height: 1.5; }
        .recapGrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 285px), 1fr)); gap: 14px; }
        @media (min-width: 850px) {
          .recapGrid--full { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
        }
        .recapCard { min-width: 0; display: grid; align-content: start; gap: 12px; padding: 18px; background: #17243a; border: 1px solid #334155; border-radius: 16px; }
        .performanceMetrics { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 10px; }
        .performanceMetrics > div { padding: 12px; border: 1px solid #334155; border-radius: 10px; background: #0f172a; }
        dt { color: #cbd5e1; font-size: 0.85rem; font-weight: 700; }
        dd { margin: 4px 0 0; color: #bfdbfe; font-size: clamp(1.1rem, 2.5vw, 1.55rem); font-weight: 700; font-variant-numeric: tabular-nums; }
        .metricDetail { color: #cbd5e1; font-size: 0.85rem; font-weight: 400; line-height: 1.4; }
        ol { margin: 0; padding-inline-start: 1.5rem; }
        li { padding-block: 6px; }
        li + li { border-top: 1px solid #334155; }
        li strong { float: right; margin-inline-start: 12px; font-variant-numeric: tabular-nums; }
        .recapCard :global(a) { color: #bfdbfe; width: fit-content; text-underline-offset: 3px; }
      `}</style>
    </section>
  )
}
