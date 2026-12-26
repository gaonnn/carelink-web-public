import { isDemo } from '../cloudConfig.js'
import { useEffect, useState } from 'react'
import SignupForm from '../SignupForm.jsx'
import { shareSnapshot, signIn } from '../api.js'
import { Logo } from '../components/Icon.jsx'

const modes = [
  { id: 'account', label: '계정 로그인', title: '로그인', intro: '담당 계정으로 로그인해 생체신호를 확인하세요.' },
  { id: 'viewer', label: '코드 접속', title: '코드로 접속', intro: '관리자가 발급한 접속 코드를 입력하세요.' },
  { id: 'signup', label: '회원가입', title: '회원가입', intro: 'CareLink에서 사용할 계정을 만드세요.' },
]

const authFragment = () => new URLSearchParams(window.location.hash.slice(1))
const hasAuthFragment = fragment => fragment.has('access_token') || fragment.has('error_code')

/** Message for someone arriving from the e-mail confirmation link. */
function fragmentMessage() {
  const fragment = authFragment()
  if (!hasAuthFragment(fragment)) return ''
  if (fragment.get('type') === 'signup' || fragment.get('type') === 'email') return '이메일 인증 링크를 확인했습니다. 이메일과 비밀번호로 로그인하세요.'
  if (fragment.has('error_code')) return '이메일 인증 링크가 만료되었거나 유효하지 않습니다. 다시 가입 또는 인증을 요청하세요.'
  return ''
}

export default function AccessPage({ onAuth, notice, initialMode = 'account' }) {
  const [mode, setMode] = useState(initialMode)
  const [message, setMessage] = useState(() => notice || fragmentMessage())
  const [busy, setBusy] = useState(false)
  const current = modes.find(item => item.id === mode)

  useEffect(() => {
    // Never leave a confirmation token in the address bar.
    if (hasAuthFragment(authFragment())) window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }, [])

  function switchMode(next) {
    setMode(next)
    setMessage('')
  }
  async function login(event) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    setBusy(true)
    setMessage('')
    try {
      const session = await signIn(String(fields.get('email')).trim(), fields.get('password'))
      form.reset()
      onAuth(session)
    } catch (error) {
      setMessage(error.authCode === 'email_not_confirmed' ? '이메일 인증을 완료한 후 로그인해 주세요.' : '로그인 실패: CareLink 계정과 네트워크를 확인해 주세요.')
      setBusy(false)
    }
  }
  async function loginViewer(event) {
    event.preventDefault()
    const form = event.currentTarget
    const code = String(new FormData(form).get('accessCode') || '').trim()
    setBusy(true)
    setMessage('')
    try {
      await shareSnapshot(code)
      form.reset()
      onAuth({ viewerCode: code })
    } catch (error) {
      setMessage(error.status === 401 ? '접속 코드가 올바르지 않거나 만료·폐기되었습니다.' : '접속 실패: 네트워크를 확인하세요.')
      setBusy(false)
    }
  }

  return (
    <div className="access-shell">
      <main className="access-layout">
        <div className="access-brand"><Logo size={44} /><span>CareLink</span></div>
        <section className="access-card">
          <h1>{current.title}</h1>
          <p className="access-intro">{isDemo ? '가상 데이터로 체험할 수 있습니다. 실제 계정 정보는 입력하지 마세요.' : current.intro}</p>
          <div className="access-tabs" role="group" aria-label="접속 방법">
            {modes.map(item => (
              <button type="button" key={item.id} className={mode === item.id ? 'active' : ''} aria-pressed={mode === item.id} disabled={busy} onClick={() => switchMode(item.id)}>{item.label}</button>
            ))}
          </div>
          {mode === 'signup' && (isDemo
            ? <p className="note">데모에서는 계정을 만들지 않습니다. 계정 로그인 탭에서 시연 접속을 선택하세요.</p>
            : <SignupForm onBack={() => switchMode('account')} />)}
          {mode === 'viewer' && (
            <form className="form" onSubmit={loginViewer}>
              <label>조회 전용 접속 코드<input className="input share-code" name="accessCode" type="password" autoComplete="off" spellCheck={false} maxLength={67} required placeholder="CL-…" /></label>
              <button type="submit" className="button primary block" disabled={busy}>{busy ? '접속 중…' : '모니터링 접속'}</button>
            </form>
          )}
          {mode === 'account' && (
            <form className="form" onSubmit={login}>
              <label>이메일<input className="input" name="email" type="email" autoComplete="username" required /></label>
              <label>비밀번호<input className="input" name="password" type="password" autoComplete="current-password" required /></label>
              <button type="submit" className="button primary block" disabled={busy}>{busy ? '로그인 중…' : '로그인'}</button>
            </form>
          )}
          {mode !== 'signup' && <button className="button block live-entry" type="button" disabled={busy}
            onClick={() => onAuth({ presentation: true })}>시연 접속</button>}
          {message && <p role="status" className="inline-status">{message}</p>}
        </section>
        <p className="access-foot">{isDemo ? '시연 접속을 누르면 로그인 없이 대시보드를 볼 수 있습니다.' : '시연 시간에만 로그인 없이 모니터링 화면을 조회할 수 있습니다.'}</p>
      </main>
    </div>
  )
}
