// Shared display formatters. All times are shown in Korea Standard Time.
const zone = 'Asia/Seoul'
const dateTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeStyle: 'medium', timeZone: zone })
const shortDateTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeStyle: 'short', timeZone: zone })
const clock = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: zone })
const shortClock = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone })
const shortDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeZone: zone })
const day = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', timeZone: zone })
const dayKey = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone })

export const isTime = value => Boolean(value) && Number.isFinite(Date.parse(value))
const format = formatter => value => (isTime(value) ? formatter.format(new Date(value)) : '—')

export const formatTime = format(dateTime)
export const formatShortTime = format(shortDateTime)
export const formatClock = format(clock)
export const formatShortClock = format(shortClock)
export const formatDate = format(shortDate)
export const formatDay = format(day)
/** Calendar day in KST as YYYY-MM-DD, used to group and compare dates. */
export const dayKeyOf = value => (isTime(value) ? dayKey.format(new Date(value)) : '')

export function formatAgo(value, now) {
  if (!isTime(value) || !Number.isFinite(now)) return '—'
  const minutes = Math.floor((now - Date.parse(value)) / 60000)
  if (minutes < 1) return '방금 전'
  if (minutes < 60) return `${minutes}분 전`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}시간 전`
  return `${Math.floor(hours / 24)}일 전`
}

export const metricName = metric => ({ heart_rate: '심박수', spo2: '산소포화도' }[metric] || metric)
export const unit = metric => ({ heart_rate: 'bpm', spo2: '%' }[metric] || '')
export const metricColor = Object.freeze({ heart_rate: '#e0526e', spo2: '#2f86e8' })
export const sourceName = source =>
  ({ 'xiaomi-fe95-stored': 'BLE 직접 수집', mi_fitness_cloud: 'Mi Fitness Cloud', ble: 'BLE', health: 'Health', manual: '수동 입력' }[source] || source || '미상')
export const validationName = status =>
  ({ candidate: '검증 전 후보', screen_compared: '화면 대조', clinical_verified: '임상 검증' }[status] || status || '미확인')

export const alertMetricLabels = Object.freeze({ heart_rate: '심박수 하한', spo2: '산소포화도 하한', battery: '배터리 부족', wear_suspected: '미착용 신호', collection: '수집 통신 지연' })
export const alertMetricName = metric => alertMetricLabels[metric] || metric || '알림'
export const alertStatusName = status =>
  ({ active: '발생', open: '발생', acknowledged: '확인됨', resolved: '해소됨', sent: '발송됨', pending: '대기' }[status] || status || '—')

export function displayAlertTitle(row) {
  return row.metric === 'wear_suspected' ? '미착용' : row.title
}
