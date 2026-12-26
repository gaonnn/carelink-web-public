const tones = [
  ['#dcebff', '#1f5fbf'],
  ['#dff5ec', '#1d7a5c'],
  ['#ffeeda', '#a55c0b'],
  ['#fde6ec', '#b23a58'],
  ['#e9e6ff', '#5747b8'],
  ['#dff3f8', '#1b6f86'],
]

function hash(text) {
  let value = 0
  for (const char of String(text)) value = (value * 31 + char.codePointAt(0)) % 9973
  return value
}

function initials(name) {
  const tokens = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return '?'
  const first = [...tokens[0]][0]
  if (tokens.length === 1) return first.toUpperCase()
  const last = [...tokens[tokens.length - 1]]
  // "거주인 B" is told apart by its letter alone.
  if (last.length === 1) return last[0].toUpperCase()
  return (first + last[0]).toUpperCase()
}

/** Resident picture. Falls back to coloured initials when there is no photo. */
export default function Avatar({ name, seed, size = 44, photoUrl }) {
  const [background, color] = tones[hash(seed || name) % tones.length]
  const style = { '--avatar-size': size + 'px', background, color }
  if (photoUrl) return <img className="avatar" style={style} src={photoUrl} alt="" />
  return <span className="avatar" style={style} aria-hidden="true">{initials(name)}</span>
}
