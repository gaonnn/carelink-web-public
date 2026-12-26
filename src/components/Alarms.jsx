import { useState } from 'react'
import { alarmSounds } from '../alarmSounds.js'
import { alertMetricLabels, formatTime } from '../lib/format.js'
import { CRITICAL_ALERT_METRICS } from '../lib/status.js'
import Icon from './Icon.jsx'

function RepeatInterval({ alarm }) {
  const [draft, setDraft] = useState(null)
  function commit() {
    const value = Number(draft)
    if (draft && Number.isFinite(value)) alarm.setIntervalSec(value)
    setDraft(null)
  }
  return (
    <div className="controls" role="group" aria-label="경고음 반복 간격">
      <label>경고음 반복
        <input type="range" min="1" max="60" step="1" value={alarm.intervalSec}
          aria-valuetext={alarm.intervalSec + '초'}
          onChange={event => { setDraft(null); alarm.setIntervalSec(Number(event.target.value)) }} />
      </label>
      <label>
        <input className="input" style={{ width: 76 }} type="number" inputMode="numeric"
          aria-label="경고음 반복 간격(초)" min="1" max="60" step="1"
          value={draft ?? alarm.intervalSec}
          onChange={event => {
            const raw = event.target.value
            setDraft(raw)
            if (/^([1-9]|[1-5][0-9]|60)$/.test(raw)) alarm.setIntervalSec(Number(raw))
          }}
          onBlur={commit}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
        초 (1~60초)
      </label>
    </div>
  )
}

/** Sound and desktop-notification switches for this browser tab. */
export function AlarmSettingsPanel({ alarm }) {
  return (
    <section className="panel" aria-label="브라우저 알림 설정">
      <div className="panel-head">
        <div>
          <h2>웹 경고 알림 <span className="tag">이 브라우저</span></h2>
          <p className="note">새 서버 알림이 도착하면 이 탭에서 팝업과 경고음으로 알려 줍니다.</p>
        </div>
        <span className={'pill ' + (alarm.ready ? 'pill-ok' : 'pill-muted')}>{alarm.ready ? '새 서버 알림 수신 대기' : '서버 기록 조회 중 또는 연결 확인 필요'}</span>
      </div>
      <div className="toggle-grid">
        <div className="toggle-card">
          <div><strong>경고음 · {alarm.tone.name}</strong><small>{alarm.sound ? (alarm.muted ? '일시 음소거 중' : '켜짐') : '꺼짐'}</small></div>
          <button type="button" className={'button ' + (alarm.sound ? '' : 'primary')} onClick={alarm.sound ? alarm.disableSound : alarm.enableSound}>{alarm.sound ? '경고음 끄기' : '경고음 활성화'}</button>
        </div>
        {!alarm.mobile && <div className="toggle-card">
          <div><strong>PC 알림</strong><small>{alarm.desktop ? '켜짐' : '꺼짐'}</small></div>
          <button type="button" className={'button ' + (alarm.desktop ? '' : 'primary')} onClick={alarm.desktop ? alarm.disableDesktop : alarm.enableDesktop}>{alarm.desktop ? 'PC 알림 끄기' : 'PC 알림 활성화'}</button>
        </div>}
      </div>
      <div className="controls">
        <label>경고음 선택
          <select className="input" value={alarm.tone.id} disabled={alarm.active} onChange={event => alarm.chooseTone(event.target.value)}>
            {alarmSounds.map(tone => <option key={tone.id} value={tone.id}>{tone.name}</option>)}
          </select>
        </label>
        <button type="button" className="button" disabled={alarm.active || (!alarm.previewing && !alarm.volume)} onClick={alarm.previewTone}>
          {alarm.previewing ? '미리듣기 중지' : '미리듣기'}
        </button>
      </div>
      <p className="note">선택한 소리와 반복 간격은 이 브라우저에 자동 저장됩니다. 휴대폰 잠금 화면에서는 기기의 알림음이 울립니다.</p>
      <div className="controls">
        <label>음량 {alarm.volume}% <input aria-label="경고음 음량" type="range" min="0" max="100" value={alarm.volume} onChange={event => alarm.changeVolume(Number(event.target.value))} /></label>
        <RepeatInterval alarm={alarm} />
        <button type="button" className="button" disabled={alarm.active || !alarm.volume} onClick={alarm.startTest}>{alarm.volume ? (alarm.sound ? '알림 테스트' : '경고음 켜고 테스트') : '음량을 올려 주세요'}</button>
      </div>
      {alarm.mobile && alarm.canSend && (
        <div className="controls">
          <button type="button" className="button" onClick={alarm.sendPcTest} disabled={alarm.sending}>
            {alarm.sending ? 'PC 응답 확인 중…' : 'PC로 테스트 보내기'}
          </button>
          <p className="note">같은 계정으로 PC에서 CareLink를 열고 경고음을 켜세요. 실제 경고가 울리는 동안에는 테스트하지 않습니다.</p>
        </div>
      )}
      {alarm.pcMessage && <p role="status" className="inline-status">{alarm.pcMessage}</p>}
      {alarm.message && <p role="status" className="inline-status">{alarm.message}</p>}
      {alarm.confirmed.length > 0 && <p className="note">이 탭에서 최근 확인: {alarm.confirmed[0].title} · {formatTime(alarm.confirmed[0].at)}</p>}
      <p className="note">새 경고와 최근 5분 이내의 미확인 푸시 중 계속되는 경고를 표시합니다. 계정으로 로그인해 확인하면 해당 건의 내 기기 재알림이 중단됩니다. 접속 코드로 확인하면 이 탭에만 적용됩니다. 페이지를 새로 열면 기기마다 경고음을 한 번 켜 주세요. 탭 종료·절전·백그라운드 제한 시 알림이 지연되거나 중단될 수 있습니다. 연구 검증용이며 응급 경보가 아닙니다.</p>
    </section>
  )
}

