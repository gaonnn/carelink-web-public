import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_THRESHOLDS, evaluateBattery, evaluateMetric, evaluateResident, evaluateWear, recentAlertsFor, thresholdsFor,
} from './status.js'

const now = Date.parse('2026-12-11T05:00:00Z')
const minutesAgo = m => new Date(now - m * 60000).toISOString()
const limits = thresholdsFor({ hr_low: 50, spo2_low: 92, battery_low: 20 })
const reading = (value, minutes = 1) => ({ value, measured_at: minutesAgo(minutes) })

test('thresholds fall back to defaults when no settings row is visible', () => {
  assert.deepEqual(thresholdsFor(undefined), { ...DEFAULT_THRESHOLDS, isDefault: true })
  assert.equal(thresholdsFor({ hr_low: 45, spo2_low: null, battery_low: '15' }).hr_low, 45)
  assert.equal(thresholdsFor({ hr_low: 45, spo2_low: null, battery_low: '15' }).spo2_low, DEFAULT_THRESHOLDS.spo2_low)
  assert.equal(thresholdsFor({ hr_low: 45, spo2_low: null, battery_low: '15' }).battery_low, 15)
})

test('missing or unreadable readings are not classified', () => {
  assert.equal(evaluateMetric('spo2', undefined, limits, now).level, 'none')
  assert.equal(evaluateMetric('spo2', { value: '', measured_at: minutesAgo(1) }, limits, now).level, 'none')
  assert.equal(evaluateMetric('heart_rate', { value: 70, measured_at: 'not a date' }, limits, now).level, 'none')
})

test('old readings are stale instead of normal', () => {
  assert.equal(evaluateMetric('heart_rate', reading(70, 31), limits, now).level, 'stale')
  assert.equal(evaluateMetric('heart_rate', reading(70, 29), limits, now).level, 'normal')
  assert.equal(evaluateMetric('spo2', reading(98, 91), limits, now).level, 'stale')
  assert.equal(evaluateMetric('spo2', reading(98, 89), limits, now).level, 'normal')
  // A timestamp far in the future is a clock problem, not a current value.
  assert.equal(evaluateMetric('spo2', reading(98, -10), limits, now).level, 'stale')
})

test('values below the lower limit need attention', () => {
  assert.equal(evaluateMetric('spo2', reading(91), limits, now).level, 'danger')
  assert.equal(evaluateMetric('spo2', reading(92), limits, now).level, 'caution')
  assert.equal(evaluateMetric('spo2', reading(93), limits, now).level, 'caution')
  assert.equal(evaluateMetric('spo2', reading(94), limits, now).level, 'normal')
  assert.equal(evaluateMetric('heart_rate', reading(49), limits, now).level, 'danger')
  assert.equal(evaluateMetric('heart_rate', reading(54), limits, now).level, 'caution')
  assert.equal(evaluateMetric('heart_rate', reading(55), limits, now).level, 'normal')
})

test('heart rate alerts use each resident’s inclusive bounds', () => {
  const custom = thresholdsFor({hr_low: 60, hr_high: 105})
  const check = value => evaluateMetric('heart_rate', reading(value), custom, now)
  assert.equal(check(59).level, 'danger')
  assert.equal(check(60).level, 'caution')
  assert.equal(check(105).level, 'normal')
  assert.equal(check(106).level, 'danger')
  assert.equal(check(106).label, '높음')
  assert.equal(evaluateMetric('heart_rate', reading(106), limits, now).level, 'normal')
  const stale = evaluateMetric('heart_rate', reading(106, 31), custom, now)
  const spo2 = evaluateMetric('spo2', reading(98), custom, now)
  assert.equal(evaluateResident({heartRate: stale, spo2}).level, 'caution')
})

test('resident status takes the most serious vital', () => {
  const normal = evaluateMetric('heart_rate', reading(72), limits, now)
  const low = evaluateMetric('spo2', reading(89), limits, now)
  const near = evaluateMetric('spo2', reading(93), limits, now)
  const stale = evaluateMetric('spo2', reading(98, 300), limits, now)
  const none = evaluateMetric('spo2', undefined, limits, now)
  assert.equal(evaluateResident({ heartRate: normal, spo2: low }).level, 'danger')
  assert.equal(evaluateResident({ heartRate: normal, spo2: near }).level, 'caution')
  assert.equal(evaluateResident({ heartRate: normal, spo2: stale }).level, 'normal')
  assert.equal(evaluateResident({ heartRate: evaluateMetric('heart_rate', reading(70, 200), limits, now), spo2: stale }).level, 'unknown')
  assert.equal(evaluateResident({ heartRate: evaluateMetric('heart_rate', undefined, limits, now), spo2: none }).level, 'unknown')
})

