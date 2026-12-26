import HeartRateBand from './HeartRateBand.jsx'
import { useId } from 'react'

const WIDTH = 280
const HEIGHT = 72
const PAD = 6

/**
 * Compact shape of the most recent readings, evenly spaced (not a time axis).
 * `rows` are oldest first.
 */
export default function Sparkline({ rows, color, label, normalRange, lowerLimit }) {
  const gradient = useId()
  const values = rows.filter(row => row.value != null && String(row.value).trim()).map(row => Number(row.value)).filter(Number.isFinite)
  const showLimit = Number.isFinite(lowerLimit)
  if (!values.length || (values.length < 2 && !normalRange && !showLimit)) return <div className="sparkline sparkline-empty">표시할 측정 흐름이 없습니다</div>
  const min = Math.min(...values, normalRange?.hr_low ?? Infinity, showLimit ? lowerLimit - 1 : Infinity)
  const max = Math.max(...values, normalRange?.hr_high ?? -Infinity, showLimit ? lowerLimit + 1 : -Infinity)
  const description = showLimit ? `${label}, 산소포화도 하한 ${lowerLimit}%` : label
  const span = Math.max(max - min, 1)
  const x = index => values.length === 1 ? WIDTH / 2 : PAD + (index / (values.length - 1)) * (WIDTH - PAD * 2)
  const y = value => HEIGHT - PAD - ((value - min) / span) * (HEIGHT - PAD * 2 - 6)
  const line = values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(' ')
  const area = `${line} L${x(values.length - 1).toFixed(1)} ${HEIGHT} L${x(0).toFixed(1)} ${HEIGHT} Z`
  const last = values.length - 1
  return (
    <svg className="sparkline" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={normalRange ? `${label}, 정상 범위 ${normalRange.hr_low}–${normalRange.hr_high} bpm` : description}>
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.28" />
          <stop offset="1" stopColor={color} stopOpacity="0.03" />
        </linearGradient>
      </defs>
      {normalRange
        ? <HeartRateBand low={normalRange.hr_low} high={normalRange.hr_high} y={y} left={PAD} right={WIDTH - PAD} />
        : <path d={area} fill={`url(#${gradient})`} />}
      <path d={line} fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
      {showLimit && (
        <line x1={PAD} x2={WIDTH - PAD} y1={y(lowerLimit)} y2={y(lowerLimit)}
          stroke="#d33643" strokeWidth="1.5" strokeDasharray="4 3" pointerEvents="none" />
      )}
      <circle cx={x(last)} cy={y(values[last])} r="4" fill={color} stroke="#fff" strokeWidth="1.5" />
    </svg>
  )
}
