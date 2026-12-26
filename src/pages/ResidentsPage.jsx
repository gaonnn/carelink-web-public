import { useState } from 'react'
import Avatar from '../components/Avatar.jsx'
import Icon from '../components/Icon.jsx'
import { BatteryMeter, EmptyState, StatusBadge } from '../components/readings.jsx'
import { formatAgo, formatDate } from '../lib/format.js'

const gatewayText = { recent: '통신 확인', late: '통신 지연', none: '통신 기록 없음', unknown: '통신 조회 불가' }

function NoteLine({ label, text, tone }) {
  if (!text) return null
  return <p className={'note-line' + (tone ? ' note-' + tone : '')}><span>{label}</span>{text}</p>
}

/** Registered residents with their room, notes and linked device. */
export default function ResidentsPage({ model, now, ready, canManage, isViewer, onOpen, onEdit, onDevice }) {
  const [query, setQuery] = useState('')
  const text = query.trim()
  const residents = model.residents
    .filter(resident => !text || resident.name.includes(text) || resident.room.includes(text) || resident.deviceLabel.includes(text))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'))

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>등록된 거주인 <span className="count-inline">{ready ? model.residents.length + '명' : ''}</span></h2>
          <p className="note">
            {isViewer
              ? '조회 전용 접속에서는 가명과 기기 상태만 표시합니다.'
              : canManage
                ? '최고관리자는 이름·호실·병력·주의사항·메모를 수정할 수 있습니다. 새 거주인은 수집 노트북에서 밴드를 등록할 때 만들어집니다.'
                : '현재 계정은 거주인 정보 조회만 가능합니다. 수정은 최고관리자에게 요청하세요.'}
          </p>
        </div>
        <label className="search-field">
          <Icon name="search" size={18} />
          <input type="search" aria-label="거주인 이름, 호실 또는 기기 검색" placeholder="이름·호실·기기 검색" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
      </div>

      <div className="resident-grid">
        {residents.map(resident => {
          const { profile } = resident
          const hasNotes = profile.caution || profile.history || profile.medication || profile.memo
          return (
            <article className="resident-card" key={resident.id}>
              <header>
                <Avatar name={resident.name} seed={resident.id} size={58} />
                <div className="resident-card-title">
                  <h3>{resident.name}</h3>
                  {(resident.room || !isViewer) && <p><Icon name="home" size={14} />{resident.room || '호실 미입력'}</p>}
                </div>
                <StatusBadge status={resident.status} />
              </header>

              <dl className="resident-facts">
                <div className="wide">
                  <dt>수집 기기</dt>
                  <dd>
                    <span className="device-label" title={resident.deviceLabel}><Icon name="watch" size={15} />{resident.deviceText}</span>
                    {resident.binding && <span className={'gateway-pill gateway-' + resident.gateway.state}>{gatewayText[resident.gateway.state]}</span>}
                  </dd>
                </div>
                <div><dt>배터리</dt><dd><BatteryMeter battery={resident.battery} /></dd></div>
                <div><dt>최근 측정</dt><dd>{resident.lastMeasuredAt ? formatAgo(resident.lastMeasuredAt, now) : '—'}</dd></div>
                <div><dt>연결 등록</dt><dd>{formatDate(resident.binding?.bound_at)}</dd></div>
              </dl>

              {!isViewer && (
                <div className="resident-notes">
                  <NoteLine label="주의" text={profile.caution} tone="caution" />
                  <NoteLine label="병력" text={profile.history} />
                  <NoteLine label="약물" text={profile.medication} />
                  <NoteLine label="메모" text={profile.memo} />
                  {!hasNotes && <p className="note-line note-empty">등록된 메모가 없습니다.</p>}
                </div>
              )}

              <footer>
                <button type="button" className="button" onClick={() => onOpen(resident.id)}>상세 보기</button>
                <button type="button" className="button" onClick={() => onDevice(resident.id)}>기기 연결</button>
                {canManage && <button type="button" className="button primary" onClick={() => onEdit(resident.id)}>정보 수정</button>}
              </footer>
            </article>
          )
        })}
      </div>

      {ready && !model.residents.length && <EmptyState icon="users" title="조회 가능한 거주인이 없습니다">조회 권한 승인 또는 거주인 배정이 필요할 수 있습니다.</EmptyState>}
      {ready && model.residents.length > 0 && !residents.length && <EmptyState icon="search" title="검색 결과가 없습니다" />}
      {!ready && <EmptyState icon="clock" title="기록 조회 중…" />}
    </section>
  )
}
