// Driver Performance Score (Equation 1.2): weighted sum of six factors, each on a 0 to 100 scale.
// Inputs come from what the passenger side records today:
//   rating     average "overall performance" from passenger reviews
//   onTime     average punctuality rating (a proxy until GPS-based on-time data exists)
//   safety     average safety rating (a proxy: open decision 2 in the work plan)
//   experience years of experience, capped at 15
//   feedback   average driving behaviour rating (a proxy: open decision 7)
//   completion completed trips over completed plus cancelled trips
// A factor with no data is left out and the remaining weights are scaled up, so a new driver is
// never punished for missing data. The result says how many reviews it rests on.
const { query } = require('../db');

const DEFAULTS = {
  weights: { rating: 25, onTime: 20, safety: 20, experience: 15, feedback: 10, completion: 10 },
  thresholds: { elite: 90, premium: 80, general: 70 },
  minReviews: 5,
};
const RANK = { general: 1, premium: 2, elite: 3 };
const LABELS = { rating: 'Passenger rating', onTime: 'On-time (punctuality rating)', safety: 'Safety (safety rating)', experience: 'Driving experience', feedback: 'Customer feedback (behaviour rating)', completion: 'Trip completion' };

async function getSettings(db = { query }) {
  const r = await db.query(`SELECT value FROM settings WHERE key='dps'`);
  const v = r.rows[0] ? r.rows[0].value : {};
  return { weights: { ...DEFAULTS.weights, ...(v.weights || {}) }, thresholds: { ...DEFAULTS.thresholds, ...(v.thresholds || {}) }, minReviews: v.minReviews ?? DEFAULTS.minReviews };
}

const pct = (avg) => (avg == null ? null : Math.round((avg / 5) * 1000) / 10);

function levelFor(score, th) {
  if (score == null) return null;
  return score >= th.elite ? 'elite' : score >= th.premium ? 'premium' : score >= th.general ? 'general' : 'improvement';
}

function score(row, settings) {
  const values = {
    rating: pct(row.ro),
    onTime: pct(row.rp),
    safety: pct(row.rs),
    experience: Math.round((Math.min(row.experience_years || 0, 15) / 15) * 1000) / 10,
    feedback: pct(row.rb),
    completion: row.completed + row.cancelled > 0 ? Math.round((row.completed / (row.completed + row.cancelled)) * 1000) / 10 : null,
  };
  let sum = 0; let wsum = 0;
  const components = Object.keys(values).map((k) => {
    const w = settings.weights[k];
    if (values[k] != null) { sum += w * values[k]; wsum += w; }
    return { key: k, label: LABELS[k], weight: w, value: values[k] };
  });
  // Experience alone is not a performance score, so a driver with no reviews and no trips has none yet
  const hasPerformanceData = row.reviews > 0 || row.completed + row.cancelled > 0;
  const total = wsum > 0 && hasPerformanceData ? Math.round((sum / wsum) * 10) / 10 : null;
  return { score: total, components, reviews: row.reviews, trips_completed: row.completed, trips_cancelled: row.cancelled, confidence: row.reviews >= settings.minReviews ? 'ok' : 'low' };
}

function recommend(driver, result, settings) {
  const lvl = levelFor(result.score, settings.thresholds);
  if (result.score == null || result.confidence === 'low') {
    return { action: null, note: `Not enough reviews yet (${result.reviews} of ${settings.minReviews}) to suggest a change.` };
  }
  if (lvl === 'improvement') return { action: 'warn', to_level: null, note: `Score ${result.score} is below the ${settings.thresholds.general} needed for General. Review performance.` };
  if (RANK[lvl] > RANK[driver.level]) return { action: 'promote', to_level: lvl, note: `Score ${result.score} meets the ${lvl} threshold. Experience and safety should be checked before approving.` };
  if (RANK[lvl] < RANK[driver.level]) return { action: 'warn', to_level: lvl, note: `Score ${result.score} is below the ${driver.level} threshold. Consider monitoring or reassignment.` };
  return { action: null, note: 'Score matches the current level.' };
}

// Scores for all drivers (or one) in two queries
async function compute(db = { query }, onlyId = null) {
  const settings = await getSettings(db);
  const params = onlyId ? [onlyId] : [];
  const where = onlyId ? 'WHERE d.id=$1' : '';
  const base = await db.query(
    `SELECT d.id, d.full_name, d.level, d.status, d.experience_years,
            count(rv.id) AS reviews, avg(rv.driver_overall) AS ro, avg(rv.driver_punctuality) AS rp,
            avg(rv.driver_safety) AS rs, avg(rv.driver_behavior) AS rb
     FROM drivers d LEFT JOIN trips t ON t.driver_id=d.id LEFT JOIN reviews rv ON rv.trip_id=t.id
     ${where} GROUP BY d.id`, params);
  const trips = await db.query(
    `SELECT driver_id, count(*) FILTER (WHERE status='completed') AS completed, count(*) FILTER (WHERE status='cancelled') AS cancelled
     FROM trips WHERE driver_id IS NOT NULL ${onlyId ? 'AND driver_id=$1' : ''} GROUP BY driver_id`, params);
  const tmap = Object.fromEntries(trips.rows.map((r) => [r.driver_id, r]));
  const out = {};
  for (const d of base.rows) {
    const t = tmap[d.id] || { completed: 0, cancelled: 0 };
    const r = score({ ...d, completed: t.completed, cancelled: t.cancelled }, settings);
    out[d.id] = { ...r, level_suggested: levelFor(r.score, settings.thresholds), recommendation: recommend(d, r, settings) };
  }
  return { settings, byDriver: out };
}

module.exports = { compute, getSettings, levelFor, RANK, DEFAULTS };
