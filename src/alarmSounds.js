export const alarmSounds = [
  { id: 'chime', name: '상승 3음', notes: [659, 831, 988], step: 0.27, repeats: 2, pause: 0.31 },
  { id: 'siren', name: '구급차 사이렌', notes: [650], step: 0.8, repeats: 3, sweep: 1350 },
  { id: 'alternating', name: '고음·저음 교대', notes: [1046, 698], step: 0.36, repeats: 3 },
  { id: 'pulse', name: '긴급 5연속 비프', notes: [1100, 1100, 1100, 1100, 1100], step: 0.15, repeats: 2, pause: 0.34, wave: 'sine' },
  { id: 'descending', name: '하강 경고음', notes: [1245, 988, 740, 587], step: 0.21, repeats: 2, pause: 0.28 },
  { id: 'double', name: '낮은 2연속 벨', notes: [523, 659], step: 0.32, repeats: 2, pause: 0.45, wave: 'sine' },
]

export function readSound(key) {
  try {
    const saved = localStorage.getItem(key)
    return alarmSounds.find(item => item.id === saved) ?? alarmSounds[0]
  } catch {
    return alarmSounds[0]
  }
}

export function stopTone(playing) {
  const current = playing.current
  playing.current = null
  if (current) current.stop()
}

export function playTone(context, master, playing, tone, onFinish, intervalSec = 8) {
  stopTone(playing)
  if (!context || !master || context.state !== 'running') return
  const oscillator = context.createOscillator()
  const envelope = context.createGain()
  oscillator.type = tone.wave ?? 'triangle'
  const { notes, step, pause = 0, repeats, sweep } = tone
  // Fit the whole pattern into short intervals with a small gap between alarms.
  const length = repeats * notes.length * step + (repeats - 1) * pause
  const scale = Math.min(1, (intervalSec - 0.06) / length)
  const cycle = notes.length * step + pause
  const start = context.currentTime
  for (let repeat = 0; repeat < repeats; repeat++) {
    notes.forEach((frequency, index) => {
      const time = start + (repeat * cycle + index * step) * scale
      const duration = (sweep ? step : step * 0.82) * scale
      oscillator.frequency.setValueAtTime(frequency, time)
      if (sweep) {
        oscillator.frequency.exponentialRampToValueAtTime(sweep, time + 0.33 * scale)
        oscillator.frequency.exponentialRampToValueAtTime(frequency, time + (step - 0.01) * scale)
      }
      envelope.gain.setValueAtTime(0, time)
      envelope.gain.linearRampToValueAtTime(0.4, time + 0.015)
      envelope.gain.setValueAtTime(0.32, time + duration * 0.65)
      envelope.gain.linearRampToValueAtTime(0, time + duration)
    })
  }
  oscillator.connect(envelope)
  envelope.connect(master)
  playing.current = oscillator
  oscillator.onended = () => {
    oscillator.disconnect()
    envelope.disconnect()
    if (playing.current === oscillator) {
      playing.current = null
      onFinish?.()
    }
  }
  oscillator.start(start)
  oscillator.stop(start + length * scale)
}
