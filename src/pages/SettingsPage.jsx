import { isDemo } from '../cloudConfig.js'
import TimerSetup from '../components/TimerSetup.jsx'
import MobilePush from '../components/MobilePush.jsx'
import { useState } from 'react'
import { AdminManagement } from '../Management.jsx'
import { ShareManager, ViewerSettings } from '../ShareAccess.jsx'
import { saveAlertSettings } from '../api.js'
import { AlarmSettingsPanel } from '../components/Alarms.jsx'
import Icon from '../components/Icon.jsx'
import { BatteryMeter, EmptyState, GatewayInfo, WearLabel } from '../components/readings.jsx'
import { CadenceTable, RecordsTable, StatusLegend } from '../components/records.jsx'
import { formatShortTime } from '../lib/format.js'

const settingsTabs = [
  { id: 'alerts', label: '알림 설정', icon: 'bell' },
  { id: 'admins', label: '관리자 관리', icon: 'shield' },
  { id: 'records', label: '측정 기록', icon: 'list' },
  { id: 'devices', label: '기기·수집 상태', icon: 'watch' },
  { id: 'display', label: '화면 설정', icon: 'monitor' },
]

const toForm = row => ({
  recipient_emails: (row.recipient_emails || [row.recipient_email]).filter(Boolean).join('\n'),
  repeat_minutes: row.repeat_minutes,
  hr_low: row.hr_low,
  hr_high: row.hr_high,
  spo2_low: row.spo2_low,
  battery_low: row.battery_low,
  wear_alert_requested: row.wear_alert_requested,
})

function AlertSettingsForm({ row, token, onSaved, readOnly }) {
  const [form, setForm] = useState(() => toForm(row))
  const [syncedAt, setSyncedAt] = useState(row.updated_at)
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  // Follow the server row until the user starts editing.
  if (!dirty && syncedAt !== row.updated_at) {
    setSyncedAt(row.updated_at)
    setForm(toForm(row))
  }
  const set = (key, value) => {
    setDirty(true)
    setStatus('')
    setForm(previous => ({ ...previous, [key]: value }))
  }
  async function save(event) {
    event.preventDefault()
    if (Number(form.hr_low) >= Number(form.hr_high)) {
      setStatus('심박수 상한은 하한보다 높아야 합니다.')
      return
    }
    setSaving(true)
    setStatus('')
    try {
      const saved = await saveAlertSettings(token, row.participant_id, {
        recipient_emails: [...new Set(form.recipient_emails.split(/[\n,;]+/).map(item => item.trim().toLowerCase()).filter(Boolean))],
        repeat_minutes: Number(form.repeat_minutes),
        hr_low: Number(form.hr_low),
        hr_high: Number(form.hr_high),
        spo2_low: Number(form.spo2_low),
        battery_low: Number(form.battery_low),
        wear_alert_requested: form.wear_alert_requested,
      })
      onSaved(saved)
      setDirty(false)
      setStatus('설정 저장 완료')
    } catch (error) {
      setStatus(error.message || '저장 실패')
    } finally {
      setSaving(false)
    }
  }
  return (
    <form onSubmit={save} className="form settings-form">
      <fieldset disabled={readOnly}>
        <div className="form-row">
          <label>심박수 하한 (bpm)<input required className="input" type="number" min="1" max="249" step="1" value={form.hr_low} onChange={event => set('hr_low', event.target.value)} /></label>
          <label>심박수 상한 (bpm)<input required className="input" type="number" min="2" max="250" step="1" value={form.hr_high} onChange={event => set('hr_high', event.target.value)} /></label>
        </div>
        <div className="form-row">
          <label>산소포화도 하한 (%)<input required className="input" type="number" min="1" max="100" step="1" value={form.spo2_low} onChange={event => set('spo2_low', event.target.value)} /></label>
          <label>배터리 부족 기준 (%)<input required className="input" type="number" min="0" max="100" step="1" value={form.battery_low} onChange={event => set('battery_low', event.target.value)} /></label>
        </div>
        <div className="form-row">
          <label>관리자 수신 이메일 (최대 10개)
            <textarea className="input" rows={3} required value={form.recipient_emails} onChange={event => set('recipient_emails', event.target.value)} placeholder="한 줄에 이메일 한 개씩" />
          </label>
          <div className="form-stack">
            <label>반복 알림 (1~60분)<input required className="input" type="number" min="1" max="60" step="1" value={form.repeat_minutes} onChange={event => set('repeat_minutes', event.target.value)} /></label>
            <label className="check"><input type="checkbox" checked={Boolean(form.wear_alert_requested)} onChange={event => set('wear_alert_requested', event.target.checked)} /> 미착용 알림 요청 <small>(정상 수집 3회 연속 심박수 미수신 및 3분 경과 시, 또는 검증된 미착용 신호 수신 시)</small></label>
          </div>
        </div>
        <div className="controls">
          <button type="submit" className="button primary" disabled={saving || !dirty}>{saving ? '저장 중…' : '설정 저장'}</button>
          <span role="status" className="inline-status subtle">{status}</span>
        </div>
      </fieldset>
      <p className="note">{readOnly
        ? '현재 계정은 이 거주인의 알림 설정을 조회만 할 수 있습니다.'
        : '이메일은 쉼표 또는 줄바꿈으로 구분합니다. 기존 수신자 및 이메일 인증이 완료된 등록 관리자만 허용됩니다. 서버는 매분 연구용 알림을 평가하며, 실제 이메일 발송은 발신 도메인 인증 및 보안 설정이 필요합니다.'}</p>
    </form>
  )
}

