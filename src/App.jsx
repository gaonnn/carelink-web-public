import { isDemo } from './cloudConfig.js'
import { disablePush } from './mobilePush.js'
import { Component, useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'
import { signOut } from './api.js'
import { AlarmPopup } from './components/Alarms.jsx'
import Icon, { Logo } from './components/Icon.jsx'
import { AboveDialogs } from './components/Modal.jsx'
import { useBrowserAlarms } from './hooks/useBrowserAlarms.js'
import { useCareLinkData } from './hooks/useCareLinkData.js'
import { formatClock, formatTime } from './lib/format.js'
import { buildModel } from './lib/model.js'
import AccessPage from './pages/AccessPage.jsx'
import AlertsPage from './pages/AlertsPage.jsx'
import DashboardPage from './pages/DashboardPage.jsx'
import ResidentDetail from './pages/ResidentDetail.jsx'
import { DeviceDialog, ResidentEditor } from './pages/ResidentDialogs.jsx'
import ResidentsPage from './pages/ResidentsPage.jsx'
import SettingsPage from './pages/SettingsPage.jsx'

const menu = [
  { id: 'dashboard', label: '대시보드', icon: 'dashboard', title: '전체 거주인 현황', description: '거주인별 최신 생체신호와 상태를 한눈에 확인합니다.' },
  { id: 'residents', label: '거주인 관리', icon: 'users', title: '거주인 관리', description: '거주인 정보와 연결된 수집 기기를 확인하고 관리합니다.' },
  { id: 'alerts', label: '알림 내역', icon: 'bell', title: '알림 내역', description: '생체신호 이상이 감지되어 저장된 알림 기록입니다.' },
  { id: 'settings', label: '설정', icon: 'settings', title: '설정', description: '알림 기준, 관리자, 측정 기록, 기기 상태를 확인하고 설정합니다.' },
]

const backgroundKey = 'carelink.dashboard.background'
const defaultBackground = '#eef6ff'
const previousDefaultBackground = '#f3f6f8'
/** Without a successful poll for this long, the screen says so instead of looking live. */
const SYNC_LATE_MS = 20000
function readBackground() {
  try {
    const saved = localStorage.getItem(backgroundKey)
    return /^#[0-9a-f]{6}$/i.test(saved) && saved.toLowerCase() !== previousDefaultBackground ? saved : defaultBackground
  } catch {
    return defaultBackground
  }
}

function Workspace({ auth, setAuth, onSignedOut }) {
  const [page, setPage] = useState('dashboard')
  const [settingsTab, setSettingsTab] = useState('alerts')
  const [detailId, setDetailId] = useState('')
  const [dialog, setDialog] = useState(null)
  const [toast, setToast] = useState('')
  const [background, setBackground] = useState(readBackground)
  const [clock, setClock] = useState(() => Date.now())
  const { data, lastSync, message, refresh, applySettings } = useCareLinkData(auth, setAuth, onSignedOut)

  const ready = Boolean(lastSync)
  // Ages and statuses are measured against the last successful sync.
  const now = lastSync ? Date.parse(lastSync) : 0
  const model = useMemo(() => buildModel(data, now), [data, now])
  const alarm = useBrowserAlarms({ token: isDemo || auth.viewerCode || auth.presentation ? null : auth.access_token, accountId: auth.presentation ? 'presentation' : auth.user?.id, alerts: data.alerts, ready: ready && !data.unavailable.includes('carelink_alerts') })

  const syncLate = ready && clock - now > SYNC_LATE_MS

  const isViewer = Boolean(auth.presentation || auth.viewerCode)
  const canManage = !isViewer && Boolean(data.management?.can_manage)
  const current = menu.find(item => item.id === page) || menu[0]
  const role = isViewer ? '조회 전용 접속' : data.management?.can_manage ? '최고관리자' : data.management?.is_monitor ? '전체 조회 관리자' : ready ? '배정 거주인 조회' : '권한 확인 중'
  const account = auth.presentation ? '시연 접속' : isViewer ? '접속 코드 사용 중' : auth.user?.email || '로그인 계정'

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 3200)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 5000)
    return () => clearInterval(timer)
  }, [])

  function changeBackground(color) {
    setBackground(color)
    try {
      localStorage.setItem(backgroundKey, color)
    } catch {
      // Apply the colour for this session when storage is unavailable.
    }
  }
  function logout() {
    if (!isViewer && !isDemo) {
      const token = auth.access_token
      disablePush(token).catch(() => {}).finally(() => signOut(token))
    }
    onSignedOut('', isViewer && !auth.presentation ? 'viewer' : 'account')
  }
  function changePage(next) {
    setPage(next)
    window.scrollTo(0, 0)
  }
  const openResident = id => setDetailId(id)
  const openEditor = id => {
    const resident = model.byId.get(id)
    if (resident) setDialog({ type: 'edit', resident })
  }
  const openDevice = id => setDialog({ type: 'device', id })

  return (
    <div className="app-shell" style={{ '--page-bg': background }} data-custom-bg={background !== defaultBackground ? 'true' : undefined}>
      <aside className="sidebar">
        <div className="brand"><Logo size={40} /><span>CareLink</span></div>
        <nav className="nav-menu" aria-label="주 메뉴">
          {menu.map(item => (
            <button key={item.id} type="button" className={'nav-item' + (page === item.id ? ' active' : '')} aria-current={page === item.id ? 'page' : undefined} onClick={() => changePage(item.id)}>
              <Icon name={item.icon} size={22} />
              <span>{item.label}</span>
              {item.id === 'alerts' && alarm.queue.length > 0 && <span className="nav-badge" aria-label={'새 알림 ' + alarm.queue.length + '건'}>{alarm.queue.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="account">
            <strong title={account}>{account}</strong>
            <small>{role}</small>
          </div>
          <button type="button" className="nav-item logout" onClick={logout}><Icon name="logout" size={20} /><span>{auth.presentation ? '시연 나가기' : '로그아웃'}</span></button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <p className="eyebrow">CARELINK 모니터링</p>
            <h1>{current.title}</h1>
            <p className="page-description">{current.description}</p>
          </div>
          <div className="topbar-tools">
            <span className={'sync-chip' + (syncLate ? ' late' : ready ? ' on' : '')} title="한국 시간 기준" role={syncLate ? 'status' : undefined}>
              <span className="sync-dot" aria-hidden="true" />
              {syncLate ? `갱신 지연 · 마지막 조회 ${formatClock(lastSync)}` : ready ? `${formatClock(lastSync)} 조회 · 5초마다 갱신` : '기록 조회 중…'}
            </span>
            <button type="button" className="icon-button" onClick={refresh} aria-label="지금 새로고침" title="지금 새로고침"><Icon name="refresh" size={18} /></button>
            <button type="button" className={'chip-button' + (alarm.sound ? ' on' : '')} onClick={alarm.sound ? alarm.disableSound : alarm.enableSound} aria-pressed={alarm.sound} title="새 서버 알림이 오면 이 브라우저에서 경고음을 냅니다">
              <Icon name={alarm.sound ? 'volume' : 'volumeOff'} size={17} />{alarm.sound ? '경고음 켜짐' : '경고음 꺼짐'}
            </button>
            <span className="badge">{isDemo ? '가상 데이터' : '검증용 화면'}</span>
          </div>
        </header>

        <p className="research-note"><Icon name="info" size={15} />연구 검증용 화면입니다. 수치는 검증 전 후보값이며, 측정 시각은 기록 시각일 뿐 기기 연결 상태나 응급상황을 보장하지 않습니다. 의료적 판단에 사용하지 마세요.</p>
        {isViewer && <p className="inline-status">{auth.presentation ? '시연 접속 · 조회 전용' : '조회 전용 접속'}{data.expires_at && ' · 종료 ' + formatTime(data.expires_at)}</p>}
        {message && <p role="status" className="inline-status warning">{message}</p>}
        {alarm.message && !(page === 'settings' && settingsTab === 'alerts') && <p role="status" className="inline-status">{alarm.message}</p>}
        {data.unavailable.length > 0 && <p role="status" className="inline-status warning">일부 항목을 조회하지 못했습니다. 해당 정보는 화면에 '조회 불가'로 표시됩니다: {data.unavailable.join(', ')}</p>}

        {page === 'dashboard' && <DashboardPage model={model} now={now} ready={ready} isViewer={isViewer} onOpen={openResident} />}
        {page === 'residents' && <ResidentsPage model={model} now={now} ready={ready} canManage={canManage} isViewer={isViewer} onOpen={openResident} onEdit={openEditor} onDevice={openDevice} />}
        {page === 'alerts' && <AlertsPage alerts={data.alerts} capped={data.alertsCapped} names={model.names} now={now} ready={ready} unavailable={data.unavailable.includes('carelink_alerts')} onOpenResident={openResident} />}
        {page === 'settings' && (
          <SettingsPage
            tab={settingsTab}
            onTab={setSettingsTab}
            model={model}
            data={data}
            now={now}
            ready={ready}
            auth={auth}
            isViewer={isViewer}
            alarm={alarm}
            onSettingsSaved={applySettings}
            background={background}
            defaultBackground={defaultBackground}
            onBackground={changeBackground}
          />
        )}
      </main>

      {detailId && (
        <ResidentDetail
          resident={model.byId.get(detailId)}
          alerts={data.alerts}
          now={now}
          ready={ready}
          lastSync={lastSync}
          canManage={canManage}
          isViewer={isViewer}
          alertsCapped={data.alertsCapped}
          onClose={() => setDetailId('')}
          onEdit={openEditor}
          onDevice={openDevice}
          onAllAlerts={() => { setDetailId(''); changePage('alerts') }}
        />
      )}
      {dialog?.type === 'edit' && (
        <ResidentEditor
          resident={dialog.resident}
          token={auth.access_token}
          onSaved={text => { refresh(); setToast(text) }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'device' && <DeviceDialog resident={model.byId.get(dialog.id) || null} onClose={() => setDialog(null)} />}

      {/* An open window makes the page behind it inert, so these move into it. */}
      <AboveDialogs>
        <AlarmPopup alarm={alarm} names={model.names} />
        {toast && <div className="toast" role="status">{toast}</div>}
      </AboveDialogs>
    </div>
  )
}

/** Shows a message instead of a blank page if a screen fails on unexpected data. */
class ErrorBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="access-shell">
        <main className="access-layout">
          <div className="access-brand"><Logo size={44} /><span>CareLink</span></div>
          <section className="access-card" role="alert">
            <h1>화면을 표시하지 못했습니다</h1>
            <p className="access-intro">예상하지 못한 데이터 때문에 화면 표시가 중단되었습니다. 지금 보이는 값은 없으며, 새로고침 후 다시 로그인해 주세요. 계속되면 아래 내용을 관리자에게 알려 주세요.</p>
            <p className="inline-status error">{String(this.state.error?.message || this.state.error)}</p>
            <button type="button" className="button primary" onClick={() => window.location.reload()}>새로고침</button>
          </section>
        </main>
      </div>
    )
  }
}

export default function App({ initialAuth = null }) {
  const [auth, setAuth] = useState(initialAuth)
  const [notice, setNotice] = useState('')
  const [accessMode, setAccessMode] = useState('account')
  const signedOut = useCallback((message, mode = 'account') => {
    setAuth(null)
    setNotice(message || '')
    setAccessMode(mode)
  }, [])

  return (
    <ErrorBoundary>
      {auth
        ? <Workspace auth={auth} setAuth={setAuth} onSignedOut={signedOut} />
        : <AccessPage notice={notice} initialMode={accessMode} onAuth={session => { setNotice(''); setAuth(session) }} />}
    </ErrorBoundary>
  )
}
