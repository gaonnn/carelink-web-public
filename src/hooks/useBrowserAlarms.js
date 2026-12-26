import { displayAlertTitle } from '../lib/format.js'
import { request } from '../api.js'

const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
function pcTest(token, action, ticket = null) {
  return request('/rest/v1/rpc/carelink_pc_test', {
    token, body: { p_action: action, p_ticket: ticket }, signal: AbortSignal.timeout(5000),
  })
}
import { useCallback, useEffect, useRef, useState } from 'react'
import { newAlarmRows } from '../alarmLogic.js'

import { alarmSounds, playTone, readSound, stopTone } from '../alarmSounds.js'

const DEFAULT_VOLUME = 70

/**
 * Browser-side sound, popup and desktop notification for server alerts that
 * arrive after the first load. Lives at the top of the app so the sound keeps
 * working while the user moves between menus.
 */
export function useBrowserAlarms({ alerts, ready, token, accountId }) {
  const seen = useRef(new Set())
  const baseline = useRef(false)
  const context = useRef(null)
  const gain = useRef(null)
  const playing = useRef(null)
  const preferenceKey = 'carelink.alarm.sound.' + (accountId || 'viewer')
  const [tone, setTone] = useState(() => readSound(preferenceKey))
  const [previewing, setPreviewing] = useState(false)
  const previewId = useRef(0)
  const volumeRef = useRef(DEFAULT_VOLUME / 100)
  const desktopRef = useRef(false)
  const [queue, setQueue] = useState([])
  const [sound, setSound] = useState(false)
  const [retry, setRetry] = useState(0)
  const [blocked, setBlocked] = useState(false)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(DEFAULT_VOLUME)
  const intervalKey = preferenceKey + '.interval'
  const [intervalSec, updateInterval] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(intervalKey))
      if (Number.isInteger(saved) && saved >= 1 && saved <= 60) return saved
    } catch { /* Storage may be disabled. */ }
    return 8
  })
  function setIntervalSec(value) {
    if (!Number.isFinite(value)) return
    const seconds = Math.min(60, Math.max(1, Math.round(value)))
    updateInterval(seconds)
    try {
      localStorage.setItem(intervalKey, String(seconds))
    } catch {
      setMessage('반복 간격이 현재 세션에만 적용됩니다.')
    }
  }
  const [desktop, setDesktop] = useState(false)
  const [message, setMessage] = useState('')
  const [confirmed, setConfirmed] = useState([])
  const [test, setTest] = useState(false)
  const lastTicket = useRef(null)
  const [sending, setSending] = useState(false)
  const [pcMessage, setPcMessage] = useState('')
  const active = queue.length > 0 || test

  async function sendPcTest() {
    setSending(true)
    setPcMessage('PC 응답을 기다리고 있습니다…')
    try {
      const { ticket } = await pcTest(token, 'send')
      if (!ticket) {
        setPcMessage('이전 요청에서 15초가 지난 뒤 다시 시도하세요.')
        return
      }
      for (let i = 0; i < 6; i++) {
        await new Promise(resolve => window.setTimeout(resolve, 2000))
        const status = await pcTest(token, 'poll')
        if (status.ticket === ticket && status.played) {
          setPcMessage('PC 브라우저에서 테스트 재생을 마쳤습니다. 소리가 없다면 PC 출력 장치와 음량을 확인하세요.')
          return
        }
      }
      setPcMessage('PC 재생 확인이 없습니다. 같은 계정으로 PC 화면을 열고 경고음을 켠 뒤 다시 시도하세요.')
    } catch {
      setPcMessage('PC 테스트 연결을 확인할 수 없습니다. 네트워크와 로그인을 확인하세요.')
    } finally {
      setSending(false)
    }
  }

  useEffect(() => {
    if (!token || mobile || !sound || muted || active || previewing || !volume) return
    let stopped = false
    let busy = false
    const poll = async () => {
      if (busy) return
      busy = true
      try {
        const { ticket, played } = await pcTest(token, 'poll')
        if (!ticket || stopped || played || ticket === lastTicket.current) return
        if (context.current?.state !== 'running') await resumeAudio(context.current)
        if (stopped) return
        lastTicket.current = ticket
        setPcMessage('같은 계정에서 보낸 PC 경고음 테스트입니다.')
        playTone(context.current, gain.current, playing, tone, () => {
          pcTest(token, 'ack', ticket).catch(() => {})
        }, intervalSec)
      } catch {
        if (!stopped) setPcMessage('PC 테스트 연결 또는 재생 실패 · 경고음을 다시 켜 주세요.')
      } finally {
        busy = false
      }
    }
    poll()
    const timer = window.setInterval(poll, 4000)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [token, sound, muted, active, previewing, volume, tone, intervalSec])

  const notify = useCallback((count, isTest = false) => {
    if (!desktopRef.current || !('Notification' in window) || Notification.permission !== 'granted') return
    try {
      const notification = new Notification(isTest ? 'CareLink 알림 테스트' : 'CareLink 연구용 모니터링 알림', {
        body: isTest ? '테스트 메시지입니다. 실제 이상 신호가 아닙니다.' : '새 확인 대상 기록 ' + count + '건. CareLink 화면에서 확인하세요.',
        tag: 'carelink-browser-' + (isTest ? 'test' : 'alert'),
        silent: true,
      })
      notification.onclick = () => {
        window.focus()
        notification.close()
      }
    } catch {
      setMessage('PC 알림 표시 실패: 화면 알림을 확인하세요.')
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    if (!baseline.current) {
      // Alerts that already existed at sign-in are history, not new alarms.
      for (const row of alerts) seen.current.add(String(row.id))
      baseline.current = true
      return
    }
    const fresh = newAlarmRows(alerts, seen.current, Date.now())
    if (!fresh.length) return
    setQueue(previous => [...fresh, ...previous])
    notify(fresh.length)
  }, [alerts, ready, notify])

  useEffect(() => {
    if (!active) return
    cancelPreview()
    if (!sound || muted) return
    if (gain.current) gain.current.gain.value = volumeRef.current
    let disposed = false
    let pending = false
    const ring = async () => {
      if (disposed || pending) return
      pending = true
      try {
        const audio = context.current
        if (audio?.state !== 'running') await resumeAudio(audio)
        if (disposed || audio !== context.current) return
        setBlocked(false)
        playTone(audio, gain.current, playing, tone, undefined, intervalSec)
      } catch {
        if (!disposed) setBlocked(true)
      } finally {
        pending = false
      }
    }
    const recover = () => {
      if (document.visibilityState === 'visible' &&
          (!playing.current || context.current?.state !== 'running')) ring()
    }
    document.addEventListener('visibilitychange', recover)
    window.addEventListener('pageshow', recover)
    ring()
    const timer = window.setInterval(ring, intervalSec * 1000)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', recover)
      window.removeEventListener('pageshow', recover)
      window.clearInterval(timer)
      stopTone(playing)
    }
  }, [active, sound, muted, intervalSec, tone, retry])

  useEffect(() => () => {
    stopTone(playing)
    previewId.current += 1
    const current = context.current
    if (current && current.state !== 'closed') current.close().catch(() => {})
    context.current = null
    gain.current = null
  }, [])

  async function resumeAudio(audio) {
    let timer
    try {
      await Promise.race([
        audio.resume(),
        new Promise((_, reject) => { timer = window.setTimeout(() => reject(Error('blocked')), 2500) }),
      ])
      if (audio.state !== 'running' || context.current !== audio) throw Error('blocked')
    } finally {
      window.clearTimeout(timer)
    }
  }

  async function prepareAudio() {
    try {
      if (mobile && navigator.audioSession) navigator.audioSession.type = 'playback'
    } catch { /* Use the browser's default audio route. */ }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) throw Error('unsupported')
    if (!context.current || context.current.state === 'closed') {
      context.current = new AudioContextClass()
      gain.current = context.current.createGain()
      gain.current.connect(context.current.destination)
    }
    const audio = context.current
    await resumeAudio(audio)
    setBlocked(false)
    gain.current.gain.value = volumeRef.current
  }

  function cancelPreview() {
    previewId.current += 1
    stopTone(playing)
    setPreviewing(false)
  }

  function chooseTone(id) {
    const choice = alarmSounds.find(item => item.id === id)
    if (!choice || active) return
    cancelPreview()
    setTone(choice)
    try {
      localStorage.setItem(preferenceKey, id)
      setMessage('')
    } catch {
      setMessage('이 브라우저에서는 선택한 경고음이 현재 세션에만 적용됩니다.')
    }
  }

  async function previewTone() {
    if (active) return
    if (previewing) return cancelPreview()
    const id = ++previewId.current
    setPreviewing(true)
    setMessage('')
    try {
      await prepareAudio()
      if (id !== previewId.current) return
      playTone(context.current, gain.current, playing, tone, () => setPreviewing(false), intervalSec)
    } catch {
      if (id !== previewId.current) return
      setPreviewing(false)
      setMessage('미리듣기 실패 · 브라우저 소리 재생 권한을 확인하세요.')
    }
  }

  async function enableSound(forTest = false) {
    setMessage('')
    cancelPreview()
    try {
      await prepareAudio()
      if (active) setRetry(value => value + 1)
      setSound(true)
      setMuted(false)
      if (!active && forTest !== true) playTone(context.current, gain.current, playing, tone, undefined, intervalSec)
    } catch {
      setSound(false)
      setMessage('경고음 활성화 실패: 브라우저 소리 재생 권한을 확인하세요.')
    }
  }
  function disableSound() {
    cancelPreview()
    if (gain.current) gain.current.gain.value = 0
    setSound(false)
    setBlocked(false)
    setMuted(false)
  }
  function changeVolume(next) {
    setVolume(next)
    volumeRef.current = next / 100
    if (gain.current && (previewing || (sound && !muted))) gain.current.gain.value = volumeRef.current
  }
  async function enableDesktop() {
    try {
      if (!('Notification' in window)) {
        setMessage('이 브라우저는 데스크톱 알림을 지원하지 않습니다.')
        return
      }
      const permission = await Notification.requestPermission()
      desktopRef.current = permission === 'granted'
      setDesktop(permission === 'granted')
      setMessage(permission === 'granted' ? '이 탭의 PC 알림 활성화 완료' : 'PC 알림 권한이 허용되지 않았습니다.')
    } catch {
      desktopRef.current = false
      setDesktop(false)
      setMessage('PC 알림을 활성화할 수 없습니다.')
    }
  }
  function disableDesktop() {
    desktopRef.current = false
    setDesktop(false)
  }
  function mute() {
    stopTone(playing)
    if (gain.current) gain.current.gain.value = 0
    setMuted(true)
  }
  function unmute() {
    if (gain.current) gain.current.gain.value = volumeRef.current
    setMuted(false)
  }
  const [ackError, setAckError] = useState('')
  const acknowledged = useRef(new Set())
  const latest = useRef([])
  useEffect(() => { latest.current = alerts }, [alerts])
  useEffect(() => {
    if (!token || !ready) return
    let stopped = false
    let loading = false
    async function sync() {
      if (loading || document.hidden) return
      loading = true
      try {
        const result = await request('/rest/v1/rpc/carelink_push_inbox', {
          token, body: {}, signal: AbortSignal.timeout(8000),
        })
        if (stopped) return
        for (const id of result.acked) acknowledged.current.add(id)
        const pending = latest.current.filter(row => result.pending.includes(String(row.id)) &&
          !acknowledged.current.has(String(row.id)))
        setQueue(previous => {
          const keep = previous.filter(row => !acknowledged.current.has(String(row.id)))
          const extra = pending.filter(row => !keep.some(item => String(item.id) === String(row.id)))
          return !extra.length && keep.length === previous.length ? previous : [...extra, ...keep]
        })
      } catch {
        // Continue receiving new alerts through the main dashboard even when inbox sync fails.
      } finally { loading = false }
    }
    sync()
    const timer = window.setInterval(sync, 12000)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
    }
  }, [token, ready])

  async function acknowledge(row) {
    setAckError('')
    if (token) {
      try {
        await request('/rest/v1/rpc/carelink_push_inbox', {
          token, body: { ack_id: row.id }, signal: AbortSignal.timeout(8000),
        })
        acknowledged.current.add(String(row.id))
      } catch {
        setAckError('확인을 저장하지 못했습니다. 연결을 확인하고 다시 눌러 주세요.')
        return
      }
    }
    setQueue(previous => previous.filter(item => String(item.id) !== String(row.id)))
    setConfirmed(previous => [{ id: row.id, title: displayAlertTitle(row), at: new Date().toISOString() }, ...previous].slice(0, 5))
  }
  async function startTest() {
    await enableSound(true)
    setTest(true)
    setMuted(false)
    if (gain.current && sound) gain.current.gain.value = volumeRef.current
    notify(1, true)
  }

  return {
    ackError, mobile, canSend: Boolean(token), sendPcTest, sending, pcMessage, blocked, tone, chooseTone, previewTone, previewing,
    ready, queue, test, active, sound, muted, volume, intervalSec, desktop, message, confirmed,
    enableSound, disableSound, changeVolume, setIntervalSec, enableDesktop, disableDesktop, mute, unmute, acknowledge, startTest,
    endTest: () => setTest(false),
  }
}
