import assert from 'node:assert/strict'
import test from 'node:test'
import { buildModel, bySeverity } from './model.js'

const now = Date.parse('2026-12-11T03:00:00Z')
const at = minutes => new Date(now - minutes * 60000).toISOString()
const person = (id, name) => ({ id, display_label: name, room_label: null, management_note: null })
const reading = (user, metric, value, minutes) => ({
  id: `${user}-${metric}-${minutes}`, user_id: user, device_id: 'band-' + user, metric, value,
  measured_at: at(minutes), received_at: at(minutes - 1), source: 'xiaomi-fe95-stored', validation: 'candidate',
})
const snapshot = extra => ({
  people: [], samples: [], devices: [], bindings: [], alerts: [], gatewayStatus: [], telemetry: [], wear: [], settings: [], management: null, unavailable: [],
  ...extra,
})
// The server returns measurements newest first; the model relies on that order.
const newestFirst = rows => rows.sort((a, b) => Date.parse(b.measured_at) - Date.parse(a.measured_at))

test('every resident is counted in exactly one status', () => {
  const model = buildModel(snapshot({
    people: [person('a', '가'), person('b', '나'), person('c', '다'), person('d', '라')],
    samples: newestFirst([
      reading('a', 'heart_rate', 70, 2), reading('a', 'spo2', 97, 5),
      reading('b', 'heart_rate', 53, 2), reading('b', 'spo2', 97, 5),
      reading('c', 'heart_rate', 70, 2), reading('c', 'spo2', 88, 5),
    ]),
  }), now)
  assert.deepEqual(model.counts, { total: 4, normal: 1, caution: 1, danger: 1, unknown: 1 })
  assert.equal(model.counts.normal + model.counts.caution + model.counts.danger + model.counts.unknown, model.counts.total)
  assert.deepEqual([...model.residents].sort(bySeverity).map(resident => resident.status.level), ['danger', 'caution', 'unknown', 'normal'])
})

test('the newest reading of each resident decides what is shown', () => {
  const model = buildModel(snapshot({
    people: [person('a', '가'), person('b', '나')],
    samples: newestFirst([reading('a', 'heart_rate', 48, 12), reading('a', 'heart_rate', 72, 1), reading('b', 'heart_rate', 44, 3)]),
  }), now)
  assert.equal(model.byId.get('a').heartRate.value, 72)
  assert.equal(model.byId.get('a').status.level, 'normal')
  assert.equal(model.byId.get('a').samples.heart_rate.length, 2)
  assert.equal(model.byId.get('b').heartRate.value, 44)
  assert.equal(model.byId.get('b').status.level, 'danger')
  assert.equal(model.byId.get('a').lastMeasuredAt, at(1))
})

test('limits come from the resident settings row, otherwise the defaults', () => {
  const data = snapshot({
    people: [person('a', '가'), person('b', '나')],
    samples: newestFirst([reading('a', 'spo2', 94, 4), reading('b', 'spo2', 94, 4)]),
    settings: [{ participant_id: 'a', hr_low: 50, spo2_low: 95, battery_low: 20 }],
  })
  const model = buildModel(data, now)
  assert.equal(model.byId.get('a').spo2.level, 'danger')
  assert.equal(model.byId.get('a').thresholds.isDefault, false)
  assert.equal(model.byId.get('b').spo2.level, 'normal')
  assert.equal(model.byId.get('b').thresholds.isDefault, true)
})

test('a resident without a band is flagged but not given a health status', () => {
  const model = buildModel(snapshot({ people: [person('a', '가')] }), now)
  const resident = model.byId.get('a')
  assert.equal(resident.status.level, 'unknown')
  assert.deepEqual(resident.deviceIssues, ['기기 미연결'])
  assert.equal(resident.deviceLabel, '')
  assert.equal(resident.room, '')
  assert.deepEqual(resident.profile, { history: '', caution: '', medication: '', memo: '' })
  assert.equal(model.deviceIssueCount, 1)
})

