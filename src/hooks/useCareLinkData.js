import { useCallback, useEffect, useState } from 'react'
import { REFRESH_MS, request, empty, refreshSession, shareSnapshot, snapshot } from '../api.js'

/** A poll that has not answered by then is treated as failed. */
const POLL_TIMEOUT_MS = 30000

/**
 * Polls the server while signed in. On any failure the data is cleared rather
 * than kept, so an old value is never shown as the current one.
 */
export function useCareLinkData(auth, setAuth, onSignedOut) {
  const [data, setData] = useState(empty)
  const [lastSync, setLastSync] = useState(null)
  const [message, setMessage] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    if (!auth) return
    const controller = new AbortController()
    let timer, cutoff
    const finish = () => {
      controller.abort()
      onSignedOut('시연 시간이 종료되었습니다. 담당 계정으로 로그인해 주세요.', 'account')
    }
    async function refresh() {
      // A request that never answers must not leave old values on screen as if they were current.
      const attempt = new AbortController()
      const stop = () => attempt.abort()
      controller.signal.addEventListener('abort', stop)
      const limit = setTimeout(stop, POLL_TIMEOUT_MS)
      try {
        if (auth.expires_at && auth.expires_at * 1000 < Date.now() + 60000) {
          const next = await refreshSession(auth.refresh_token, attempt.signal)
          if (!controller.signal.aborted) setAuth(next)
          return
        }
        const start = performance.now()
        const next = auth.presentation
          ? await request('/rest/v1/rpc/carelink_live_view', { body: {}, signal: attempt.signal })
          : auth.viewerCode ? await shareSnapshot(auth.viewerCode, attempt.signal) : await snapshot(auth.access_token, attempt.signal)
        if (controller.signal.aborted) return
        if (auth.presentation) {
          const remaining = Number(next?.remaining_ms) - (performance.now() - start)
          if (!next?.authorized || !(remaining > 0)) { finish(); return }
          clearTimeout(cutoff)
          cutoff = setTimeout(finish, Math.min(3600000, remaining))
          next.alertsCapped = next.alerts.length >= 100
        }
        setData(next)
        setLastSync(new Date().toISOString())
        setMessage(next.people.length ? '' : '로그인 성공. 조회 권한 승인 대기 또는 배정된 거주인 없음 상태입니다. 최고관리자에게 권한 부여를 요청하세요.')
      } catch (error) {
        if (controller.signal.aborted) return
        setData(empty())
        setLastSync(null)
        if (error.status === 401) {
          onSignedOut(auth.viewerCode ? '접속 코드가 만료 또는 폐기되었습니다. 새 코드를 요청하세요.' : '로그인이 만료되었습니다. 다시 로그인해 주세요.', auth.viewerCode ? 'viewer' : 'account')
        } else {
          setMessage('데이터 조회 실패: 네트워크 또는 접근 권한을 확인해 주세요. 이전 값을 현재 값으로 표시하지 않습니다.')
        }
      } finally {
        clearTimeout(limit)
        controller.signal.removeEventListener('abort', stop)
        if (!controller.signal.aborted) timer = setTimeout(refresh, REFRESH_MS)
      }
    }
    refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
      clearTimeout(cutoff)
    }
  }, [auth, refreshKey, setAuth, onSignedOut])

  const refresh = useCallback(() => setRefreshKey(value => value + 1), [])
  const applySettings = useCallback(row => {
    setData(previous => ({ ...previous, settings: previous.settings.map(item => (item.participant_id === row.participant_id ? row : item)) }))
    setRefreshKey(value => value + 1)
  }, [])

  return { data, lastSync, message, refresh, applySettings }
}
