import HeartRateBand from './HeartRateBand.jsx'
import { useState } from 'react'
import { formatTime, metricColor, metricName, unit, validationName } from '../lib/format.js'

const timeTick = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' })
const chartRanges = [{ id: '1', label: '1시간' }, { id: '6', label: '6시간' }, { id: '24', label: '24시간' }, { id: 'all', label: '최근 500건' }]
// A gap longer than this is not joined with a line, so missing records stay visible.
const chartGapMinutes = { heart_rate: 5, spo2: 30 }

// Slope-limited tangents keep each segment within its two measured values.
function trendPath(group, x, y) {
  const points = group.map(row => ({ x: x(Date.parse(row.measured_at)), y: y(Number(row.value)) }))
  const slopes = points.slice(1).map((p, i) => {
    const dx = p.x - points[i].x
    return dx > 0 ? (p.y - points[i].y) / dx : 0
  })
  function tangent(i) {
    if (i === 0) return slopes[0]
    if (i === points.length - 1) return slopes[i - 1]
    const left = slopes[i - 1], right = slopes[i]
    return left * right > 0 ? Math.sign(left) * Math.min(Math.abs(left), Math.abs(right)) : 0
  }
  let path = `M ${points[0].x} ${points[0].y}`
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const step = (b.x - a.x) / 3
    path += ` C ${a.x + step} ${a.y + step * tangent(i - 1)}, ${b.x - step} ${b.y - step * tangent(i)}, ${b.x} ${b.y}`
  }
  return path
}

