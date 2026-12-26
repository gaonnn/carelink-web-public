// Everything in this file is fictional. With no Supabase configuration,
// the login page and demo modes use in-memory data in the browser.
// On a configured dev server, append ?demo to opt into this preview.
//   ?demo            최고관리자 (owner)
//   ?demo=monitor    전체 조회 관리자
//   ?demo=assigned   배정 거주인만 조회
//   ?demo=viewer     조회 전용 접속 코드
//   ?demo=empty      거주인 없음
//   ?demo=offline    조회 실패
//   ?demo=partial    기기 연결·수집 통신 표만 조회 실패
//   ?demo=stall      첫 조회 뒤 서버가 응답하지 않음
//   ?demo=login      로그인 화면 (아래 demoLogin 값으로 로그인)
//
// In the browser console, `carelinkDemo.pushAlert()` adds a new server alert so
// the popup and sound can be checked.
import { projectUrl } from '../cloudConfig.js'

/** Demo sign-in values. They exist only in this mock. */
export const demoLogin = Object.freeze({ email: 'owner@carelink.test', password: 'carelink-demo-only' })

const MINUTE = 60000
const OWNER_ID = 'demo-owner'
const OTHER_ADMIN_ID = 'demo-other-admin'

const people = [
  { id: 'participant-a1', display_label: '김하늘', room_label: '2층 201호', management_note: '[병력] 뇌병변 장애, 경련 병력(최근 발작 2년 전)\n[주의] 낙상 주의 · 식사 시 사레 주의\n[약물] 항경련제 1일 2회 (아침, 저녁)\n[메모] 보호자 면회 매주 토요일' },
  { id: 'participant-a2', display_label: '이도윤', room_label: '2층 202호', management_note: '[병력] 천식\n[주의] 야간 호흡 상태 확인\n[약물] 흡입기 필요 시 사용' },
  { id: 'participant-a3', display_label: '박서연', room_label: '2층 203호', management_note: '[주의] 활동 후 심박수가 오래 높게 유지되는 편' },
  { id: 'participant-a4', display_label: '최민준', room_label: '2층 204호', management_note: '' },
  { id: 'participant-a5', display_label: '정유나', room_label: '3층 301호', management_note: '밴드 충전은 저녁 식사 시간에 합니다.' },
  { id: 'participant-a6', display_label: '강지호', room_label: '3층 302호', management_note: '[주의] 밴드를 자주 벗음 · 착용 여부 수시 확인' },
  { id: 'participant-a7', display_label: '윤서아', room_label: '3층 303호', management_note: '' },
  { id: 'participant-a8', display_label: '한지우', room_label: '3층 304호', management_note: '[병력] 서맥 경향\n[약물] 없음' },
  { id: 'participant-a9', display_label: '오예린', room_label: '', management_note: '' },
]

// What each made-up resident's readings look like.
const profiles = {
  'participant-a1': { hr: 76, spo2: 97, battery: 82, wear: 'wearing' },
  'participant-a2': { hr: 92, spo2: 89, battery: 64, wear: 'wearing', spo2Drop: true },
  'participant-a3': { hr: 126, spo2: 96, battery: 71, wear: 'wearing' },
  'participant-a4': { hr: 68, spo2: 93, battery: 55, wear: 'wearing' },
  'participant-a5': { hr: 81, spo2: 98, battery: 14, wear: 'wearing' },
  'participant-a6': { hr: 72, spo2: 96, battery: 47, wear: 'not_wearing', staleMinutes: 190, gatewayLateMinutes: 42 },
  'participant-a7': null, // no band linked
  'participant-a8': { hr: 46, spo2: 96, battery: 90, wear: 'wearing' },
  // Heart rate is current but the last oxygen reading is hours old.
  'participant-a9': { hr: 88, spo2: 99, battery: 100, wear: 'wearing', spo2StaleMinutes: 150 },
}

const deviceOf = id => 'band-' + id.slice(-2) + '0c81f2aa'
const started = Date.now()

function noise(seed) {
  // Small deterministic pseudo-random value in [-1, 1] so charts stay stable between polls.
  const value = Math.sin(seed * 12.9898) * 43758.5453
  return (value - Math.floor(value)) * 2 - 1
}

