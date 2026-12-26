import { useEffect, useState } from 'react'
import { request } from '../api.js'

const labels = { queued: '전송 대기', sending: '전송 중', accepted: '메일 서비스 접수', failed: '전송 실패', unknown: '결과 미확인' }

export default function TimerSetup({ token, email }) {
  const [info, setInfo] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let timer
    async function load() {
      try {
        const data = await request('/rest/v1/rpc/carelink_timer', { token, body: { action: 'status' }, signal: controller.signal })
        if (controller.signal.aborted) return
        setInfo(data)
        if (['queued','sending'].includes(data.state)) timer = setTimeout(load, 4000)
      } catch {
        if (!controller.signal.aborted) setMessage('연동 상태를 불러오지 못했습니다. 로그인과 연결 상태를 확인하세요.')
      }
    }
    load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [token, refresh])

  async function change(action) {
    setBusy(true)
    setMessage('')
    try {
      setInfo(await request('/rest/v1/rpc/carelink_timer', { token, body: { action }, signal: AbortSignal.timeout(10000) }))
      setRefresh(value => value + 1)
      if (action === 'test') setMessage('테스트를 요청했습니다. iPhone을 잠그고 메일 수신과 타이머 작동을 확인하세요.')
    } catch {
      setMessage(action === 'test' ? '발송하지 못했습니다. 발신 설정을 확인하고 1분 뒤 다시 시도하세요.' : '설정 변경에 실패했습니다. 테스트 메일을 먼저 확인하세요.')
    } finally { setBusy(false) }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(info.pattern); setMessage('제목 코드를 복사했습니다.') }
    catch { setMessage('아래 코드를 길게 눌러 직접 복사하세요.') }
  }
  return <section className="panel" aria-label="아이폰 타이머 연동">
    <div className="panel-head"><div><h2>아이폰 타이머 연동</h2>
      <p className="note">심박수·산소포화도·미착용 경고 메일을 받으면 단축어가 시계 앱의 타이머를 시작합니다. 메일이 지연되거나 자동화가 실행되지 않을 수 있어 기존 푸시도 켜 두세요.</p>
    </div></div>
    {info && <>
      <p role="status"><strong>{!info.ready ? '발신 설정 대기' : info.testOnly ? '테스트 전용' : !info.eligible ? '수신자 등록 필요' : info.enabled ? '연동 메일 켜짐' : '연동 메일 꺼짐'}</strong></p>
      {!info.ready && <p className="note">현재 이 계정으로 메일을 보낼 수 없습니다. 관리자가 발신 도메인 인증과 발송 설정을 완료해야 합니다.</p>}
      {info.testOnly && <p className="note">Resend 가입 주소로만 테스트할 수 있습니다. 실제 경고 메일은 발신 도메인 인증 후 사용할 수 있습니다.</p>}
      <p className="note">받는 주소 · {email}<br/>보낸 사람 · {info.sender || '설정 대기'}</p>
      <ol style={{ paddingLeft: 22, lineHeight: 1.8 }}>
        <li>아이폰 기본 Mail 앱에서 위 주소로 메일을 받도록 설정하세요.</li>
        <li>단축어 → 자동화 → + → 이메일에서 보낸 사람과 아래 ‘제목 포함’ 코드를 모두 지정하세요.</li>
        <li>‘즉시 실행’을 선택하고 ‘타이머 시작’ 동작을 1초로 설정하세요. 시계 앱에서 타이머 종료음을 선택하세요.</li>
        <li>테스트 메일로 잠금 상태에서 소리가 나는지 확인한 뒤 연동 메일을 켜세요.</li>
      </ol>
      <div className="controls"><code style={{ overflowWrap: 'anywhere' }}>{info.pattern}</code>
        <button className="button" onClick={copy}>제목 코드 복사</button></div>
      {!info.eligible && <p className="note">실제 경고를 받으려면 담당 착용자의 관리자 수신 이메일에 로그인 주소가 등록되어야 합니다.</p>}
      <div className="controls">
        <button className="button" disabled={busy || !info.ready} onClick={() => change('test')}>타이머 테스트 메일 보내기</button>
        {info.enabled ? <button className="button" disabled={busy} onClick={() => change('off')}>연동 메일 끄기</button> :
          <button className="button primary" disabled={busy || !info.ready || info.testOnly || !info.eligible || !info.passed} onClick={() => change('on')}>작동 확인 후 연동 켜기</button>}
      </div>
      {info.last && <p className="note">{info.test ? '테스트' : '경고'} · {new Date(info.last).toLocaleString('ko-KR')} · {labels[info.state]} · 아이폰 수신과 소리 재생은 직접 확인하세요.</p>}
    </>}
    {message && <p role="status" className="inline-status">{message}</p>}
    <button className="button" disabled={busy} onClick={() => { setMessage(''); setRefresh(v => v+1) }}>연동 상태 새로고침</button>
  </section>
}