function AlertSettingsTab({ model, data, ready, auth, isViewer, alarm, onSettingsSaved }) {
  return (
    <>
      <AlarmSettingsPanel alarm={alarm} />
      {isDemo && !isViewer && <p className="note">데모에서는 모바일 푸시와 타이머 메일을 발송하지 않습니다.</p>}
      {!isDemo && !isViewer && <MobilePush token={auth.access_token} />}
      {!isDemo && !isViewer && <TimerSetup token={auth.access_token} email={auth.user?.email} />}
      {isViewer ? (
        <ViewerSettings rows={data.settings} names={model.names} />
      ) : (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>거주인별 알림 기준</h2>
              <p className="note">심박수가 하한 미만 또는 상한 초과이거나 산소포화도가 하한 미만이면 서버가 알림을 저장합니다. 대시보드의 상태 표시도 이 기준을 따릅니다. 지정된 관리자 계정만 저장할 수 있습니다.</p>
            </div>
          </div>
          {data.settings.length ? (
            <div className="accordion">
              {data.settings.map(row => (
                <details key={row.participant_id}>
                  <summary>
                    <Icon name="chevron" size={16} className="accordion-chevron" />
                    <strong>{model.names.get(row.participant_id) || '담당 거주인'}</strong>
                    <span className="summary-facts">심박수 {row.hr_low}–{row.hr_high} bpm · 산소포화도 {row.spo2_low}% · 배터리 {row.battery_low}% · 반복 {row.repeat_minutes}분</span>
                    {row.admin_user_id !== auth.user?.id && <span className="tag">조회만 가능</span>}
                  </summary>
                  <AlertSettingsForm row={row} token={auth.access_token} onSaved={onSettingsSaved} readOnly={row.admin_user_id !== auth.user?.id} />
                </details>
              ))}
            </div>
          ) : (
            <EmptyState icon="bell" title={ready ? '조회할 수 있는 알림 설정이 없습니다' : '설정 조회 중…'}>{ready ? '관리 권한이 있는 설정이 없거나 조회에 실패했습니다.' : ''}</EmptyState>
          )}
        </section>
      )}
    </>
  )
}

function RecordsTab({ model, data, now, ready }) {
  const [selected, setSelected] = useState('all')
  const [metric, setMetric] = useState('all')
  // Falls back to everyone when the chosen resident is no longer in the list.
  const resident = model.byId.get(selected) || null
  const rows = (resident ? resident.samples.all : data.samples).filter(row => metric === 'all' || row.metric === metric)
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>최근 측정 기록 <small>최대 100건 표시</small></h2>
            <p className="note">서버에 저장된 실제 측정 기록입니다. 측정 시각과 서버 수신 시각은 서로 다를 수 있습니다. 거주인을 선택하면 자동 측정 간격도 함께 표시합니다.</p>
          </div>
          <div className="panel-tools">
            <select className="input" aria-label="거주인 선택" value={resident ? resident.id : 'all'} onChange={event => setSelected(event.target.value)}>
              <option value="all">전체 거주인</option>
              {model.residents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <select className="input" aria-label="측정 항목" value={metric} onChange={event => setMetric(event.target.value)}>
              <option value="all">전체 항목</option>
              <option value="heart_rate">심박수</option>
              <option value="spo2">산소포화도</option>
            </select>
          </div>
        </div>
        <RecordsTable rows={rows.slice(0, 100)} names={model.names} />
      </section>
      {resident && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>자동 측정 및 수신 상태 <small>{resident.name}</small></h2>
              <p className="note">기기 자체 측정 주기를 사용합니다. 최근 24시간의 고유 측정 시각으로 실제 간격을 계산하며, 측정 간격은 보장되지 않습니다.</p>
            </div>
          </div>
          <CadenceTable rows={resident.samples.all} now={now} ready={ready} />
          <p className="note">항목별 최근 500건으로 계산합니다. 데이터가 없거나 오래되었다고 해서 건강 이상을 의미하지 않습니다. 후보 데이터는 의료적 판단에 사용하지 않습니다.</p>
        </section>
      )}
    </>
  )
}