function measurements(person, metric, now) {
  const profile = profiles[person.id]
  if (!profile) return []
  const step = (metric === 'heart_rate' ? 3 : 20) * MINUTE
  const behind = (profile.staleMinutes || 0) + (metric === 'spo2' ? profile.spo2StaleMinutes || 0 : 0)
  const end = Math.floor((now - behind * MINUTE) / step) * step
  const count = metric === 'heart_rate' ? 480 : 72
  const base = metric === 'heart_rate' ? profile.hr : profile.spo2
  const index = people.indexOf(person) + 1
  const rows = []
  for (let i = 0; i < count; i++) {
    const time = end - i * step
    const slot = time / step
    const daily = metric === 'heart_rate' ? Math.sin((time / 3600000) * (Math.PI / 12) + index) * 6 : 0
    const wobble = noise(slot * (index + 3)) * (metric === 'heart_rate' ? 5 : 1)
    // The oxygen dip of this made-up resident only covers the last two hours.
    const settled = metric === 'spo2' && profile.spo2Drop && i > 5 ? 6 : 0
    const value = Math.round(Math.min(metric === 'spo2' ? 100 : 220, Math.max(30, base + settled + daily * (i === 0 ? 0 : 1) + (i === 0 ? 0 : wobble))))
    rows.push({
      id: `${person.id}-${metric}-${slot}`,
      user_id: person.id,
      device_id: deviceOf(person.id),
      metric,
      value,
      measured_at: new Date(time).toISOString(),
      received_at: new Date(time + 55000).toISOString(),
      source: 'xiaomi-fe95-stored',
      validation: 'candidate',
    })
  }
  return rows
}

function createState(mode) {
  const visible = mode === 'empty' ? [] : mode === 'assigned' ? people.slice(0, 2) : people
  return {
    mode,
    people: visible.map(person => ({ ...person })),
    settings: visible.map((person, index) => ({
      participant_id: person.id,
      // The last resident's settings belong to another administrator: read-only here.
      admin_user_id: index === visible.length - 1 && visible.length > 2 ? OTHER_ADMIN_ID : OWNER_ID,
      recipient_email: 'owner@carelink.test',
      recipient_emails: ['owner@carelink.test'],
      repeat_minutes: 10,
      hr_low: 50, hr_high: 120,
      spo2_low: person.id === 'participant-a4' ? 92 : 90 + (index % 2) * 2,
      battery_low: 20,
      wear_alert_requested: index % 3 === 0,
      updated_at: new Date(started - index * 3600000).toISOString(),
    })),
    admins: [
      { email: 'owner@carelink.test', role: 'owner' },
      { email: 'nurse@carelink.test', role: 'monitor' },
    ],
    codes: [
      { id: 'code-1', label: '연구 시연용', participant_count: visible.length, created_at: new Date(started - 5 * 3600000).toISOString(), expires_at: new Date(started + 19 * 3600000).toISOString(), revoked_at: null },
      { id: 'code-2', label: '지난 주 점검', participant_count: 6, created_at: new Date(started - 9 * 86400000).toISOString(), expires_at: new Date(started - 8 * 86400000).toISOString(), revoked_at: null },
    ],
    extraAlerts: [],
  }
}

function alertsFor(state, now) {
  const has = id => state.people.some(person => person.id === id)
  const at = minutes => new Date(now - minutes * MINUTE).toISOString()
  const rows = [
    { id: 'alert-9', participant_id: 'participant-a2', metric: 'spo2', title: '산소포화도 하한 미만', message: '산소포화도 89% (기준 92% 미만). 연구용 후보 기록입니다.', status: 'active', created_at: at(2) },
    { id: 'alert-8', participant_id: 'participant-a8', metric: 'heart_rate', title: '심박수 하한 미만', message: '심박수 46 bpm (기준 50 bpm 미만). 연구용 후보 기록입니다.', status: 'active', created_at: at(14) },
    { id: 'alert-7', participant_id: 'participant-a5', metric: 'battery', title: '배터리 부족', message: '밴드 배터리 14% (기준 20% 이하).', status: 'sent', created_at: at(38) },
    { id: 'alert-6', participant_id: 'participant-a6', metric: 'wear_suspected', title: '미착용 신호', message: '기기에서 미착용 신호가 수신되었습니다.', status: 'active', created_at: at(185) },
    { id: 'alert-5', participant_id: 'participant-a6', metric: 'collection', title: '수집 통신 지연', message: '수집 노트북의 업로드 통신이 30분 이상 없습니다.', status: 'active', created_at: at(160) },
    { id: 'alert-4', participant_id: 'participant-a2', metric: 'spo2', title: '산소포화도 하한 미만', message: '산소포화도 90% (기준 92% 미만). 연구용 후보 기록입니다.', status: 'resolved', created_at: at(26 * 60) },
    { id: 'alert-3', participant_id: 'participant-a1', metric: 'battery', title: '배터리 부족', message: '밴드 배터리 18% (기준 20% 이하).', status: 'resolved', created_at: at(31 * 60) },
    { id: 'alert-2', participant_id: 'participant-a8', metric: 'heart_rate', title: '심박수 하한 미만', message: '심박수 48 bpm (기준 50 bpm 미만). 연구용 후보 기록입니다.', status: 'resolved', created_at: at(3 * 1440 + 200) },
    { id: 'alert-1', participant_id: 'participant-a3', metric: 'temperature', title: '체온 (표시하지 않음)', message: '이전 버전의 체온 알림', status: 'resolved', created_at: at(6 * 1440) },
  ]
  return [...state.extraAlerts, ...rows].filter(row => has(row.participant_id))
}

