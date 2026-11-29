import { evaluateArchivedPredictions } from "../pages/api/evaluatePredictions.js"
import { expandDateRangeInclusive } from "../lib/evaluation.js"
import { redis } from "../lib/upstash.js"

const [seasonArg, option, ...extra] = process.argv.slice(2)

async function main() {
  if (!/^20\d{2}$/.test(seasonArg ?? "") || extra.length || (option && option !== "--apply")) {
    throw new Error("Usage: node scripts/backfill-season-accuracy.mjs YYYY [--apply]")
  }

  const season = Number(seasonArg)
  const key = `mlb:seasonSummary:${season}`
  const original = await redis.command(["GET", key])
  const summary = JSON.parse(original)
  if (summary?.season !== season || !summary.evaluation?.gamesMatchedToFinal) {
    throw new Error(`No scored season summary exists for ${season}.`)
  }

  // Match the range used to generate the season closeout.
  const dateFrom = `${season}-03-01`
  const dateTo = `${season}-11-30`
  const { aggregate } = await evaluateArchivedPredictions({
    dateFrom,
    dateTo,
    dates: expandDateRangeInclusive(dateFrom, dateTo),
    persist: false,
    seasonScoring: true
  })

  const excludedCount = counts => Object.values(counts ?? {}).reduce((total, value) => total + value, 0)
  const archived = aggregate.gamesPredicted + excludedCount(aggregate.excludedPicks)
  if (archived !== summary.evaluation.gamesPredicted + excludedCount(summary.evaluation.excludedPicks)) {
    throw new Error("The recalculated archive count does not match the saved summary.")
  }

  for (const field of ["gamesMatchedToFinal", "accuracy", "correctPredictions"]) {
    const saved = summary.evaluation[field]
    if (field === "correctPredictions" && saved == null) continue
    if (saved !== aggregate[field]) {
      throw new Error(`Archive mismatch for ${field}: saved ${saved}, recalculated ${aggregate[field]}.`)
    }
  }

  for (const [group, rows] of Object.entries(aggregate.breakdowns)) {
    const scored = rows.reduce((total, row) => total + row.scored, 0)
    const correct = rows.reduce((total, row) => total + row.correct, 0)
    if (scored !== aggregate.gamesMatchedToFinal || correct !== aggregate.correctPredictions) {
      throw new Error(`The ${group} breakdown does not reconcile to the season totals.`)
    }
  }

  const evaluation = {
    ...summary.evaluation,
    gamesPredicted: aggregate.gamesPredicted,
    coverageRate: aggregate.coverageRate,
    excludedPicks: aggregate.excludedPicks,
    correctPredictions: aggregate.correctPredictions,
    breakdowns: aggregate.breakdowns
  }
  const updated = JSON.stringify({ ...summary, evaluation })
  if (option === "--apply") {
    // Compare the exact stored value before writing to avoid overwriting a concurrent closeout.
    const saved = await redis.command([
      "EVAL",
      "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end return redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')",
      1, key, original, updated
    ])
    if (saved !== "OK") throw new Error("The saved season summary changed during evaluation. Retry the backfill.")
    const readback = await redis.command(["GET", key])
    if (readback !== updated) throw new Error("The saved backfill could not be verified.")
  }

  console.log(JSON.stringify({
    mode: option === "--apply" ? "applied and verified" : "dry run",
    season,
    gamesPredicted: aggregate.gamesPredicted,
    gamesScored: aggregate.gamesMatchedToFinal,
    excludedPicks: aggregate.excludedPicks,
    gamesUnscored: aggregate.gamesPredicted - aggregate.gamesMatchedToFinal,
    breakdownRows: Object.fromEntries(Object.entries(aggregate.breakdowns).map(([group, rows]) => [group, rows.length]))
  }, null, 2))
}

main().catch(error => {
  console.error(error.cause?.cause?.message ?? error.message)
  process.exitCode = 1
})
