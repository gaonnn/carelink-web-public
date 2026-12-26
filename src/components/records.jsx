import { DELAY_MINUTES } from '../lib/model.js'
import { formatTime, metricName, sourceName, unit, validationName } from '../lib/format.js'
import { DEFAULT_THRESHOLDS, NEAR_MARGIN } from '../lib/status.js'

/** How often the wearable actually produced records in the last 24 hours. */
export function CadenceTable({ rows, now, ready }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead><tr><th>항목</th><th>최근 측정</th><th>최근 서버 수신</th><th>측정 후 경과</th><th>실제 평균 간격</th><th>최근 24시간 기록</th></tr></thead>
        <tbody>
          {['heart_rate', 'spo2'].map(metric => {
            const samples = rows.filter(row => row.metric === metric)
            const times = [...new Set(samples.map(row => Date.parse(row.measured_at)).filter(time => Number.isFinite(time) && time <= now))].sort((a, b) => b - a)
            const received = samples.map(row => Date.parse(row.received_at)).filter(Number.isFinite).sort((a, b) => b - a)[0]
            const recent = times.filter(time => time >= now - 86400000)
            const mean = recent.length > 1 ? (recent[0] - recent[recent.length - 1]) / (recent.length - 1) / 60000 : null
            return (
              <tr key={metric}>
                <td>{metricName(metric)}</td>
                <td>{times.length ? formatTime(new Date(times[0]).toISOString()) : '—'}</td>
                <td>{received !== undefined ? formatTime(new Date(received).toISOString()) : '—'}</td>
                <td>{times.length ? ((now - times[0]) / 60000).toFixed(1) + '분' : '—'}</td>
                <td>{mean === null ? '—' : mean.toFixed(2) + '분'}</td>
                <td>{ready ? recent.length : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function RecordsTable({ rows, names, showResident = true }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>{showResident && <th>거주인</th>}<th>기기</th><th>항목</th><th>측정값</th><th>측정 시각</th><th>수신 시각</th><th>출처</th><th>검증 상태</th></tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id}>
              {showResident && <td>{names?.get(row.user_id) || '담당 거주인'}</td>}
              <td>{row.device_id || '—'}</td>
              <td>{metricName(row.metric)}</td>
              <td><strong>{row.value}</strong> {unit(row.metric)}</td>
              <td>{formatTime(row.measured_at)}</td>
              <td>{formatTime(row.received_at)}</td>
              <td>{sourceName(row.source)}</td>
              <td>{validationName(row.validation)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="empty-message">조회 가능한 측정 기록이 없습니다.</p>}
    </div>
  )
}

/** Plain-language explanation of how the dashboard status is derived. */
export function StatusLegend() {
  return (
    <dl className="legend">
      <div><dt><span className="status-badge status-danger"><span className="status-dot" />확인 필요</span></dt><dd>최근 측정값이 알림 설정의 하한보다 낮거나 심박수가 상한을 초과한 경우, 또는 최근 5분 안에 심박수·산소포화도 서버 알림이 저장된 경우</dd></div>
      <div><dt><span className="status-badge status-caution"><span className="status-dot" />주의</span></dt><dd>하한에 가까운 값(심박수 +{NEAR_MARGIN.heart_rate} bpm, 산소포화도 +{NEAR_MARGIN.spo2}% 이내)인 경우 또는 심박수 {DELAY_MINUTES.heart_rate}분 이상, 산소포화도 {DELAY_MINUTES.spo2}분 이상 중 하나라도 새 측정이 없는 경우입니다. 첫 측정 전에는 기기 등록 시각부터 계산합니다.</dd></div>
      <div><dt><span className="status-badge status-normal"><span className="status-dot" />정상</span></dt><dd>최근 측정값이 기준 범위 안에 있는 경우. 측정 지연이나 다른 경고가 있으면 해당 상태가 우선합니다.</dd></div>
      <div><dt><span className="status-badge status-unknown"><span className="status-dot" />미확인</span></dt><dd>기기가 연결되지 않았거나 아직 첫 측정 대기 중인 경우</dd></div>
      <div className="legend-note"><dd>상·하한은 설정 › 알림 설정의 거주인별 기준을 사용하며, 기준을 조회할 수 없으면 기본값(심박수 {DEFAULT_THRESHOLDS.hr_low}–{DEFAULT_THRESHOLDS.hr_high} bpm, 산소포화도 {DEFAULT_THRESHOLDS.spo2_low}%)으로 표시합니다. 미착용은 주의 인원에 포함합니다. 생체신호 경고가 함께 있으면 두 표시를 모두 보여 주며, 확인 필요를 우선 집계합니다. 화면 표시용 참고 기준이며 의료적 판단이 아닙니다.</dd></div>
    </dl>
  )
}