function TrendChart({ rows, metric, range, now, ready, limit, upper }) {
  const color = metricColor[metric]
  const valid = rows
    .filter(r => r.metric === metric && Number.isFinite(Date.parse(r.measured_at)) && r.value != null && String(r.value).trim() !== '' && Number.isFinite(Number(r.value)))
    .sort((a, b) => Date.parse(a.measured_at) - Date.parse(b.measured_at))
  const last = valid[valid.length - 1]
  const end = now
  const start = range === 'all' ? (valid.length ? Math.min(Date.parse(valid[0].measured_at), end - 60000) : end - 3600000) : end - Number(range) * 3600000
  const points = valid.filter(r => Date.parse(r.measured_at) >= start && Date.parse(r.measured_at) <= end)
  const [picked, setPicked] = useState(null)
  const selected = points.find(r => r.id === picked) || points[points.length - 1]
  const values = points.map(r => Number(r.value))
  const average = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  const min = values.length ? Math.min(...values) : 0, max = values.length ? Math.max(...values) : 1
  const rangeLabel = min === max ? `${min} ${unit(metric)}` : `${min}–${max} ${unit(metric)}`
  const pad = Math.max(metric === 'spo2' ? 2 : 5, (max - min) * 0.12)
  const hasBand = metric === 'heart_rate' && Number.isFinite(upper) && upper > limit
  const floorValue = Number.isFinite(limit) ? Math.min(min, limit) : min
  const ceilingValue = hasBand ? Math.max(max, upper) : Math.max(max, Number.isFinite(limit) ? limit : max)
  const low = Math.min(min, Math.max(0, Math.floor(floorValue - pad)))
  const high = Math.max(max, Math.min(metric === 'spo2' ? 100 : 250, Math.ceil(ceilingValue + pad)))
  const ySpan = Math.max(high - low, 1), xSpan = Math.max(end - start, 1)
  const x = t => 64 + ((t - start) / xSpan) * 650
  const y = v => 190 - ((v - low) / ySpan) * 164
  const groups = []
  for (const p of points) {
    const g = groups[groups.length - 1]
    if (!g || Date.parse(p.measured_at) - Date.parse(g[g.length - 1].measured_at) > chartGapMinutes[metric] * 60000) groups.push([p])
    else g.push(p)
  }
  const axisValues = Array.from({ length: 5 }, (_, i) => low + ((high - low) * i) / 4)
  const showLimit = !hasBand && Number.isFinite(limit) && limit >= low && limit <= high
  return (
    <article className="trend-card" style={{ '--metric-color': color }}>
      <div className="trend-head">
        <div>
          <p className="trend-metric">{metricName(metric)}</p>
          <div className="trend-value">{last ? last.value : '—'} <span>{unit(metric)}</span></div>
          <span className="sub">최신 측정: {formatTime(last?.measured_at)}</span>
          <span className="sub">해당 기록 수신: {formatTime(last?.received_at)}</span>
          <span className="sub">{last ? validationName(last.validation) : '측정 기록 없음'}</span>
        </div>
        <div className="trend-count"><strong>{ready ? points.length : '—'}</strong><span>표시 기록</span></div>
      </div>
      {!ready ? <p className="trend-empty">기록 조회 중 또는 조회 실패</p> : !points.length ? <p className="trend-empty">선택 기간에 측정 기록이 없습니다.</p> : <>
        <div className="trend-key">
          {hasBand && <span><i className="key-normal" aria-hidden="true" />정상 범위 <strong>{limit}–{upper} bpm</strong></span>}
          <span><i className="key-range" aria-hidden="true" />측정 범위 <strong>{rangeLabel}</strong></span>
          <span><i className="key-mean" aria-hidden="true" />기간 평균 <strong>{average.toFixed(1)} {unit(metric)}</strong></span>
          {showLimit && <span><i className="key-limit" aria-hidden="true" />하한 <strong>{limit}{unit(metric)}</strong></span>}
        </div>
        <svg className="trend-svg" viewBox="0 0 744 238" role="img" aria-label={metricName(metric) + ' 시간별 측정값 그래프, 기간 평균 ' + average.toFixed(1) + ' ' + unit(metric) + ', 측정 범위 ' + rangeLabel + (hasBand ? `, 정상 범위 ${limit}–${upper} bpm` : showLimit ? `, 하한 ${limit}%` : '')}>
          {hasBand && <HeartRateBand low={limit} high={upper} y={y} left={64} right={714} />}
          {max > min && <rect x="64" y={y(max)} width="650" height={y(min) - y(max)} fill={color} fillOpacity="0.10" pointerEvents="none" />}
          {axisValues.map((v, i) => <g key={i}><line x1="64" x2="714" y1={y(v)} y2={y(v)} stroke="#e3ebf3" /><text x="53" y={y(v) + 4} textAnchor="end" className="trend-tick">{Number(v.toFixed(1))}</text></g>)}
          {Array.from({ length: 5 }, (_, i) => start + ((end - start) * i) / 4).map((t, i) => <g key={i}><line x1={x(t)} x2={x(t)} y1="26" y2="190" stroke="#edf2f7" /><text x={x(t)} y="212" textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'} className="trend-tick">{timeTick.format(new Date(t))}</text></g>)}
          {groups.filter(g => g.length > 1).map((g, i) => <path key={i} d={trendPath(g, x, y)} fill="none" stroke={color} strokeWidth="3.6" strokeLinejoin="round" strokeLinecap="round" />)}
          <line x1="64" x2="714" y1={y(average)} y2={y(average)} stroke="#465977" strokeWidth="2" strokeDasharray="7 5" pointerEvents="none" />
          {showLimit && <line x1="64" x2="714" y1={y(limit)} y2={y(limit)} stroke="#d33643" strokeWidth="2" strokeDasharray="4 3" pointerEvents="none" />}
          {points.map(r => <circle key={r.id} cx={x(Date.parse(r.measured_at))} cy={y(Number(r.value))} r={r.id === selected?.id ? 5.6 : 3.2} fill={color} stroke="#fff" strokeWidth=".7" onClick={() => setPicked(r.id)} onMouseEnter={() => setPicked(r.id)}><title>{formatTime(r.measured_at)} · {r.value} {unit(metric)}</title></circle>)}
        </svg>
        <div className="trend-detail">
          <span>선택 기록: <strong>{selected.value} {unit(metric)}</strong> · {formatTime(selected.measured_at)}</span>
          <input aria-label={metricName(metric) + ' 기록 선택'} type="range" min="0" max={Math.max(points.length - 1, 0)} step="1" value={Math.max(0, points.findIndex(r => r.id === selected.id))} disabled={points.length === 1} onChange={e => setPicked(points[Number(e.target.value)].id)} />
        </div>
      </>}
      <div className="trend-stats">
        <span>최소 <strong>{values.length ? min : '—'}</strong></span>
        <span>평균 <strong>{average?.toFixed(1) ?? '—'}</strong></span>
        <span>최대 <strong>{values.length ? max : '—'}</strong></span>
      </div>
      {valid.length >= 500 && <p className="note">최근 500건 조회 한도에 도달했습니다. 더 오래된 기록은 이 그래프에 포함되지 않습니다.</p>}
    </article>
  )
}

/** Heart-rate and SpO₂ history charts with a shared period selector. */
export default function TrendSection({ resident, now, ready }) {
  const [range, setRange] = useState('24')
  return (
    <div className="trend-section">
      <div className="segmented" role="group" aria-label="그래프 조회 기간">
        {chartRanges.map(r => <button type="button" key={r.id} className={r.id === range ? 'active' : ''} aria-pressed={r.id === range} onClick={() => setRange(r.id)}>{r.label}</button>)}
      </div>
      <div className="trend-grid">
        <TrendChart key={resident.id + '-heart_rate-' + range} rows={resident.samples.all} metric="heart_rate" range={range} now={now} ready={ready} limit={resident.thresholds.hr_low} upper={resident.thresholds.hr_high} />
        <TrendChart key={resident.id + '-spo2-' + range} rows={resident.samples.all} metric="spo2" range={range} now={now} ready={ready} limit={resident.thresholds.spo2_low} />
      </div>
      <p className="note">심박수 정상 범위는 현재 설정한 하한과 상한을 포함합니다. 최신 수치는 선택 기간과 별개로 가장 최근에 저장된 측정값입니다. 그래프는 측정 시각 기준이며 긴 기록 공백은 선으로 연결하지 않습니다. 수치는 검증용이며 의료적 판단에 사용하지 않습니다.</p>
    </div>
  )
}