test('a normal status based on one vital names the vital that is missing', () => {
  const normal = evaluateMetric('heart_rate', reading(72), limits, now)
  const fine = evaluateMetric('spo2', reading(97), limits, now)
  const both = evaluateResident({ heartRate: normal, spo2: fine })
  assert.equal(both.level, 'normal')
  assert.equal(both.partial, undefined)
  const late = evaluateResident({ heartRate: normal, spo2: evaluateMetric('spo2', reading(98, 300), limits, now) })
  assert.deepEqual(late, { level: 'normal', partial: true, reason: '심박수 기준 범위 안 · 산소포화도 최근 측정 없음' })
  const absent = evaluateResident({ heartRate: evaluateMetric('heart_rate', undefined, limits, now), spo2: fine })
  assert.deepEqual(absent, { level: 'normal', partial: true, reason: '산소포화도 기준 범위 안 · 심박수 기록 없음' })
})

test('a recent critical server alert raises the status, device alerts do not', () => {
  const normal = evaluateMetric('heart_rate', reading(72), limits, now)
  const fine = evaluateMetric('spo2', reading(97), limits, now)
  const alerts = [
    { id: 1, participant_id: 'p1', metric: 'spo2', title: '산소포화도 하한', created_at: minutesAgo(2) },
    { id: 2, participant_id: 'p1', metric: 'spo2', title: '오래된 알림', created_at: minutesAgo(30) },
    { id: 3, participant_id: 'p2', metric: 'battery', title: '배터리 부족', created_at: minutesAgo(1) },
  ]
  const p1 = recentAlertsFor(alerts, 'p1', now)
  assert.deepEqual(p1.map(a => a.id), [1])
  assert.equal(evaluateResident({ heartRate: normal, spo2: fine, recentAlerts: p1 }).level, 'danger')
  assert.equal(evaluateResident({ heartRate: normal, spo2: fine, recentAlerts: recentAlertsFor(alerts, 'p2', now) }).level, 'normal')
})

test('battery is only current when read recently', () => {
  assert.deepEqual(evaluateBattery(undefined, limits, now), { known: false, fresh: false, low: false, percent: null, readAt: null })
  const low = evaluateBattery({ battery_percent: 12, battery_read_at: minutesAgo(2) }, limits, now)
  assert.equal(low.low, true)
  assert.equal(low.fresh, true)
  assert.equal(evaluateBattery({ battery_percent: 80, battery_read_at: minutesAgo(30) }, limits, now).fresh, false)
})

test('wear state needs a fresh signal recorded after the binding', () => {
  const bound = minutesAgo(60)
  assert.equal(evaluateWear({ wear_candidate: 'wearing', observed_at: minutesAgo(1) }, bound, now).state, 'wearing')
  assert.equal(evaluateWear({ wear_candidate: 'not_wearing', observed_at: minutesAgo(1) }, bound, now).state, 'not_wearing')
  assert.equal(evaluateWear({ wear_candidate: 'wearing', observed_at: minutesAgo(10) }, bound, now).state, 'unknown')
  assert.equal(evaluateWear({ wear_candidate: 'wearing', observed_at: minutesAgo(1) }, minutesAgo(0.5), now).state, 'unknown')
  assert.equal(evaluateWear(undefined, bound, now).hasSignal, false)
})

test('a vital that was low when last measured does not turn normal by going stale', () => {
  const normal = evaluateMetric('heart_rate', reading(72), limits, now)
  const lowThenSilent = evaluateMetric('spo2', reading(89, 91), limits, now)
  assert.equal(lowThenSilent.level, 'stale')
  assert.equal(lowThenSilent.lastLow, true)
  assert.deepEqual(evaluateResident({ heartRate: normal, spo2: lowThenSilent }), { level: 'caution', partial: true, reason: '산소포화도 마지막 값 89% (기준 92 미만) 이후 측정 없음' })
  // With no current vital at all the state stays unknown.
  assert.equal(evaluateResident({ heartRate: evaluateMetric('heart_rate', reading(70, 200), limits, now), spo2: lowThenSilent }).level, 'unknown')
})

test('readings stamped slightly ahead of the browser clock are still current', () => {
  assert.equal(evaluateMetric('heart_rate', reading(72, -2), limits, now).level, 'normal')
  assert.equal(evaluateMetric('heart_rate', reading(72, -10), limits, now).level, 'stale')
})

test('a wear signal without a readable binding time is not trusted', () => {
  assert.equal(evaluateWear({ wear_candidate: 'not_wearing', observed_at: minutesAgo(1) }, undefined, now).state, 'unknown')
  assert.equal(evaluateWear({ wear_candidate: 'wearing', observed_at: minutesAgo(1) }, 'not a date', now).state, 'unknown')
})