/** Floating list of alerts that arrived in this tab and are waiting for a look. */
export function AlarmPopup({ alarm, names }) {
  if (!alarm.active) return null
  const critical = !alarm.test && alarm.queue.some(row => CRITICAL_ALERT_METRICS.has(row.metric))
  return (
    <aside className={'alarm-popup ' + (critical ? 'alarm-critical' : 'alarm-warning')} role="region" aria-label="확인할 CareLink 알림">
      <div className="alarm-popup-head" role="alert">
        <Icon name="alert" size={22} />
        <div>
          <strong>{alarm.test ? 'CareLink 알림 테스트' : 'CareLink 연구용 경고 · ' + alarm.queue.length + '건'}</strong>
          <small>{alarm.test ? '테스트이며 실제 측정값이 아닙니다.' : alarm.ready ? '서버에 저장된 신규 기록 · 현재 상태는 별도 확인' : '조회 연결 확인 필요 · 이전 수신 기록'}</small>
        </div>
      </div>
      {alarm.test && (
        <div className="alarm-event">
          <strong>팝업 및 경고음 작동 확인</strong>
          <p>실제 데이터와 알림 기록에는 영향을 주지 않습니다.</p>
          <button type="button" className="button" onClick={alarm.endTest}>테스트 종료</button>
        </div>
      )}
      {alarm.ackError && <p role="alert" className="inline-status">{alarm.ackError}</p>}
      {alarm.queue.slice(0, 10).map(row => (
        <div className="alarm-event" key={row.id}>
          <strong>{names.get(row.participant_id) || '거주인'} · {alertMetricLabels[row.metric] || row.title}</strong>
          <small>{formatTime(row.created_at)} · 연구용 후보 기록</small>
          <p>{row.message}</p>
          <button type="button" className="button" onClick={() => alarm.acknowledge(row)}>{alarm.canSend ? '확인 완료 · 내 재알림 중지' : '확인 완료 (이 탭)'}</button>
        </div>
      ))}
      {alarm.queue.length > 10 && <p className="note">추가 {alarm.queue.length - 10}건 · 위 알림을 확인하면 다음 기록이 표시됩니다.</p>}
      <div className="controls">
        {!alarm.sound || alarm.blocked ? (
          <button type="button" className="button primary" onClick={alarm.enableSound}>경고음 켜기 · 재시도</button>
        ) : (
          <button type="button" className="button" onClick={alarm.muted ? alarm.unmute : alarm.mute}>{alarm.muted ? '경고음 다시 켜기' : '경고음 일시 끄기'}</button>
        )}
        <small role="status">{!alarm.volume ? '음량 0% · 설정에서 음량을 올려 주세요' : alarm.blocked || !alarm.sound ? '소리가 꺼져 있거나 차단됐습니다. 재시도를 눌러 주세요.' : alarm.muted ? '일시 음소거' : '경고음 활성'}</small>
      </div>
    </aside>
  )
}