function tables(state, now) {
  const linked = state.people.filter(person => profiles[person.id])
  return {
    carelink_participants: state.people,
    carelink_devices: linked.map(person => ({ device_id: deviceOf(person.id), gateway_id: 'windows-' + deviceOf(person.id).slice(5), display_label: 'Xiaomi Smart Band ' + deviceOf(person.id).slice(5, 9).toUpperCase() })),
    carelink_device_bindings: linked.map((person, index) => ({ device_id: deviceOf(person.id), participant_id: person.id, bound_at: new Date(started - (20 + index) * 86400000).toISOString() })),
    carelink_alerts: alertsFor(state, now),
    carelink_gateway_status: linked.map(person => {
      const late = (profiles[person.id].gatewayLateMinutes || 0) * MINUTE
      return { device_id: deviceOf(person.id), heartbeat_at: new Date(now - late - 20000).toISOString(), csv_modified_at: new Date(now - late - 45000).toISOString(), eligible_count: 12, inserted_count: late ? 0 : 3 }
    }),
    carelink_device_telemetry: linked.map(person => ({ device_id: deviceOf(person.id), battery_percent: profiles[person.id].battery, battery_read_at: new Date(now - (profiles[person.id].gatewayLateMinutes || 1) * MINUTE).toISOString() })),
    carelink_wear_observations: linked.map(person => ({ device_id: deviceOf(person.id), wear_candidate: profiles[person.id].wear, observed_at: new Date(now - 40000).toISOString(), source: 'xiaomi-fe95', subtype: 'demo' })),
    carelink_alert_settings: state.settings,
  }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const session = () => ({ access_token: 'demo-access-token', refresh_token: 'demo-refresh-token', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: OWNER_ID, email: demoLogin.email } })

function manage(state, body) {
  const owner = state.mode !== 'monitor' && state.mode !== 'assigned'
  if (body.p_action === 'status') return json({ can_manage: owner, is_monitor: owner || state.mode === 'monitor' })
  if (!owner) return json({ message: 'MANAGEMENT_FORBIDDEN' }, 403)
  if (body.p_action === 'grant') {
    if (!/@carelink\.test$/.test(body.p_email)) return json({ message: 'CONFIRMED_ACCOUNT_NOT_FOUND' }, 400)
    if (!state.admins.some(admin => admin.email === body.p_email)) state.admins.push({ email: body.p_email, role: 'monitor' })
  }
  if (body.p_action === 'revoke') state.admins = state.admins.filter(admin => admin.email !== body.p_email || admin.role === 'owner')
  if (body.p_action === 'profile') {
    const person = state.people.find(item => item.id === body.p_participant_id)
    if (!person) return json({ message: 'PARTICIPANT_NOT_FOUND' }, 400)
    if (!body.p_name || body.p_name.length > 80 || body.p_room.length > 80 || body.p_note.length > 500) return json({ message: 'INVALID_PROFILE' }, 400)
    Object.assign(person, { display_label: body.p_name, room_label: body.p_room, management_note: body.p_note })
    return json({ ok: true })
  }
  return json({ admins: state.admins })
}

function shareManage(state, body) {
  let created
  if (body.p_action === 'create') {
    created = 'CL-DEMO-' + Math.random().toString(36).slice(2, 10).toUpperCase()
    state.codes.unshift({ id: 'code-' + Date.now(), label: body.p_label, participant_count: state.people.length, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + body.p_hours * 3600000).toISOString(), revoked_at: null })
  }
  if (body.p_action === 'revoke') {
    const code = state.codes.find(item => item.id === body.p_id)
    if (code) code.revoked_at = new Date().toISOString()
  }
  return json({ codes: state.codes, ...(created && { new_code: created }) })
}