test('a device non-wear signal places the resident in caution', () => {
  const model = buildModel(snapshot({
    people: [person('a', '가')],
    samples: newestFirst([reading('a', 'heart_rate', 70, 2), reading('a', 'spo2', 98, 6)]),
    devices: [{ device_id: 'band-a', gateway_id: 'windows-a', display_label: 'Band A' }],
    bindings: [{ device_id: 'band-a', participant_id: 'a', bound_at: at(5000) }],
    telemetry: [{ device_id: 'band-a', battery_percent: 10, battery_read_at: at(2) }],
    gatewayStatus: [{ device_id: 'band-a', heartbeat_at: at(30), csv_modified_at: at(31), eligible_count: 4, inserted_count: 0 }],
    wear: [{ device_id: 'band-a', wear_candidate: 'not_wearing', observed_at: at(1), source: 'xiaomi-fe95', subtype: 'x' }],
  }), now)
  const resident = model.byId.get('a')
  assert.equal(resident.status.level, 'caution')
  assert.equal(resident.status.nonWear, true)
  assert.equal(model.counts.caution, 1)
  assert.equal(resident.deviceLabel, 'Band A')
  assert.equal(resident.gateway.state, 'late')
  assert.deepEqual(resident.deviceIssues, ['배터리 부족', '미착용 신호', '수집 통신 지연'])
})

test('an empty snapshot gives an empty model', () => {
  const model = buildModel(snapshot(), 0)
  assert.deepEqual(model.counts, { total: 0, normal: 0, caution: 0, danger: 0, unknown: 0 })
  assert.equal(model.residents.length, 0)
  assert.equal(model.deviceIssueCount, 0)
})

test('a table that could not be read is not reported as a device fault', () => {
  const base = {
    people: [person('a', '가')],
    samples: newestFirst([reading('a', 'heart_rate', 70, 2), reading('a', 'spo2', 98, 6)]),
    devices: [{ device_id: 'band-a', gateway_id: 'windows-a', display_label: 'Band A' }],
    bindings: [{ device_id: 'band-a', participant_id: 'a', bound_at: at(5000) }],
  }
  const noGateway = buildModel(snapshot({ ...base, unavailable: ['carelink_gateway_status'] }), now).byId.get('a')
  assert.equal(noGateway.gateway.state, 'unknown')
  assert.deepEqual(noGateway.deviceIssues, [])
  const noBindings = buildModel(snapshot({ ...base, bindings: [], unavailable: ['carelink_device_bindings'] }), now)
  assert.deepEqual(noBindings.byId.get('a').deviceIssues, [])
  assert.equal(noBindings.byId.get('a').deviceText, '기기 정보 조회 불가')
  assert.equal(noBindings.deviceIssueCount, 0)
  // When the tables were read, a missing heartbeat is still worth flagging.
  assert.deepEqual(buildModel(snapshot(base), now).byId.get('a').deviceIssues, ['수집 통신 지연'])
})

test('a collector heartbeat a few seconds ahead of the browser clock is recent', () => {
  const model = buildModel(snapshot({
    people: [person('a', '가')],
    devices: [{ device_id: 'band-a', gateway_id: 'windows-a', display_label: 'Band A' }],
    bindings: [{ device_id: 'band-a', participant_id: 'a', bound_at: at(5000) }],
    gatewayStatus: [{ device_id: 'band-a', heartbeat_at: at(-0.1), csv_modified_at: at(0.5), eligible_count: 1, inserted_count: 1 }],
  }), now)
  assert.equal(model.byId.get('a').gateway.state, 'recent')
})

test('a resident without a name still lists and sorts', () => {
  const model = buildModel(snapshot({ people: [{ id: 'x', display_label: null, room_label: null, management_note: null }, person('a', '가')] }), now)
  assert.equal(model.byId.get('x').name, '이름 없음')
  assert.equal(model.names.get('x'), '이름 없음')
  assert.equal([...model.residents].sort(bySeverity).length, 2)
})

