import { displayAlertTitle } from '../lib/format.js'
import { useState } from 'react'
import Avatar from '../components/Avatar.jsx'
import Icon from '../components/Icon.jsx'
import Modal from '../components/Modal.jsx'
import Sparkline from '../components/Sparkline.jsx'
import TrendSection from '../components/TrendChart.jsx'
import { BatteryMeter, GatewayInfo, LevelChip, WearLabel } from '../components/readings.jsx'
import { CadenceTable, RecordsTable } from '../components/records.jsx'
import { alertMetricLabels, alertStatusName, formatAgo, formatShortTime, formatTime, metricColor, metricName, unit } from '../lib/format.js'
import { ALERT_LIMIT, SAMPLE_LIMIT } from '../api.js'
import { CRITICAL_ALERT_METRICS, STATUS } from '../lib/status.js'

const gatewayLabel = { recent: '최근 통신 확인', late: '통신 지연', none: '기록 없음', unknown: '조회 불가' }
const bannerIcon = { danger: 'alert', caution: 'alert', normal: 'check', unknown: 'help' }
const bannerText = {
  danger: '현재 건강 상태를 확인해 주세요.',
  caution: '상태 변화를 지켜봐 주세요.',
  normal: '최근 측정값이 기준 범위 안에 있습니다.',
  unknown: '현재 상태를 알 수 없습니다.',
}

function VitalCard({ metric, result, rows, thresholds, now }) {
  const recent = rows.slice(0, 40).reverse()
  const dayValues = rows.filter(row => Date.parse(row.measured_at) >= now - 86400000).map(row => Number(row.value)).filter(Number.isFinite)
  // Only the newest rows are loaded; when they do not reach back a full day, say how far they do reach.
  const oldest = Date.parse(rows[rows.length - 1]?.measured_at)
  const cutShort = rows.length >= SAMPLE_LIMIT && oldest > now - 86400000
  const rangeLabel = cutShort ? `최근 ${Math.max(1, Math.round((now - oldest) / 3600000))}시간 (${SAMPLE_LIMIT}건)` : '최근 24시간'
  const limit = metric === 'heart_rate' ? thresholds.hr_low : thresholds.spo2_low
  return (
    <article className={`vital-card vital-${metric} level-${result.level}`}>
      <div className="vital-top">
        <span className="vital-icon"><Icon name={metric === 'heart_rate' ? 'heart' : 'droplet'} size={24} filled /></span>
        <div>
          <p className="vital-name">{metricName(metric)}</p>
          <div className="vital-value">
            <strong>{result.value ?? '—'}</strong>
            <span className="unit">{unit(metric)}</span>
            <LevelChip result={result} />
          </div>
        </div>
      </div>
      <Sparkline rows={recent} lowerLimit={metric === 'spo2' ? limit : undefined} normalRange={metric === 'heart_rate' ? thresholds : null} color={metricColor[metric]} label={`${metricName(metric)} 최근 ${recent.length}회 측정 흐름`} />
      <dl className="vital-facts">
        <div><dt>측정 시각</dt><dd>{result.measuredAt ? `${formatShortTime(result.measuredAt)} (${formatAgo(result.measuredAt, now)})` : '—'}</dd></div>
        <div><dt>{rangeLabel}</dt><dd>{dayValues.length ? `${Math.min(...dayValues)}~${Math.max(...dayValues)} ${unit(metric)} · ${dayValues.length}회` : '기록 없음'}</dd></div>
        <div><dt>{metric === 'heart_rate' ? '정상 범위' : '산소포화도 하한'}</dt><dd>{metric === 'heart_rate' ? <span className="hr-range-label">{limit}–{thresholds.hr_high} bpm</span> : <span className="spo2-limit-label">{limit}% 미만 알림</span>}{thresholds.isDefault ? ' (기본값)' : ''}</dd></div>
      </dl>
    </article>
  )
}

