import { displayAlertTitle } from '../lib/format.js'
import { useMemo, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { EmptyState } from '../components/readings.jsx'
import { ALERT_LIMIT } from '../api.js'
import { alertMetricLabels, alertStatusName, dayKeyOf, formatAgo, formatDay, formatShortClock } from '../lib/format.js'
import { CRITICAL_ALERT_METRICS } from '../lib/status.js'

const kinds = [
  { id: 'all', label: '전체 유형' },
  { id: 'vital', label: '생체신호 (심박수·산소포화도)' },
  { id: 'device', label: '기기·수집 (배터리·미착용·통신)' },
]
const periods = [
  { id: 'all', label: '전체 기간' },
  { id: 'today', label: '오늘' },
  { id: 'week', label: '최근 7일' },
]

/** Log of alerts the server stored when a reading crossed a limit. */
export default function AlertsPage({ alerts, capped, names, now, ready, unavailable, onOpenResident }) {
  const [chosen, setResident] = useState('all')
  const [kind, setKind] = useState('all')
  const [period, setPeriod] = useState('all')
  const today = dayKeyOf(new Date(now).toISOString())
  const residentOptions = useMemo(() => [...new Set(alerts.map(alert => alert.participant_id))].map(id => ({ id, name: names.get(id) || '담당 거주인' })).sort((a, b) => a.name.localeCompare(b.name, 'ko')), [alerts, names])
  // A resident can drop out of the loaded alerts; the filter then falls back to everyone.
  const resident = residentOptions.some(option => option.id === chosen) ? chosen : 'all'

  const shown = useMemo(() => alerts.filter(alert => {
    const vital = CRITICAL_ALERT_METRICS.has(alert.metric)
    if (resident !== 'all' && alert.participant_id !== resident) return false
    if (kind === 'vital' && !vital) return false
    if (kind === 'device' && vital) return false
    if (period === 'today' && dayKeyOf(alert.created_at) !== today) return false
    if (period === 'week' && !(Date.parse(alert.created_at) >= now - 7 * 86400000)) return false
    return true
  }), [alerts, resident, kind, period, today, now])

  const groups = useMemo(() => {
    const byDay = new Map()
    for (const alert of shown) {
      const key = dayKeyOf(alert.created_at) || '시각 미상'
      if (!byDay.has(key)) byDay.set(key, [])
      byDay.get(key).push(alert)
    }
    return [...byDay.entries()]
  }, [shown])

  const stats = [
    // Only the newest alerts are loaded; when that list was cut, older ones may exist.
    { label: capped ? '최근 알림' : '저장된 알림', value: capped ? alerts.length + '+' : alerts.length, tone: 'blue' },
    { label: '오늘', value: alerts.filter(alert => dayKeyOf(alert.created_at) === today).length, tone: 'green' },
    { label: '생체신호', value: alerts.filter(alert => CRITICAL_ALERT_METRICS.has(alert.metric)).length, tone: 'red' },
    { label: '기기·수집', value: alerts.filter(alert => !CRITICAL_ALERT_METRICS.has(alert.metric)).length, tone: 'yellow' },
  ]

  if (unavailable) {
    return <section className="panel"><EmptyState icon="alert" title="알림 기록을 조회할 수 없습니다">이 계정의 권한 또는 네트워크를 확인해 주세요.</EmptyState></section>
  }

  return (
    <>
      <section className="stat-strip" aria-label="알림 요약">
        {stats.map(stat => (
          <div key={stat.label} className={'stat-chip tone-' + stat.tone}><span>{stat.label}</span><strong>{ready ? <>{stat.value}<small>건</small></> : '—'}</strong></div>
        ))}
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>알림 로그</h2>
            <p className="note">생체신호가 기준을 벗어나거나 기기에 문제가 있을 때 서버가 저장한 알림입니다. 최근 {ALERT_LIMIT}건까지 표시하며, 위 숫자도 그 범위 안에서 센 값입니다.</p>
          </div>
          <div className="panel-tools">
            <select className="input" aria-label="거주인 선택" value={resident} onChange={event => setResident(event.target.value)}>
              <option value="all">전체 거주인</option>
              {residentOptions.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
            <select className="input" aria-label="알림 유형" value={kind} onChange={event => setKind(event.target.value)}>
              {kinds.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
            <select className="input" aria-label="기간" value={period} onChange={event => setPeriod(event.target.value)}>
              {periods.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </div>
        </div>

        {groups.map(([key, items]) => (
          <div className="alert-day" key={key}>
            <h3>{key === '시각 미상' ? key : formatDay(items[0].created_at)}<span className="count">{items.length}</span></h3>
            <ul className="alert-list">
              {items.map(alert => {
                const vital = CRITICAL_ALERT_METRICS.has(alert.metric)
                return (
                  <li key={alert.id} className={'alert-item ' + (vital ? 'alert-critical' : 'alert-device')}>
                    <span className="alert-mark" aria-hidden="true"><Icon name={vital ? 'activity' : 'watch'} size={18} /></span>
                    <div className="alert-body">
                      <div className="alert-title">
                        <button type="button" className="resident-name" onClick={() => onOpenResident(alert.participant_id)}>{names.get(alert.participant_id) || '담당 거주인'}</button>
                        <span className="tag">{alertMetricLabels[alert.metric] || alert.metric || '알림'}</span>
                      </div>
                      <strong>{displayAlertTitle(alert)}</strong>
                      <p>{alert.message}</p>
                    </div>
                    <div className="alert-meta">
                      <time dateTime={alert.created_at}>{formatShortClock(alert.created_at)}</time>
                      <small>{formatAgo(alert.created_at, now)}</small>
                      <span className="tag">{alertStatusName(alert.status)}</span>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}

        {ready && !alerts.length && <EmptyState icon="bell" title="저장된 알림이 없습니다">생체신호가 기준을 벗어나면 이곳에 기록이 남습니다.</EmptyState>}
        {ready && alerts.length > 0 && !shown.length && <EmptyState icon="search" title="조건에 맞는 알림이 없습니다">필터를 바꿔 보세요.</EmptyState>}
        {!ready && <EmptyState icon="clock" title="기록 조회 중…" />}
        <p className="note">알림은 서버가 저장한 연구용 기록입니다. 현재 상태는 대시보드에서 따로 확인하세요. 응급 경보로 사용하지 않습니다.</p>
      </section>
    </>
  )
}
