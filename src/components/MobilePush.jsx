import { useEffect, useState } from 'react'
import { applicationKey, deviceRequest, disablePush } from '../mobilePush.js'

const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const needsInstall = apple && !navigator.standalone && !window.matchMedia('(display-mode: standalone)').matches
const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export default function MobilePush({ token }) {
  const [device, setDevice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (needsInstall || !supported) return
    let canceled = false
    async function load(register = false) {
      if (register) await navigator.serviceWorker.register('/carelink-sw.js')
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      const config = await deviceRequest(token, 'status', subscription)
      if (!canceled) setDevice({ registration, subscription, ...config })
    }
    const refresh = () => {
      if (!document.hidden) load().catch(() => {})
    }
    document.addEventListener('visibilitychange', refresh)
    const timer = window.setInterval(refresh, 15000)
    load(true).catch(() => {
      if (!canceled) setMessage('푸시 설정을 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.')
    })
    return () => {
      canceled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [token, revision])

  async function change(action) {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'remove') {
        await disablePush(token)
        setDevice({ ...device, active: false, subscription: null })
        setMessage('이 기기의 모바일 알림을 껐습니다.')
      } else if (action === 'delayed') {
        const config = await deviceRequest(token, action, device.subscription)
        setDevice({ ...device, ...config })
        setMessage('지금 화면을 잠그세요. 약 15~25초 뒤 기본 알림음으로 테스트 푸시를 보냅니다.')
      } else if (action === 'test') {
        await deviceRequest(token, 'test', device.subscription)
        setMessage('푸시 전송을 요청했습니다. 휴대폰 알림 센터를 확인하세요. 선택한 경고음은 웹 경고 알림에서 테스트하세요.')
      } else {
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') {
          setMessage('휴대폰 알림 설정에서 CareLink 알림을 허용해 주세요.')
          return
        }
        const subscription = await device.registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: applicationKey(device.key),
        })
        try {
          const config = await deviceRequest(token, 'save', subscription)
          setDevice({ ...device, ...config, subscription })
          setMessage('모바일 알림을 켰습니다. 푸시 테스트로 수신을 확인하세요.')
        } catch (error) {
          await subscription.unsubscribe()
          throw error
        }
      }
    } catch {
      setMessage(action === 'delayed' ? '예약하지 못했습니다. 마지막 테스트 후 30초 뒤 다시 시도하세요.' : action === 'test' ? '테스트 요청에 실패했습니다. 15초 후 다시 시도하세요.' : '알림 설정에 실패했습니다. 권한과 연결을 확인하고 다시 시도하세요.')
      setRevision(value => value + 1)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel" aria-label="모바일 알림">
      <div className="panel-head">
        <div>
          <h2>모바일 알림</h2>
          <p className="note">푸시 알림은 휴대폰의 기본 알림음을 사용합니다. 선택한 경고음과 반복 간격은 CareLink 화면이 열려 있을 때 적용됩니다. 로그아웃하면 이 기기의 구독이 해제됩니다.</p>
        </div>
      </div>
      {apple && !needsInstall && <p className="note">소리가 안 들리면 설정 → 알림 → CareLink에서 알림 허용과 사운드를 켜고 무음 모드와 집중 모드를 확인하세요.</p>}
      {needsInstall ? <p className="note">iOS 16.4 이상에서 Safari 공유 → 홈 화면에 추가 후, 홈 화면의 CareLink 아이콘으로 열어 주세요.</p>
        : !supported ? <p className="note">이 브라우저는 웹 푸시를 지원하지 않습니다.</p>
        : !device ? (message ? <button className="button" onClick={() => { setMessage(''); setRevision(value => value + 1) }}>다시 시도</button> : <p>알림 설정 확인 중…</p>)
        : <div className="controls">
          {device.active ? <>
            <button className="button primary" disabled={busy || !device.allowed || Boolean(device.due)} onClick={() => change('delayed')}>{device.due ? '테스트 발송 대기 중' : '잠금 화면 테스트 예약'}</button>
            <button className="button primary" disabled={busy || !device.allowed} onClick={() => change('test')}>기본 알림음 푸시 테스트</button>
            <button className="button" disabled={busy} onClick={() => change('remove')}>모바일 알림 끄기</button>
          </> : device.allowed ? <button className="button primary" disabled={busy || !device.key} onClick={() => change('save')}>모바일 알림 켜기</button>
            : <p className="note">거주인 조회 권한이 있는 계정에서 사용할 수 있습니다.</p>}
        </div>}
      {device?.active && <>
        <p className="note">심박수·산소포화도·미착용 경고가 계속되면 첫 푸시 약 1분과 3분 뒤에 다시 보냅니다. 확인 완료를 누르면 내 계정의 해당 건만 중단됩니다. 새 경고는 별도로 전송됩니다.</p>
        <details>
          <summary>이 기기의 최근 푸시 발송 기록</summary>
          <p className="note">최근 7일 중 최대 5건입니다. 푸시 서비스 접수만으로 소리 재생 여부를 알 수 없습니다.</p>
          {!device.recent?.length && <p className="note">아직 발송 기록이 없습니다.</p>}
          {device.recent?.map((item, index) => <p className="note" key={index}>
            {new Date(item.sent).toLocaleString('ko-KR')} · {item.test ? '테스트' : '경고'} ·
            {{ accepted: ' 푸시 서비스 접수', failed: ' 발송 실패', pending: ' 발송 확인 중', unknown: ' 결과 미확인' }[item.delivery]}
            {item.ack_at && ' · 내 계정 확인 ' + new Date(item.ack_at).toLocaleTimeString('ko-KR')}
          </p>)}
        </details>
      </>}
      {message && <p className="inline-status" role="status">{message}</p>}
    </section>
  )
}
