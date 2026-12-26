// Turns one server snapshot into per-resident view data.
import { parseNote } from './profileNote.js'
import { CLOCK_SKEW_MS, evaluateBattery, evaluateMetric, evaluateResident, evaluateWear, recentAlertsFor, statusOrder, thresholdsFor } from './status.js'

/** The collector uploads roughly once a minute per device; three minutes without a heartbeat is late. */
export const GATEWAY_RECENT_MS = 180000

const firstBy = (rows, key) => {
  const map = new Map()
  for (const row of rows) if (!map.has(row[key])) map.set(row[key], row)
  return map
}

const nameOf = person => person.display_label || '이름 없음'

/** state: recent | late | none (no heartbeat stored) | unknown (could not be read) */
function gatewayState(row, now, readable) {
  if (!readable) return { state: 'unknown', row: null, csvStale: false }
  if (!row) return { state: 'none', row: null, csvStale: false }
  const age = now - Date.parse(row.heartbeat_at)
  const csvAge = now - Date.parse(row.csv_modified_at)
  return { state: age >= -CLOCK_SKEW_MS && age < GATEWAY_RECENT_MS ? 'recent' : 'late', row, csvStale: csvAge >= GATEWAY_RECENT_MS }
}

function inferWear(signal, gateway, binding, latest, now) {
  const waiting = reason => signal.state === 'unknown' ? { ...signal, reason } : signal
  const row = gateway.row
  if (!row) return waiting('수집기 연결 확인 필요')
  const bound = Date.parse(binding?.bound_at)
  const upload = Date.parse(row.heartbeat_at)
  const csv = Date.parse(row.csv_modified_at)
  if (!Number.isFinite(bound) || !Number.isFinite(csv) || csv > now + 120000 || csv < bound ||
      !Number.isFinite(upload) || upload < bound || upload > now + CLOCK_SKEW_MS ||
      now - Math.min(upload, csv) >= 5 * 60000) return waiting('수집 지연 · 연결 확인 필요')
  const current = gateway.state === 'recent' && !gateway.csvStale
  const sameCycle = Date.parse(row.hr_cycle_bound_at) === bound
  const missed = sameCycle ? row.hr_missed_cycles : null
  const measured = Date.parse(latest?.measured_at)
  const bpm = Number(latest?.value)
  const newerWearSignal = signal.state !== 'unknown' && Date.parse(signal.observedAt) >= measured
  const valid = !newerWearSignal && Number.isFinite(bpm) && bpm > 0 && measured >= bound &&
    measured <= now + CLOCK_SKEW_MS
  if (current && valid && now - measured < GATEWAY_RECENT_MS) {
    return { state: 'wearing', fromHeartRate: true, fresh: true, hasSignal: true, observedAt: latest.measured_at }
  }
  // A fresh batch can contain a delayed sample. Never use upload time alone.
  const received = Date.parse(latest?.received_at)
  if (valid && missed === 0 && received >= bound && received <= now + CLOCK_SKEW_MS &&
      now - received < 5 * 60000 && now - measured < 8 * 60000) {
    return { state: 'wearing', fromHeartRate: true, delayed: true, fresh: false,
      hasSignal: true, observedAt: latest.measured_at }
  }
  if (!current) return waiting('수집 지연 · 연결 확인 필요')
  if (missed === 1 || missed === 2) return waiting('심박수 ' + missed + '회 미수신')
  if (signal.state !== 'unknown' || !(missed >= 3)) return waiting('최근 심박수 신호 없음')
  const lastSeen = latest
    ? Math.max(Date.parse(latest.measured_at), Date.parse(latest.received_at || latest.measured_at))
    : bound
  if (!Number.isFinite(lastSeen) || upload - Math.max(bound, lastSeen) < 180000) return signal
  return { state: 'not_wearing', inferred: true, fresh: true, hasSignal: false, observedAt: row.heartbeat_at }
}

// Display deadlines mirror the server's windows for evaluating a new alert.
export const DELAY_MINUTES = Object.freeze({ heart_rate: 5, spo2: 30 })

function measurementStatus(metric, rows, binding, thresholds, now) {
  const bound = Date.parse(binding?.bound_at)
  const latest = binding ? rows.find(row => row.device_id === binding.device_id &&
    (!Number.isFinite(bound) || Date.parse(row.measured_at) >= bound)) : rows[0]
  const result = evaluateMetric(metric, latest, thresholds, now)
  if (!binding) return result
  const elapsed = result.ageMs ?? now - bound
  if (!(elapsed >= DELAY_MINUTES[metric] * 60000)) return result
  const age = Math.floor(elapsed / 60000)
  const duration = age >= 60 ? Math.floor(age / 60) + '시간 ' + age % 60 + '분' : age + '분'
  const name = metric === 'heart_rate' ? '심박수' : '산소포화도'
  const delay = name + ' 측정 지연 · ' + (result.ageMs == null ? '기기 등록 후 ' + duration + '간 기록 없음' : '마지막 측정 ' + duration + ' 전')
  return { ...result, delay }
}

function displayMetric(result) {
  return result.delay && result.level === 'normal'
    ? { ...result, level: 'caution', label: '측정 지연', reason: result.delay } : result
}

