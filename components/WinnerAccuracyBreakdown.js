import { useState } from "react"
import { displayMlbTeamName } from "../lib/teamNames"

const count = new Intl.NumberFormat("en-US")
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 })
const month = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" })

const confidenceLabels = {
  0: "Below 50%",
  50: "50% to under 55%",
  55: "55% to under 60%",
  60: "60% to under 70%",
  70: "70% and above"
}

const views = {
  month: {
    label: "Month",
    description: "Picks are grouped by the month they were archived.",
    format: key => month.format(new Date(`${key}-01T00:00:00Z`))
  },
  confidence: {
    label: "Confidence",
    description: "Confidence is the model’s pregame win probability for the team it picked.",
    format: key => confidenceLabels[key]
  },
  team: {
    label: "Team",
    description: "Each row includes the games where the model picked that team to win.",
    format: key => key
  },
  side: {
    label: "Home / Away",
    description: "Picks are grouped by whether the model chose the home team or the away team to win.",
    format: key => key === "home" ? "Home team" : "Away team"
  }
}

function combineTeamRows(rows) {
  const teams = new Map()
  for (const row of rows) {
    const key = displayMlbTeamName(row.key)
    const totals = teams.get(key) ?? { key, scored: 0, correct: 0 }
    totals.scored += row.scored
    totals.correct += row.correct
    teams.set(key, totals)
  }
  return [...teams.values()].sort((a, b) => a.key.localeCompare(b.key))
}

export default function WinnerAccuracyBreakdown({ breakdowns }) {
  const [view, setView] = useState("month")
  const { label, description, format } = views[view]
  const savedRows = breakdowns?.[view] ?? []
  const rows = view === "team" ? combineTeamRows(savedRows) : savedRows

  return (
    <section className="breakdown" aria-labelledby="accuracy-breakdown-title">
      <h3 id="accuracy-breakdown-title">Winner accuracy breakdown</h3>
      <div className="viewControls" role="group" aria-label="Group winner accuracy by">
        {Object.entries(views).map(([key, option]) => (
          <button key={key} type="button" aria-pressed={key === view} onClick={() => setView(key)}>
            {option.label}
          </button>
        ))}
      </div>
      <p id="accuracy-breakdown-description">{description} Accuracy uses picks matched to a final score.</p>
      {rows.length ? (
        <div className="tableWrap" role="region" aria-label={`Accuracy by ${label.toLowerCase()}`} tabIndex={0}>
          <table aria-describedby="accuracy-breakdown-description">
            <thead>
              <tr>
                {[label, "Correct", "Incorrect", "Scored", "Accuracy"].map(heading => (
                  <th key={heading} scope="col">{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key, scored, correct }) => (
                <tr key={key}>
                  <th scope="row">{format(key)}</th>
                  <td>{count.format(correct)}</td>
                  <td>{count.format(scored - correct)}</td>
                  <td>{count.format(scored)}</td>
                  <td>{percent.format(correct / scored)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>No breakdown is available for this season yet.</p>}
      <style jsx>{`
        .breakdown { display: grid; gap: 12px; min-width: 0; padding: 18px; border: 1px solid #334155; border-radius: 16px; background: #17243a; }
        h3, p { margin: 0; }
        p { color: #cbd5e1; line-height: 1.5; }
        .viewControls { display: flex; flex-wrap: wrap; gap: 8px; }
        button { padding: 8px 12px; border: 1px solid #64748b; border-radius: 8px; background: #0f172a; color: #e2e8f0; font: inherit; font-weight: 700; cursor: pointer; }
        button[aria-pressed="true"] { border-color: #60a5fa; background: #172e53; color: #eff6ff; }
        button:focus-visible, .tableWrap:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; }
        .tableWrap { overflow-x: auto; border: 1px solid #334155; border-radius: 10px; }
        table { width: 100%; border-collapse: collapse; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
        th, td { padding: 9px 12px; text-align: right; border-bottom: 1px solid #334155; }
        th:first-child { text-align: left; }
        thead { background: #0f172a; color: #dbeafe; }
        tbody tr:last-child > * { border-bottom: 0; }
        td:last-child { color: #bfdbfe; font-weight: 700; }
      `}</style>
    </section>
  )
}
