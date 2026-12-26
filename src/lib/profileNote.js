// The server stores one free-text "management note" (max 500 characters) per
// resident. Medical history, cautions and medication are kept in that same
// field as tagged sections so they can be shown as separate cards:
//
//   [병력] 뇌병변 장애
//   [주의] 경련 병력, 낙상 주의
//   [약물] 항경련제 1일 2회
//   [메모] 일반 운영 메모
//
// A note without tags is treated as a plain memo, so existing notes keep working.
export const NOTE_LIMIT = 500

export const NOTE_SECTIONS = Object.freeze([
  { key: 'history', tag: '[병력]', label: '기존 병력' },
  { key: 'caution', tag: '[주의]', label: '주의사항' },
  { key: 'medication', tag: '[약물]', label: '복용 중인 약물' },
  { key: 'memo', tag: '[메모]', label: '관리 메모' },
])

const emptyProfile = () => ({ history: '', caution: '', medication: '', memo: '' })
const normalize = text => String(text ?? '').replace(/\r\n?/g, '\n')

export function parseNote(note) {
  const buckets = { history: [], caution: [], medication: [], memo: [] }
  let current = 'memo'
  for (const line of normalize(note).split('\n')) {
    const trimmed = line.trimStart()
    const section = NOTE_SECTIONS.find(s => trimmed.startsWith(s.tag))
    if (section) {
      current = section.key
      const rest = trimmed.slice(section.tag.length).trim()
      if (rest) buckets[current].push(rest)
    } else {
      buckets[current].push(line)
    }
  }
  const profile = emptyProfile()
  for (const key of Object.keys(buckets)) profile[key] = buckets[key].join('\n').trim()
  return profile
}

export function composeNote(profile) {
  const parts = []
  for (const section of NOTE_SECTIONS) {
    const text = normalize(profile?.[section.key]).trim()
    if (text) parts.push({ section, text })
  }
  // A memo on its own stays untagged so it reads naturally everywhere else.
  if (parts.length === 1 && parts[0].section.key === 'memo') return parts[0].text
  return parts.map(({ section, text }) => `${section.tag} ${text}`).join('\n')
}

export const hasCareInfo = profile => Boolean(profile?.history || profile?.caution || profile?.medication)