function withDelays(health, metrics) {
  const delays = metrics.map(m => m.delay).filter(Boolean)
  if (!delays.length) return health
  const reasons = health.level === 'danger' || health.level === 'caution' ? [health.reason] : []
  return {
    ...health,
    level: health.level === 'danger' ? 'danger' : 'caution',
    delayed: true,
    reason: [...new Set([...reasons, ...delays])].join(' · '),
  }
}

function currentStatus(health, wear) {
  if (wear.state !== 'not_wearing') return health
  const wearReason = wear.inferred ? '심박수 3회 연속 미수신' : '기기에서 미착용 신호 수신'
  const hasWarning = health.level === 'danger' || health.level === 'caution'
  return {
    level: hasWarning ? health.level : 'caution',
    delayed: health.delayed,
    nonWear: true,
    showVitalWarning: hasWarning,
    reason: hasWarning ? `${health.reason} · ${wearReason}` : wearReason,
  }
}

export function buildModel(data, now) {
  const samplesByPerson = new Map()
  // data.samples is newest first, so each list below is newest first too.
  for (const row of data.samples) {
    let entry = samplesByPerson.get(row.user_id)
    if (!entry) {
      entry = { all: [], heart_rate: [], spo2: [] }
      samplesByPerson.set(row.user_id, entry)
    }
    entry.all.push(row)
    entry[row.metric]?.push(row)
  }
  const devices = firstBy(data.devices, 'device_id')
  const bindings = firstBy(data.bindings, 'participant_id')
  const telemetry = firstBy(data.telemetry, 'device_id')
  const wear = firstBy(data.wear, 'device_id')
  const gateways = firstBy(data.gatewayStatus, 'device_id')
  const settings = firstBy(data.settings, 'participant_id')
  // A table that could not be read says nothing about the device: never turn
  // that into "not linked" or "collector late".
  const unreadable = new Set(data.unavailable)
  const bindingsReadable = !unreadable.has('carelink_device_bindings')
  const gatewayReadable = !unreadable.has('carelink_gateway_status')

  const residents = data.people.map(person => {
    const samples = samplesByPerson.get(person.id) || { all: [], heart_rate: [], spo2: [] }
    const binding = bindings.get(person.id) || null
    const deviceId = binding?.device_id || null
    const device = deviceId ? devices.get(deviceId) || null : null
    const settingsRow = settings.get(person.id) || null
    const thresholds = thresholdsFor(settingsRow)
    const heartRate = measurementStatus('heart_rate', samples.heart_rate, binding, thresholds, now)
    const spo2 = measurementStatus('spo2', samples.spo2, binding, thresholds, now)
    const recentAlerts = recentAlertsFor(data.alerts, person.id, now)
    const telemetryRow = deviceId ? telemetry.get(deviceId) : undefined
    const wearRow = deviceId ? wear.get(deviceId) : undefined
    const battery = evaluateBattery(telemetryRow, thresholds, now)
    const signal = evaluateWear(wearRow, binding?.bound_at, now)
    const gateway = gatewayState(deviceId ? gateways.get(deviceId) : undefined, now, gatewayReadable)
    const wearState = inferWear(signal, gateway, binding, samples.heart_rate.find(row => row.device_id === deviceId), now)
    const deviceIssues = []
    if (!binding && bindingsReadable) deviceIssues.push('기기 미연결')
    if (battery.known && battery.fresh && battery.low) deviceIssues.push('배터리 부족')
    if (wearState.state === 'not_wearing') deviceIssues.push(wearState.inferred ? '미착용 · 심박수 3회 연속 미수신' : '미착용 신호')
    if (binding && (gateway.state === 'late' || gateway.state === 'none')) deviceIssues.push('수집 통신 지연')
    const health = evaluateResident({ heartRate, spo2, recentAlerts })
    const status = currentStatus(withDelays(health, [heartRate, spo2]), wearState)
    const lastMeasuredAt = samples.all[0]?.measured_at || null
    return {
      id: person.id,
      name: nameOf(person),
      room: person.room_label || '',
      note: person.management_note || '',
      profile: parseNote(person.management_note),
      person,
      binding,
      device,
      deviceId,
      deviceLabel: binding ? device?.display_label || binding.device_id : '',
      /** False when the binding table could not be read, so "no band" is not known either. */
      bindingReadable: bindingsReadable,
      /** What to print where the band's name goes. */
      deviceText: binding ? device?.display_label || binding.device_id : bindingsReadable ? '기기 미연결' : '기기 정보 조회 불가',
      settings: settingsRow,
      thresholds,
      samples,
      heartRate: displayMetric(heartRate),
      spo2: displayMetric(spo2),
      status,
      recentAlerts,
      battery,
      wear: wearState,
      gateway,
      deviceIssues,
      lastMeasuredAt,
    }
  })

  const counts = { total: residents.length, normal: 0, caution: 0, danger: 0, unknown: 0 }
  for (const resident of residents) counts[resident.status.level] += 1

  return {
    residents,
    byId: new Map(residents.map(resident => [resident.id, resident])),
    names: new Map(data.people.map(person => [person.id, nameOf(person)])),
    counts,
    deviceIssueCount: residents.filter(resident => resident.deviceIssues.length > 0).length,
  }
}

/** Most serious first, then by name. */
export const bySeverity = (a, b) => statusOrder(a.status.level) - statusOrder(b.status.level) || a.name.localeCompare(b.name, 'ko')
