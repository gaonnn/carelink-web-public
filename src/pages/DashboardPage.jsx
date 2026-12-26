import { useMemo, useState } from 'react'
import Avatar from '../components/Avatar.jsx'
import Icon from '../components/Icon.jsx'
import { BatteryMeter, EmptyState, StatusBadge, VitalCell, WearLabel } from '../components/readings.jsx'
import { StatusLegend } from '../components/records.jsx'
import { formatAgo } from '../lib/format.js'
import { bySeverity } from '../lib/model.js'

const filters = [
  { id: 'all', label: '전체' },
  { id: 'danger', label: '확인 필요' },
  { id: 'caution', label: '주의' },
  { id: 'normal', label: '정상' },
  { id: 'unknown', label: '미확인' },
]

/** Status board plus the resident list with each person's latest vitals. */
export default function DashboardPage({ model, now, ready, isViewer, onOpen }) {
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const { counts } = model
  const rows = useMemo(() => {
    const text = query.trim()
    return model.residents
      .filter(resident => (filter === 'all' || resident.status.level === filter) && (!text || resident.name.includes(text) || resident.room.includes(text)))
      .sort(bySeverity)
  }, [model, filter, query])

  const cards = [
    { id: 'all', label: '전체', value: counts.total, tone: 'blue', hint: counts.unknown ? `측정 미확인 ${counts.unknown}명 포함` : '모니터링 대상' },
    { id: 'normal', label: '정상', value: counts.normal, tone: 'green', hint: '최근 측정값이 기준 안' },
    { id: 'caution', label: '주의', value: counts.caution, tone: 'yellow', hint: '기준 근접 · 측정 지연 · 미착용' },
    { id: 'danger', label: '위험', value: counts.danger, tone: 'red', hint: '범위 이탈 · 최근 서버 알림' },
  ]

  return (
    <>
      <section className="summary-grid" aria-label="전체 현황">
        {cards.map(card => (
          <button type="button" key={card.id} className={`summary-card tone-${card.tone}${filter === card.id ? ' selected' : ''}`} aria-pressed={filter === card.id} onClick={() => setFilter(card.id)}>
            <span className="summary-label">{card.label}</span>
            <strong>{ready ? <>{card.value}<small>명</small></> : '—'}</strong>
            <span className="summary-hint">{card.hint}</span>
          </button>
        ))}
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>거주인 목록 <span className="divider">/</span> 실시간 상태</h2>
            <p className="note">{isViewer ? '이름을 누르면 생체신호 추이와 측정 기록을 볼 수 있습니다.' : '이름을 누르면 생체신호 추이, 측정 기록, 병력·주의사항을 볼 수 있습니다.'}{model.deviceIssueCount > 0 && <> · <strong className="text-caution">기기 점검 필요 {model.deviceIssueCount}명</strong></>}</p>
          </div>
          <div className="panel-tools">
            <div className="segmented" role="group" aria-label="상태 필터">
              {filters.map(item => (
                <button type="button" key={item.id} className={filter === item.id ? 'active' : ''} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                  {item.label}
                  {item.id !== 'all' && ready && <span className="count">{counts[item.id]}</span>}
                </button>
              ))}
            </div>
            <label className="search-field">
              <Icon name="search" size={18} />
              <input type="search" aria-label="거주인 이름 또는 호실 검색" placeholder="이름·호실 검색" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
          </div>
        </div>

        <div className="table-scroll">
          <table className="resident-table">
            <thead>
              <tr><th>이름</th><th>현재 상태</th><th>심박수</th><th>산소포화도</th><th className="col-device">기기</th><th className="col-last">최근 측정</th><th className="col-open"><span className="sr-only">상세 보기</span></th></tr>
            </thead>
            <tbody>
              {rows.map(resident => (
                <tr key={resident.id} className={`row-${resident.status.level}`} onClick={() => onOpen(resident.id)}>
                  <td className="col-name">
                    <div className="resident-cell">
                      <Avatar name={resident.name} seed={resident.id} size={42} />
                      <div>
                        <button type="button" className="resident-name" onClick={event => { event.stopPropagation(); onOpen(resident.id) }}>{resident.name}</button>
                        {(resident.room || !isViewer) && <small>{resident.room || '호실 미입력'}</small>}
                      </div>
                    </div>
                  </td>
                  <td className="col-status">
                    <StatusBadge status={resident.status} />
                    {(resident.status.level !== 'normal' || resident.status.partial) && <small className={resident.status.delayed ? "status-reason delay-reason" : "status-reason"}>{resident.status.reason}</small>}
                  </td>
                  <td className="col-vital" data-label="심박수"><VitalCell result={resident.heartRate} now={now} /></td>
                  <td className="col-vital" data-label="산소포화도"><VitalCell result={resident.spo2} now={now} /></td>
                  <td className="col-device">
                    {resident.binding || resident.bindingReadable ? <BatteryMeter battery={resident.battery} /> : <span className="battery-meter is-empty">조회 불가</span>}
                    {resident.binding && resident.wear.state !== 'not_wearing' && <div><WearLabel wear={resident.wear} /></div>}
                    {resident.deviceIssues.length > 0 && <small className="device-issue">{resident.deviceIssues.join(' · ')}</small>}
                  </td>
                  <td className="col-last">{resident.lastMeasuredAt ? formatAgo(resident.lastMeasuredAt, now) : '—'}</td>
                  <td className="col-open"><Icon name="chevron" size={18} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {ready && !model.residents.length && <EmptyState icon="users" title="조회 가능한 거주인이 없습니다">조회 권한 승인 또는 거주인 배정이 필요할 수 있습니다. 최고관리자에게 문의하세요.</EmptyState>}
          {ready && model.residents.length > 0 && !rows.length && <EmptyState icon="search" title="조건에 맞는 거주인이 없습니다">필터 또는 검색어를 바꿔 보세요.</EmptyState>}
          {!ready && <EmptyState icon="clock" title="기록 조회 중…" />}
        </div>

        <details className="legend-box">
          <summary><Icon name="help" size={16} />상태는 어떻게 정해지나요?</summary>
          <StatusLegend />
        </details>
      </section>
    </>
  )
}
