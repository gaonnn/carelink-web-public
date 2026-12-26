import { useEffect, useState } from 'react'
import { shareManage } from './api.js'
import { formatShortTime } from './lib/format.js'

/** Owner-only: issue and revoke expiring read-only access codes. */
export function ShareManager({ token, access }) {
  const [rows, setRows] = useState([])
  const [label, setLabel] = useState('')
  const [hours, setHours] = useState(24)
  const [created, setCreated] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [checkedAt, setCheckedAt] = useState(() => Date.now())
  const canManage = Boolean(access?.can_manage)

  // Keep "활성" honest while the page stays open: a code can expire in the meantime.
  useEffect(() => {
    const timer = setInterval(() => setCheckedAt(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!canManage) return
    const controller = new AbortController()
    shareManage({ p_action: 'list' }, token, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return
        setRows(result.codes || [])
        setCheckedAt(Date.now())
        setLoaded(true)
      })
      .catch(error => {
        if (!controller.signal.aborted) setMessage(error.message)
      })
    return () => controller.abort()
  }, [token, canManage])

  async function create(event) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    setCreated('')
    try {
      const result = await shareManage({ p_action: 'create', p_label: label.trim(), p_hours: Number(hours) }, token)
      setRows(result.codes || [])
      setCheckedAt(Date.now())
      setCreated(result.new_code || '')
      setLabel('')
      setMessage('접속 코드 생성 완료. 지금 복사해 보관하세요.')
    } catch (error) {
      setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }
  async function revoke(row) {
    if (!window.confirm(row.label + ' 접속 코드를 폐기할까요? 기존 접속자도 다음 조회부터 차단됩니다.')) return
    setBusy(true)
    setMessage('')
    setCreated('')
    try {
      const result = await shareManage({ p_action: 'revoke', p_id: row.id }, token)
      setRows(result.codes || [])
      setCheckedAt(Date.now())
      setMessage('코드 폐기 완료')
    } catch (error) {
      setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(created)
      setMessage('접속 코드 복사 완료')
    } catch {
      setMessage('코드를 선택한 뒤 직접 복사해 주세요.')
    }
  }

  if (!canManage) return null
  return (
    <section className="panel">
      <div className="panel-head"><div><h2>조회 전용 접속 코드 관리</h2></div></div>
      <p className="note">승인된 사람에게만 전달하세요. 코드는 발급 시 한 번만 표시되며, 발급 당시 등록된 거주인의 가명·생체신호·기기 상태·알림 이력과 기준만 조회할 수 있습니다. 개인 이름, 호실, 메모 및 이메일은 표시하지 않습니다. 새 거주인까지 공유하려면 새 코드를 발급하세요.</p>
      <form className="controls form-inline" onSubmit={create}>
        <label>코드 이름<input className="input" value={label} onChange={event => setLabel(event.target.value)} required maxLength={80} placeholder="예: 연구 시연용" /></label>
        <label>유효기간
          <select className="input" value={hours} onChange={event => setHours(Number(event.target.value))}>
            {[1, 6, 12, 24, 48, 72, 168].map(value => <option key={value} value={value}>{value === 168 ? '7일' : value + '시간'}</option>)}
          </select>
        </label>
        <button type="submit" className="button primary" disabled={busy || !loaded || !label.trim()}>접속 코드 생성</button>
      </form>
      {created && (
        <div className="share-secret">
          <label>새 접속 코드 (한 번만 표시)<input className="input share-code" readOnly value={created} onFocus={event => event.target.select()} /></label>
          <div className="controls">
            <button type="button" className="button primary" onClick={copy}>코드 복사</button>
            <button type="button" className="button" onClick={() => setCreated('')}>숨기기</button>
          </div>
        </div>
      )}
      {message && <p role="status" className="inline-status">{message}</p>}
      {loaded ? (
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>이름</th><th>공유 거주인</th><th>발급 시각</th><th>만료 시각</th><th>상태</th><th>관리</th></tr></thead>
            <tbody>
              {rows.map(row => {
                const active = !row.revoked_at && Date.parse(row.expires_at) > checkedAt
                return (
                  <tr key={row.id}>
                    <td>{row.label}</td>
                    <td>{row.participant_count}명</td>
                    <td>{formatShortTime(row.created_at)}</td>
                    <td>{formatShortTime(row.expires_at)}</td>
                    <td>{row.revoked_at ? '폐기됨' : active ? '활성' : '만료'}</td>
                    <td>{active ? <button type="button" className="button" disabled={busy} onClick={() => revoke(row)}>폐기</button> : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!rows.length && <p className="empty-message">발급한 접속 코드가 없습니다.</p>}
        </div>
      ) : <p className="note">코드 목록 조회 중 또는 실패</p>}
    </section>
  )
}

/** Alert limits shown to read-only access-code viewers. */
export function ViewerSettings({ rows, names }) {
  return (
    <section className="panel">
      <div className="panel-head"><div><h2>알림 기준 <span className="tag">조회 전용</span></h2><p className="note">수신 이메일과 설정 변경 기능은 관리자 로그인에서만 제공됩니다.</p></div></div>
      <div className="table-scroll">
        <table className="data-table">
          <thead><tr><th>거주인</th><th>심박수 정상 범위</th><th>SpO₂ 하한</th><th>배터리 기준</th><th>반복 알림</th><th>미착용 요청</th></tr></thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.participant_id}>
                <td>{names.get(row.participant_id) || '거주인'}</td>
                <td>{row.hr_low}–{row.hr_high} bpm</td>
                <td>{row.spo2_low}%</td>
                <td>{row.battery_low}%</td>
                <td>{row.repeat_minutes}분</td>
                <td>{row.wear_alert_requested ? '요청됨' : '꺼짐'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