test('three distinct missed collection cycles require a current connection and binding', () => {
  const gateway = { device_id: 'band-a', heartbeat_at: at(0), csv_modified_at: at(0), hr_cycle_bound_at: at(60), hr_missed_cycles: 3 }
  const check = (patch = {}, minutes = 4, value = 74, wear = []) => buildModel(snapshot({
    people: [person('a', '가')],
    bindings: [{ device_id: 'band-a', participant_id: 'a', bound_at: at(60) }],
    gatewayStatus: [{ ...gateway, ...patch }],
    samples: [reading('a', 'heart_rate', value, minutes), reading('a', 'spo2', 98, 2)],
    wear,
  }), now).byId.get('a')
  assert.equal(check().wear.inferred, true)
  assert.equal(check().status.level, 'caution')
  assert.equal(check().status.nonWear, true)
  assert.equal(check().status.showVitalWarning, false)
  assert.equal(check({}, 4, 42).status.showVitalWarning, true)
  assert.equal(check({}, 4, 53).status.showVitalWarning, true)
  assert.equal(check({}, 40).status.nonWear, true)
  assert.equal(check({}, 1).status.nonWear, undefined)
  assert.equal(check({}, 4, 42).status.level, 'danger')
  assert.equal(check({ hr_missed_cycles: 2 }).wear.state, 'unknown')
  assert.equal(check({ heartbeat_at: at(5) }).wear.state, 'unknown')
  assert.equal(check({ csv_modified_at: at(5) }).wear.state, 'unknown')
  assert.equal(check({ hr_cycle_bound_at: at(80) }).wear.state, 'unknown')
  assert.equal(check({}, 1).wear.state, 'wearing')
  assert.equal(check({}, 1).status.level, 'normal')
  assert.equal(check({}, 1, 0).wear.state, 'unknown')
  assert.equal(check({}, 1, 130).status.level, 'danger')
  assert.equal(check({ heartbeat_at: at(5) }, 1).wear.state, 'unknown')
  assert.equal(check({ csv_modified_at: at(5) }, 1).wear.state, 'unknown')
  const removed = [{ device_id: 'band-a', wear_candidate: 'not_wearing', observed_at: at(1) }]
  assert.equal(check({}, 2, 74, removed).wear.state, 'not_wearing')
  assert.equal(check({}, 0, 74, removed).wear.state, 'wearing')
  assert.equal(check({}, 4, 74, [{ device_id: 'band-a', wear_candidate: 'wearing', observed_at: at(1) }]).wear.state, 'wearing')
})

test('wear distinguishes delayed uploads, lost connections and replayed history', () => {
  const check = (age, received, misses = 0, link = 1, patch = {}) => buildModel(snapshot({
    people: [person('a', '가')],
    bindings: [{ device_id: 'band-a', participant_id: 'a', bound_at: at(3000) }],
    gatewayStatus: [{ device_id: 'band-a', heartbeat_at: at(link), csv_modified_at: at(link),
      hr_cycle_bound_at: at(3000), hr_missed_cycles: misses, ...patch }],
    samples: [{ ...reading('a', 'heart_rate', 74, age), received_at: at(received) }],
  }), now).byId.get('a').wear
  assert.equal(check(4.74, 1.27).delayed, true)
  assert.equal(check(7, 3.6, 0, 3.6).state, 'wearing')
  assert.equal(check(1516, 1).state, 'unknown')
  assert.equal(check(8, 1).state, 'unknown')
  assert.equal(check(6, 5).state, 'unknown')
  assert.equal(check(6, 1, 0, 5).state, 'unknown')
  assert.equal(check(4, 1, 0, 1, { hr_cycle_bound_at: at(3010) }).state, 'unknown')
  assert.equal(check(4, 1, 2).state, 'unknown')
  assert.equal(check(7, 6, 4).state, 'not_wearing')
  assert.equal(check(1, 0, 3).state, 'wearing')
})

test('measurement delays use the device measurement time and clear on fresh data', () => {
  const check = (hr, oxygen, value = 75, bound = 100) => buildModel(snapshot({
    people: [person('a', '가')],
    bindings: [{device_id: 'band-a', participant_id: 'a', bound_at: at(bound)}],
    samples: [hr != null && { ...reading('a', 'heart_rate', value, hr), received_at: at(0) },
      oxygen != null && reading('a', 'spo2', 98, oxygen)].filter(Boolean),
  }), now)
  const status = (...args) => check(...args).residents[0].status
  assert.equal(status(4.99, 29.99).level, 'normal')
  assert.equal(check(5, 1).counts.caution, 1)
  assert.match(status(5, 1).reason, /심박수 측정 지연/)
  assert.match(status(1, 30).reason, /산소포화도 측정 지연/)
  assert.equal(status(40, 95).level, 'caution')
  assert.match(status(40, 95).reason, /심박수 측정 지연.*산소포화도 측정 지연/)
  assert.equal(status(1, 30, 135).level, 'danger')
  assert.match(status(1, 30, 135).reason, /산소포화도 측정 지연/)
  assert.equal(status(null, null, 75, 4).level, 'unknown')
  assert.equal(status(null, null, 75, 5).level, 'caution')
  assert.equal(status(1, 1).level, 'normal')
})
