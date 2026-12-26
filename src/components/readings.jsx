import { formatAgo, formatTime, unit } from '../lib/format.js'
import { STATUS } from '../lib/status.js'
import Icon from './Icon.jsx'

export function StatusBadge({ status }) {
  if (!status.nonWear) return <Badge level={status.level} />
  return (
    <span className="wear-status-group">
      {status.showVitalWarning && <Badge level={status.level} />}
      <Badge level="caution" label="미착용" />
    </span>
  )
}

function Badge({ level, label }) {
  return (
    <span className={`status-badge status-${level}`}>
      <span className="status-dot" aria-hidden="true" />
      {label || STATUS[level]?.label || '미확인'}
    </span>
  )
}

/** Small label for one vital reading: 정상, 낮음, 높음, 기준 근접, 측정 지연, 기록 없음. */
export function LevelChip({ result }) {
  return <span className={`level-chip level-${result.level}`}>{result.label}</span>
}

/** Latest value of one vital in a table cell. */
export function VitalCell({ result, now }) {
  if (result.level === 'none') return <span className="vital-cell is-empty">—</span>
  return (
    <span className={`vital-cell level-${result.level}`}>
      <span className="vital-number"><strong>{result.value}</strong><span className="unit">{unit(result.metric)}</span></span>
      {result.level !== 'normal' && <LevelChip result={result} />}
      <small>{formatAgo(result.measuredAt, now)}</small>
    </span>
  )
}

export function BatteryMeter({ battery, showTime = false }) {
  if (!battery.known) return <span className="battery-meter is-empty"><Icon name="battery" size={18} />미수신</span>
  const tone = !battery.fresh ? 'stale' : battery.low ? 'low' : 'ok'
  return (
    <span className={`battery-meter battery-${tone}`}>
      <span className="battery-bar" aria-hidden="true"><i style={{ width: Math.max(4, Math.min(100, battery.percent)) + '%' }} /></span>
      <strong>{battery.percent}%</strong>
      {!battery.fresh && <small>이전 기록</small>}
      {showTime && <small>{formatTime(battery.readAt)}</small>}
    </span>
  )
}

const wearText = { wearing: '착용 중', not_wearing: '미착용', unknown: '—' }

export function WearLabel({ wear, detailed = false }) {
  return (
    <span className={`wear-label wear-${wear.state}`}>
      <strong title={wear.reason || (wear.delayed ? '마지막 심박수 측정 ' + formatTime(wear.observedAt) : undefined)}>{wearText[wear.state]}</strong>
      {!detailed && wear.delayed && <small>심박수 기준 · {formatTime(wear.observedAt)}</small>}
      {!detailed && wear.state === 'unknown' && <small>{wear.reason || '신호 없음'}</small>}
      {detailed && <small>{wear.reason || (wear.delayed ? '마지막 심박수 측정 기준' : wear.fromHeartRate ? '최근 심박수 신호 기준' : wear.inferred ? '심박수 3회 연속 미수신 · 착용 및 연결 확인' : wear.fresh ? '밴드 착용 감지 신호' : wear.hasSignal ? '이전 신호 · 새 신호 대기' : '기기 착용 신호 미수신')}</small>}
      {detailed && wear.hasSignal && <small>{formatTime(wear.observedAt)}</small>}
    </span>
  )
}

export function GatewayInfo({ gateway }) {
  if (!gateway.row) return <span className="gateway-info is-empty">{gateway.state === 'unknown' ? '수집기 통신 정보 조회 불가' : '수집기 통신 기록 없음'}</span>
  const row = gateway.row
  return (
    <span className={`gateway-info gateway-${gateway.state}`}>
      <strong>{gateway.state === 'recent' ? '최근 업로드 통신 확인' : '최근 통신 없음 또는 시각 확인 필요'}</strong>
      <small>서버 수신: {formatTime(row.heartbeat_at)}</small>
      <small>CSV 갱신: {formatTime(row.csv_modified_at)}{gateway.csvStale ? ' · 이전 파일' : ''}</small>
      <small>신규 저장 {row.inserted_count}건 · 확인 {row.eligible_count}건</small>
    </span>
  )
}

export function EmptyState({ icon = 'info', title, children }) {
  return (
    <div className="empty-state">
      <Icon name={icon} size={28} />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  )
}
