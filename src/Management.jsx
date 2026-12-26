import { useEffect, useState } from 'react'
import { manage } from './api.js'

/** Owner-only: grant or revoke the "see every resident" monitoring role. */
export function AdminManagement({ token, access }) {
  const [admins, setAdmins] = useState([])
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [loaded, setLoaded] = useState(false)
  const canManage = Boolean(access?.can_manage)

  useEffect(() => {
    if (!canManage) return
    const controller = new AbortController()
    manage(token, { p_action: 'list' }, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return
        setAdmins(result.admins || [])
        setLoaded(true)
        setMessage('')
      })
      .catch(error => {
        if (!controller.signal.aborted) setMessage(error.message)
      })
    return () => controller.abort()
  }, [token, canManage])

  async function change(action, target) {
    setBusy(true)
    setMessage('')
    try {
      const result = await manage(token, { p_action: action, p_email: target.trim() })
      setAdmins(result.admins || [])
      if (action === 'grant') setEmail('')
      setMessage(action === 'grant' ? '전체 모니터링 권한을 부여했습니다.' : '전체 모니터링 권한을 회수했습니다.')
    } catch (error) {
      setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <div className="panel-head"><div><h2>관리자 관리</h2></div></div>
      {!access ? (
        <p role="status" className="inline-status">권한 확인 중 또는 조회 실패</p>
      ) : !canManage ? (
        <p className="note">현재 계정은 {access.is_monitor ? '전체 모니터링 조회' : '배정된 거주인 조회'} 권한입니다. 관리자 등록·회수는 최고관리자만 가능합니다.</p>
      ) : (
        <>
          <p className="note">사이트에서 회원가입하고 이메일 인증까지 완료한 계정의 이메일을 입력해 전체 모니터링 조회 권한을 승인합니다. 권한 부여 전에는 생체신호 데이터에 접근할 수 없습니다.</p>
          <form className="controls form-inline" onSubmit={event => { event.preventDefault(); change('grant', email) }}>
            <label>관리자 이메일<input className="input" type="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} placeholder="name@example.com" /></label>
            <button className="button primary" type="submit" disabled={busy || !loaded}>관리자 등록</button>
          </form>
          <p className="note">조회 관리자는 모든 현재 및 향후 거주인을 볼 수 있습니다. 최고관리자 권한, 데이터 수정 및 기기 등록 권한은 자동 부여되지 않습니다.</p>
          {loaded ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>이메일</th><th>권한</th><th>관리</th></tr></thead>
                <tbody>
                  {admins.map(admin => (
                    <tr key={admin.email}>
                      <td>{admin.email}</td>
                      <td>{admin.role === 'owner' ? '최고관리자' : '전체 조회 관리자'}</td>
                      <td>{admin.role === 'owner' ? '보호됨' : (
                        <button type="button" className="button" disabled={busy} onClick={() => { if (window.confirm(admin.email + '의 전체 모니터링 권한을 회수할까요? 별도 배정 권한은 유지됩니다.')) change('revoke', admin.email) }}>권한 회수</button>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="note">관리자 목록 조회 중 또는 실패</p>}
          {message && <p role="status" className="inline-status">{message}</p>}
        </>
      )}
    </section>
  )
}