function shareSnapshot(state, now, presentation = false) {
  const all = tables(state, now)
  // Read-only codes get pseudonyms and no room, note or e-mail.
  const alias = new Map(state.people.map((person, index) => [person.id, '거주인 ' + String.fromCharCode(65 + index)]))
  return json({
    authorized: true,
    ...(presentation && { remaining_ms: started + 19 * 3600000 - now }),
    expires_at: new Date(started + 19 * 3600000).toISOString(),
    people: state.people.map(person => ({ id: person.id, display_label: alias.get(person.id), room_label: null, management_note: null })),
    samples: state.people.flatMap(person => [...measurements(person, 'heart_rate', now), ...measurements(person, 'spo2', now)]).sort((a, b) => Date.parse(b.measured_at) - Date.parse(a.measured_at)),
    devices: all.carelink_devices,
    bindings: all.carelink_device_bindings,
    alerts: all.carelink_alerts.filter(row => row.metric !== 'temperature'),
    gatewayStatus: all.carelink_gateway_status,
    telemetry: all.carelink_device_telemetry,
    wear: all.carelink_wear_observations,
    settings: state.settings.map(row => ({ participant_id: row.participant_id, repeat_minutes: row.repeat_minutes, hr_low: row.hr_low, hr_high: row.hr_high, spo2_low: row.spo2_low, battery_low: row.battery_low, wear_alert_requested: row.wear_alert_requested })),
    management: null,
    unavailable: [],
  })
}

function route(state, url, init) {
  const now = Date.now()
  const path = url.pathname
  const body = init.body ? JSON.parse(init.body) : {}
  if (path === '/auth/v1/token') {
    if (url.searchParams.get('grant_type') === 'password' && (body.email !== demoLogin.email || body.password !== demoLogin.password)) return json({ error_code: 'invalid_credentials' }, 400)
    return json(session())
  }
  if (path.startsWith('/auth/v1/')) return json({})
  if (path === '/rest/v1/rpc/carelink_live_view') return shareSnapshot(state, now, true)
  if (path === '/rest/v1/rpc/carelink_share_snapshot') return body.p_code === 'CL-DEMO' ? shareSnapshot(state, now) : json({ authorized: false })
  if (state.mode === 'offline') return json({ message: 'demo offline' }, 503)
  if (state.mode === 'partial' && (path === '/rest/v1/carelink_device_bindings' || path === '/rest/v1/carelink_gateway_status')) return json({ message: 'demo: table unavailable' }, 500)
  if (path === '/rest/v1/rpc/carelink_manage') return manage(state, body)
  if (path === '/rest/v1/rpc/carelink_share_manage') return shareManage(state, body)
  if (path === '/rest/v1/band_measurements') {
    const person = state.people.find(item => 'eq.' + item.id === url.searchParams.get('user_id'))
    return json(person ? measurements(person, url.searchParams.get('metric').slice(3), now) : [])
  }
  if (path === '/rest/v1/carelink_alert_settings' && init.method === 'PATCH') {
    const row = state.settings.find(item => 'eq.' + item.participant_id === url.searchParams.get('participant_id'))
    if (!row || row.admin_user_id !== OWNER_ID) return json([])
    Object.assign(row, body, { recipient_email: body.recipient_emails?.[0] || row.recipient_email, updated_at: new Date().toISOString() })
    return json([row])
  }
  const rows = tables(state, now)[path.replace('/rest/v1/', '')]
  return rows ? json(rows) : json({ message: 'demo: unknown path ' + path }, 404)
}

/**
 * Replace `fetch` for the CareLink server address with fictional answers.
 * Returns the session to start with, or null to show the sign-in screen.
 */
export function installMockBackend(mode) {
  const state = createState(mode || 'owner')
  const realFetch = window.fetch.bind(window)
  window.fetch = async (input, init = {}) => {
    const address = typeof input === 'string' ? input : input.url
    if (!address.startsWith(projectUrl + '/')) return realFetch(input, init)
    await new Promise(resolve => setTimeout(resolve, 150))
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const url = new URL(address)
    if (state.mode === 'stall' && url.pathname === '/rest/v1/carelink_participants') {
      state.polls = (state.polls || 0) + 1
      // After a few good polls the made-up server stops answering until the request is given up.
      if (state.polls > 3) return new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
    }
    return route(state, url, init)
  }
  window.carelinkDemo = {
    /** Add a new server alert for the first made-up resident. */
    pushAlert(metric = 'spo2') {
      const person = state.people[0]
      if (!person) return
      state.extraAlerts.unshift({ id: 'alert-live-' + Date.now(), participant_id: person.id, metric, title: metric === 'spo2' ? '산소포화도 하한 미만' : '알림', message: '시연용으로 추가한 알림입니다. 실제 측정값이 아닙니다.', status: 'active', created_at: new Date().toISOString() })
    },
  }
  if (state.mode === 'login') return null
  if (state.mode === 'viewer') return { viewerCode: 'CL-DEMO' }
  return session()
}