function DeviceCard({ resident }) {
  return (
    <article className="vital-card vital-device">
      <div className="vital-top">
        <span className="vital-icon"><Icon name="watch" size={24} /></span>
        <div>
          <p className="vital-name">수집 기기</p>
          <div className="device-name">{resident.deviceText}</div>
        </div>
      </div>
      <dl className="vital-facts device-facts">
        <div><dt>배터리</dt><dd><BatteryMeter battery={resident.battery} /></dd></div>
        <div><dt>착용 상태</dt><dd><WearLabel wear={resident.wear} /></dd></div>
        <div><dt>수집 통신</dt><dd><span className={'gateway-pill gateway-' + resident.gateway.state}>{gatewayLabel[resident.gateway.state]}</span></dd></div>
        <div><dt>연결 등록</dt><dd>{formatShortTime(resident.binding?.bound_at)}</dd></div>
      </dl>
    </article>
  )
}

function CareCard({ icon, title, text, tone }) {
  return (
    <article className={'care-card' + (tone ? ' care-' + tone : '')}>
      <h3><Icon name={icon} size={18} />{title}</h3>
      {text ? <p>{text}</p> : <p className="care-empty">등록된 내용이 없습니다.</p>}
    </article>
  )
}

function AlertRows({ alerts, capped }) {
  if (!alerts.length) return <p className="empty-message">{capped ? `최근 저장된 알림 ${ALERT_LIMIT}건 안에는 이 거주인의 알림이 없습니다.` : '이 거주인의 저장된 알림이 없습니다.'}</p>
  return (
    <ul className="alert-list compact">
      {alerts.map(alert => (
        <li key={alert.id} className={'alert-item ' + (CRITICAL_ALERT_METRICS.has(alert.metric) ? 'alert-critical' : 'alert-device')}>
          <span className="alert-mark" aria-hidden="true"><Icon name={CRITICAL_ALERT_METRICS.has(alert.metric) ? 'activity' : 'watch'} size={16} /></span>
          <div className="alert-body">
            <strong>{displayAlertTitle(alert) || alertMetricLabels[alert.metric] || '알림'}</strong>
            <p>{alert.message}</p>
          </div>
          <div className="alert-meta"><time>{formatTime(alert.created_at)}</time><span className="tag">{alertStatusName(alert.status)}</span></div>
        </li>
      ))}
    </ul>
  )
}

const tabs = [
  { id: 'care', label: '건강 정보' },
  { id: 'trend', label: '측정 추이' },
  { id: 'records', label: '측정 기록' },
  { id: 'alerts', label: '알림' },
]

