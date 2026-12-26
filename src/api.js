// All calls to the CareLink Supabase project. Row-level security on the server
// decides what each signed-in account may read or change.
import { projectUrl, publishableKey } from './cloudConfig.js'

/** The wearable decides when it measures; this is only how often the site asks the server. */
export const REFRESH_MS = 5000
/** How many rows are asked for: per resident and metric, and for the alert log. */
export const SAMPLE_LIMIT = 500
export const ALERT_LIMIT = 100

export async function request(path, { token, body, signal } = {}) {
  const response = await fetch(projectUrl + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    signal,
    headers: {
      apikey: publishableKey,
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = new Error('HTTP ' + response.status)
    error.status = response.status
    if (path.startsWith('/auth/')) {
      const detail = await response.json().catch(() => ({}))
      error.authCode = detail.error_code || detail.code
    }
    throw error
  }
  return response.json()
}

const table = (name, params, opts) => request('/rest/v1/' + name + '?' + new URLSearchParams(params), opts)

export const empty = () => ({
  people: [], samples: [], devices: [], bindings: [], alerts: [], gatewayStatus: [], telemetry: [], wear: [], settings: [], management: null, unavailable: [],
  /** True when the alert list was cut at ALERT_LIMIT, so older alerts may exist. */
  alertsCapped: false,
})

export const signIn = (email, password) => request('/auth/v1/token?grant_type=password', { body: { email, password } })
export const refreshSession = (refreshToken, signal) => request('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: refreshToken }, signal })
export function signOut(token) {
  return fetch(projectUrl + '/auth/v1/logout?scope=local', { method: 'POST', headers: { apikey: publishableKey, Authorization: 'Bearer ' + token } }).catch(() => {})
}

const manageErrors = {
  CONFIRMED_ACCOUNT_NOT_FOUND: 'Supabase에 등록되고 이메일 인증이 완료된 계정만 추가할 수 있습니다.',
  OWNER_PROTECTED: '최고관리자 권한은 회수할 수 없습니다.',
  GATEWAY_ACCOUNT_PROTECTED: '수집 전용 계정은 관리자로 등록할 수 없습니다.',
  MANAGEMENT_FORBIDDEN: '최고관리자만 변경할 수 있습니다.',
  INVALID_PROFILE: '이름과 입력 길이를 확인해 주세요.',
  PARTICIPANT_NOT_FOUND: '거주인 정보가 없습니다.',
}

/** Owner-only management RPC: status, list, grant, revoke, profile. */
export async function manage(token, body, signal) {
  const response = await fetch(projectUrl + '/rest/v1/rpc/carelink_manage', {
    method: 'POST',
    cache: 'no-store',
    signal,
    headers: { apikey: publishableKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await response.json()
  if (!response.ok) throw Error(manageErrors[result?.message] || '처리 실패: 권한 또는 네트워크를 확인해 주세요.')
  return result
}

const newestFirst = (a, b) => Date.parse(b.measured_at) - Date.parse(a.measured_at)

export async function snapshot(token, signal) {
  const opts = { token, signal }
  const people = await table('carelink_participants', { select: 'id,display_label,room_label,management_note', order: 'display_label.asc' }, opts)
  const unavailable = []
  async function optional(name, params) {
    try {
      return await table(name, params, opts)
    } catch (error) {
      if (signal.aborted || error.status === 401) throw error
      unavailable.push(name)
      return []
    }
  }
  const [devices, bindings, alerts, gatewayStatus, telemetry, wear, settings, management] = await Promise.all([
    optional('carelink_devices', { select: 'device_id,gateway_id,display_label' }),
    optional('carelink_device_bindings', { select: 'device_id,participant_id,bound_at' }),
    optional('carelink_alerts', { select: 'id,participant_id,metric,title,message,status,created_at', order: 'created_at.desc', limit: String(ALERT_LIMIT) }),
    optional('carelink_gateway_status', { select: 'device_id,heartbeat_at,csv_modified_at,eligible_count,inserted_count,hr_missed_cycles,hr_cycle_bound_at' }),
    optional('carelink_device_telemetry', { select: 'device_id,battery_percent,battery_read_at' }),
    optional('carelink_wear_observations', { select: 'device_id,wear_candidate,observed_at,source,subtype' }),
    optional('carelink_alert_settings', { select: 'participant_id,admin_user_id,recipient_email,recipient_emails,repeat_minutes,hr_low,hr_high,spo2_low,battery_low,wear_alert_requested,updated_at' }),
    manage(token, { p_action: 'status' }, signal).catch(() => null),
  ])
  const samples = []
  for (let i = 0; i < people.length; i += 5) {
    await Promise.all(people.slice(i, i + 5).map(async person => {
      const common = { select: 'id,user_id,device_id,metric,value,measured_at,received_at,source,validation', user_id: 'eq.' + person.id, order: 'measured_at.desc,id.desc', limit: String(SAMPLE_LIMIT) }
      const [hr, spo2] = await Promise.all([
        table('band_measurements', { ...common, metric: 'eq.heart_rate' }, opts),
        table('band_measurements', { ...common, metric: 'eq.spo2' }, opts),
      ])
      samples.push(...hr, ...spo2)
    }))
  }
  return {
    people, devices, bindings,
    samples: samples.sort(newestFirst),
    // The band does not measure temperature; legacy temperature alerts are not shown.
    alerts: alerts.filter(a => a.metric !== 'temperature'),
    alertsCapped: alerts.length >= ALERT_LIMIT,
    gatewayStatus, telemetry, wear, settings, management,
    unavailable: [...new Set(unavailable)],
  }
}

async function shareRpc(name, body, token, signal) {
  const response = await fetch(projectUrl + '/rest/v1/rpc/' + name, {
    method: 'POST',
    cache: 'no-store',
    signal,
    headers: { apikey: publishableKey, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    const error = new Error(data.message === 'ACTIVE_CODE_LIMIT' ? '활성 접속 코드는 최대 20개입니다.' : '요청 실패: 접근 권한과 네트워크를 확인하세요.')
    error.status = response.status
    throw error
  }
  return response.json()
}

/** Privacy-filtered snapshot for a read-only access code. */
export async function shareSnapshot(code, signal) {
  const result = await shareRpc('carelink_share_snapshot', { p_code: code }, null, signal)
  if (result?.authorized !== true) {
    const error = new Error('접속 코드가 올바르지 않거나 만료·폐기되었습니다.')
    error.status = 401
    throw error
  }
  // Keep every list an array even if the server omits one or sends null, and
  // keep the newest measurement first as the screens expect.
  const base = empty()
  const lists = Object.fromEntries(Object.keys(base).filter(key => Array.isArray(base[key])).map(key => [key, Array.isArray(result[key]) ? result[key] : []]))
  return { ...base, ...result, ...lists, samples: [...lists.samples].sort(newestFirst), alertsCapped: lists.alerts.length >= ALERT_LIMIT }
}

export const shareManage = (body, token, signal) => shareRpc('carelink_share_manage', body, token, signal)

const settingsErrors = {
  RECIPIENT_NOT_APPROVED_ADMIN: '등록 및 인증된 관리자 이메일만 추가할 수 있습니다.',
  INVALID_EMAIL: '이메일 형식을 확인하세요.',
  INVALID_RECIPIENT_COUNT: '이메일은 1~10개 입력하세요.',
}

export async function saveAlertSettings(token, participantId, patch) {
  const params = new URLSearchParams({ participant_id: 'eq.' + participantId })
  const response = await fetch(projectUrl + '/rest/v1/carelink_alert_settings?' + params, {
    method: 'PATCH',
    headers: { apikey: publishableKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(patch),
  })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw Error(settingsErrors[result.message] || '저장 실패: 권한 또는 네트워크를 확인하세요.')
  }
  const rows = await response.json()
  if (rows.length !== 1) throw Error('저장 실패: 이 설정을 변경할 권한이 없습니다.')
  return rows[0]
}
