// Display-only status rules for the dashboard.
//
// The server decides which alerts are stored and sent. These rules only colour
// the latest stored readings so staff can see at a glance who to look at first.
// Readings are unvalidated research candidates: never treat a status as a
// medical judgement.
import { alertMetricName, metricName, unit } from './format.js'

/** Used when a resident has no visible alert-settings row. */
export const DEFAULT_THRESHOLDS = Object.freeze({ hr_low: 50, hr_high: 120, spo2_low: 92, battery_low: 20 })
/** A reading older than this is no longer shown as the current state. */
export const FRESH_WINDOW_MS = Object.freeze({ heart_rate: 30 * 60000, spo2: 90 * 60000 })
/** Values this close above the lower limit are marked 주의. */
export const NEAR_MARGIN = Object.freeze({ heart_rate: 5, spo2: 2 })
/** Same window the browser alarm uses for "new" server alerts. */
export const RECENT_ALERT_MS = 5 * 60000
export const BATTERY_FRESH_MS = 10 * 60000
export const WEAR_FRESH_MS = 5 * 60000
/**
 * Timestamps this far ahead of the browser clock still count as current: the
 * collector accepts readings up to two minutes ahead and PC clocks drift.
 */
export const CLOCK_SKEW_MS = 180000

export const CRITICAL_ALERT_METRICS = new Set(['heart_rate', 'spo2'])

export const STATUS = Object.freeze({
  danger: { label: '확인 필요', short: '위험', order: 0 },
  caution: { label: '주의', short: '주의', order: 1 },
  unknown: { label: '미확인', short: '미확인', order: 2 },
  normal: { label: '정상', short: '정상', order: 3 },
})

const lowKey = { heart_rate: 'hr_low', spo2: 'spo2_low' }

export function thresholdsFor(settingsRow) {
  const pick = key => {
    const raw = settingsRow?.[key]
    const number = Number(raw)
    return raw != null && raw !== '' && Number.isFinite(number) ? number : DEFAULT_THRESHOLDS[key]
  }
  return { hr_low: pick('hr_low'), hr_high: pick('hr_high'), spo2_low: pick('spo2_low'), battery_low: pick('battery_low'), isDefault: !settingsRow }
}

/**
 * Classify the latest reading of one metric.
 * level: none | stale | danger | caution | normal
 */
export function evaluateMetric(metric, row, thresholds, now) {
  const limit = thresholds[lowKey[metric]]
  const base = { metric, limit, value: null, measuredAt: null, ageMs: null }
  const value = Number(row?.value)
  const measured = Date.parse(row?.measured_at)
  if (!row || row.value == null || String(row.value).trim() === '' || !Number.isFinite(value) || !Number.isFinite(measured)) {
    return { ...base, level: 'none', label: '기록 없음', reason: `${metricName(metric)} 기록 없음` }
  }
  const above = metric === 'heart_rate' && value > thresholds.hr_high
  const ageMs = now - measured
  const known = { ...base, value, measuredAt: row.measured_at, ageMs }
  const shown = `${value}${unit(metric) === '%' ? '%' : ' ' + unit(metric)}`
  if (ageMs > FRESH_WINDOW_MS[metric] || ageMs < -CLOCK_SKEW_MS) {
    // Remember when the last known value was already below the limit.
    return { ...known, level: 'stale', label: '측정 지연', reason: `${metricName(metric)} 최근 측정 없음`, lastLow: value < limit, lastHigh: above, upper: thresholds.hr_high, shown }
  }
  if (value < limit) {
    return { ...known, level: 'danger', label: '낮음', reason: `${metricName(metric)} 낮음 · ${shown} (기준 ${limit} 미만)` }
  }
  if (above) {
    return { ...known, level: 'danger', label: '높음', reason: `심박수 높음 · ${shown} (기준 ${thresholds.hr_high} 초과)` }
  }
  if (value < limit + NEAR_MARGIN[metric]) {
    return { ...known, level: 'caution', label: '기준 근접', reason: `${metricName(metric)} 기준 근접 · ${shown} (기준 ${limit})` }
  }
  return { ...known, level: 'normal', label: '정상', reason: `${metricName(metric)} 정상 · ${shown}` }
}