/** Everything about one resident, opened from the dashboard list. */
export default function ResidentDetail({ resident, alerts, alertsCapped, now, ready, lastSync, canManage, isViewer, onClose, onEdit, onDevice, onAllAlerts }) {
  // Read-only access codes carry no personal notes, so that tab is left out.
  const visibleTabs = isViewer ? tabs.filter(item => item.id !== 'care') : tabs
  const [tab, setTab] = useState(visibleTabs[0].id)

  if (!resident) {
    return (
      <Modal onClose={onClose} labelledBy="resident-detail-title" size="large">
        <h2 id="resident-detail-title">거주인 정보를 표시할 수 없습니다</h2>
        <p className="note">기록을 조회 중이거나 조회에 실패했습니다. 연결이 복구되면 자동으로 다시 표시됩니다.</p>
        <div className="modal-actions"><button type="button" className="button" onClick={onClose}>닫기</button></div>
      </Modal>
    )
  }

  const level = resident.status.level
  const { nonWear, showVitalWarning } = resident.status
  const bannerTitle = nonWear && !showVitalWarning ? '미착용' : STATUS[level].label
  const ownAlerts = alerts.filter(alert => alert.participant_id === resident.id)
  const { profile } = resident

  return (
    <Modal onClose={onClose} labelledBy="resident-detail-title" size="large">
      <header className="detail-head">
        <Avatar name={resident.name} seed={resident.id} size={76} />
        <div className="detail-identity">
          <h2 id="resident-detail-title">{resident.name}</h2>
          <p>{resident.room || (isViewer ? '조회 전용 접속' : '호실 미입력')}<span className="divider">|</span>{resident.deviceText}</p>
        </div>
        <div className={`detail-banner banner-${level}`} role="status">
          <span className="banner-icon"><Icon name={bannerIcon[level]} size={24} /></span>
          <div>
            <strong>{bannerTitle}{nonWear && showVitalWarning && ' · 미착용'}</strong>
            <p>{nonWear && !showVitalWarning ? '밴드 착용 여부와 연결 상태를 확인하세요.' : resident.status.delayed && level === 'caution' ? '밴드 착용 상태와 수집기 연결을 확인하세요.' : bannerText[level]}</p>
            <small>{level === 'normal' && !resident.status.partial ? '' : resident.status.reason + ' · '}{formatShortTime(lastSync)} 기준</small>
          </div>
        </div>
      </header>

      <div className="vital-grid">
        <VitalCard metric="heart_rate" result={resident.heartRate} rows={resident.samples.heart_rate} thresholds={resident.thresholds} now={now} />
        <VitalCard metric="spo2" result={resident.spo2} rows={resident.samples.spo2} thresholds={resident.thresholds} now={now} />
        <DeviceCard resident={resident} />
      </div>

      <div className="tabs" role="tablist" aria-label="거주인 상세 정보">
        {visibleTabs.map(item => (
          <button type="button" key={item.id} role="tab" id={'detail-tab-' + item.id} aria-selected={tab === item.id} aria-controls="detail-panel" className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}>
            {item.label}
            {item.id === 'alerts' && ownAlerts.length > 0 && <span className="count">{ownAlerts.length}</span>}
          </button>
        ))}
      </div>

      <div id="detail-panel" role="tabpanel" aria-labelledby={'detail-tab-' + tab} className="detail-panel">
        {tab === 'care' && (
          <>
            <div className="care-grid">
              <CareCard icon="file" title="기존 병력" text={profile.history} />
              <CareCard icon="alert" title="주의사항" text={profile.caution} tone="caution" />
              <CareCard icon="pill" title="복용 중인 약물" text={profile.medication} />
              <CareCard icon="note" title="관리 메모" text={profile.memo} />
            </div>
            <div className="detail-actions">
              {canManage && <button type="button" className="button primary" onClick={() => onEdit(resident.id)}><Icon name="edit" size={16} />정보 수정</button>}
              <button type="button" className="button" onClick={() => onDevice(resident.id)}><Icon name="watch" size={16} />기기 연결 정보</button>
              {!canManage && <span className="note">병력·주의사항 수정은 최고관리자만 할 수 있습니다.</span>}
            </div>
          </>
        )}

        {tab === 'trend' && <TrendSection resident={resident} now={now} ready={ready} />}

        {tab === 'records' && (
          <>
            <h3 className="section-title">자동 측정 및 수신 상태</h3>
            <p className="note">기기 자체 측정 주기를 사용합니다. 최근 24시간의 고유 측정 시각으로 실제 간격을 계산하며, 측정 간격은 보장되지 않습니다.</p>
            <CadenceTable rows={resident.samples.all} now={now} ready={ready} />
            <h3 className="section-title">최근 측정 기록 <small>최대 100건</small></h3>
            <RecordsTable rows={resident.samples.all.slice(0, 100)} showResident={false} />
            <div className="gateway-detail"><GatewayInfo gateway={resident.gateway} /></div>
            <p className="note">항목별 최근 500건까지 조회합니다. 데이터가 없거나 오래되었다고 해서 건강 이상을 의미하지 않습니다. 후보 데이터는 의료적 판단에 사용하지 않습니다.</p>
          </>
        )}

        {tab === 'alerts' && (
          <>
            <AlertRows alerts={ownAlerts.slice(0, 20)} capped={alertsCapped} />
            <div className="detail-actions">
              <button type="button" className="button" onClick={onAllAlerts}>알림 내역 전체 보기</button>
              {ownAlerts.length > 20 && <span className="note">최근 20건만 표시합니다.</span>}
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