function DevicesTab({ model, data, ready }) {
  const bound = new Set(data.bindings.map(binding => binding.device_id))
  const unbound = data.devices.filter(device => !bound.has(device.device_id))
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>기기·수집 상태</h2>
          <p className="note">수집 노트북이 서버로 보낸 마지막 통신과 기기 상태입니다. 수집기 통신은 Bluetooth 연결이나 생체신호 실시간 측정을 보장하지 않습니다.</p>
        </div>
      </div>
      <div className="table-scroll">
        <table className="data-table">
          <thead><tr><th>거주인</th><th>기기</th><th>배터리</th><th>착용 상태</th><th>수집기 통신</th><th>연결 등록</th></tr></thead>
          <tbody>
            {model.residents.map(resident => (
              <tr key={resident.id}>
                <td><strong>{resident.name}</strong></td>
                <td>{resident.deviceText}</td>
                <td><BatteryMeter battery={resident.battery} showTime /></td>
                <td><WearLabel wear={resident.wear} detailed /></td>
                <td><GatewayInfo gateway={resident.gateway} /></td>
                <td>{formatShortTime(resident.binding?.bound_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {ready && !model.residents.length && <p className="empty-message">조회 가능한 거주인이 없습니다.</p>}
      </div>
      {unbound.length > 0 && <p className="note">거주인에 연결되지 않은 등록 기기: {unbound.map(device => device.display_label || device.device_id).join(', ')}</p>}
      {data.unavailable.length > 0 && <p className="inline-status">일부 부가 항목 조회 불가: {data.unavailable.join(', ')}</p>}
    </section>
  )
}

function DisplayTab({ background, defaultBackground, onBackground }) {
  return (
    <>
      <section className="panel">
        <div className="panel-head"><div><h2>화면 배경색</h2><p className="note">이 브라우저에만 저장됩니다.</p></div></div>
        <div className="controls">
          <label className="color-field">배경색 <input type="color" value={background} onChange={event => onBackground(event.target.value)} /></label>
          {background !== defaultBackground && <button type="button" className="button" onClick={() => onBackground(defaultBackground)}>기본색 복원</button>}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head"><div><h2>상태 표시 기준</h2><p className="note">대시보드의 정상·주의·확인 필요 표시가 어떻게 정해지는지 설명합니다.</p></div></div>
        <StatusLegend />
      </section>
    </>
  )
}

/** Alert thresholds, administrators, raw records, device health and display options. */
export default function SettingsPage({ tab, onTab, model, data, now, ready, auth, isViewer, alarm, onSettingsSaved, background, defaultBackground, onBackground }) {
  return (
    <>
      <div className="tabs page-tabs" role="tablist" aria-label="설정 메뉴">
        {settingsTabs.filter(item => !auth.presentation || item.id !== 'admins').map(item => (
          <button type="button" key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => onTab(item.id)}>
            <Icon name={item.icon} size={17} />{item.label}
          </button>
        ))}
      </div>
      {tab === 'alerts' && <AlertSettingsTab model={model} data={data} ready={ready} auth={auth} isViewer={isViewer} alarm={alarm} onSettingsSaved={onSettingsSaved} />}
      {tab === 'admins' && (isViewer
        ? <section className="panel"><EmptyState icon="shield" title="조회 전용 접속입니다">관리자 관리와 접속 코드 발급은 최고관리자만 할 수 있습니다.</EmptyState></section>
        : <><AdminManagement token={auth.access_token} access={data.management} /><ShareManager token={auth.access_token} access={data.management} /></>)}
      {tab === 'records' && <RecordsTab model={model} data={data} now={now} ready={ready} />}
      {tab === 'devices' && <DevicesTab model={model} data={data} ready={ready} />}
      {tab === 'display' && <DisplayTab background={background} defaultBackground={defaultBackground} onBackground={onBackground} />}
    </>
  )
}