export function evaluateBattery(row, thresholds, now) {
  const read = Date.parse(row?.battery_read_at)
  const percent = Number(row?.battery_percent)
  if (!row || row.battery_percent == null || !Number.isFinite(percent) || !Number.isFinite(read)) {
    return { known: false, fresh: false, low: false, percent: null, readAt: null }
  }
  const age = now - read
  const fresh = age >= -CLOCK_SKEW_MS && age <= BATTERY_FRESH_MS
  return { known: true, fresh, low: percent <= thresholds.battery_low, percent, readAt: row.battery_read_at }
}

export function evaluateWear(row, boundAt, now) {
  const observed = Date.parse(row?.observed_at)
  if (!row || !Number.isFinite(observed)) return { state: 'unknown', fresh: false, hasSignal: false, observedAt: null }
  const age = now - observed
  const bound = Date.parse(boundAt)
  // A signal only counts when it was recorded after the current binding.
  const fresh = age >= -CLOCK_SKEW_MS && age <= WEAR_FRESH_MS && Number.isFinite(bound) && observed >= bound
  const state = fresh && row.wear_candidate === 'wearing' ? 'wearing' : fresh && row.wear_candidate === 'not_wearing' ? 'not_wearing' : 'unknown'
  return { state, fresh, hasSignal: true, observedAt: row.observed_at }
}

/** Server alerts for this resident created within the recent window. */
export function recentAlertsFor(alerts, participantId, now) {
  return alerts.filter(alert => {
    const created = Date.parse(alert.created_at)
    return alert.participant_id === participantId && Number.isFinite(created) && created >= now - RECENT_ALERT_MS && created <= now + CLOCK_SKEW_MS
  })
}

/**
 * Overall resident status from vitals and recent critical server alerts.
 * Device conditions (battery, wear) are reported separately and do not change it.
 */
export function evaluateResident({ heartRate, spo2, recentAlerts = [] }) {
  const metrics = [spo2, heartRate]
  const danger = metrics.find(m => m.level === 'danger')
  if (danger) return { level: 'danger', reason: danger.reason }
  const critical = recentAlerts.find(alert => CRITICAL_ALERT_METRICS.has(alert.metric))
  if (critical) return { level: 'danger', reason: `최근 서버 알림 · ${critical.title || alertMetricName(critical.metric)}` }
  const caution = metrics.find(m => m.level === 'caution')
  if (caution) return { level: 'caution', reason: caution.reason }
  const normal = metrics.find(m => m.level === 'normal')
  if (normal) {
    // One vital can be current while the other is late or absent. Say which,
    // so "정상" is not read as both having been checked.
    const missing = metrics.find(m => m.level === 'stale' || m.level === 'none')
    // The other vital was below its limit when it was last measured and has
    // not been measured since: that is not evidence of recovery.
    if (missing?.lastHigh) {
      return { level: 'caution', partial: true, reason: `심박수 마지막 값 ${missing.shown} (상한 ${missing.upper} 초과) 이후 측정 없음` }
    }
    if (missing?.lastLow) {
      return { level: 'caution', partial: true, reason: `${metricName(missing.metric)} 마지막 값 ${missing.shown} (기준 ${missing.limit} 미만) 이후 측정 없음` }
    }
    if (missing) return { level: 'normal', partial: true, reason: `${metricName(normal.metric)} 기준 범위 안 · ${missing.reason}` }
    return { level: 'normal', reason: '최근 측정값이 기준 범위 안에 있습니다.' }
  }
  if (metrics.some(m => m.level === 'stale')) return { level: 'unknown', reason: '최근 측정 기록이 없어 현재 상태를 알 수 없습니다.' }
  return { level: 'unknown', reason: '측정 기록이 없습니다.' }
}

export const statusOrder = level => STATUS[level]?.order ?? 9
