import assert from 'node:assert/strict'
import { test } from 'node:test'
import { composeNote, hasCareInfo, parseNote } from './profileNote.js'

test('a note without tags is a plain memo', () => {
  assert.deepEqual(parseNote('휠체어 사용\n야간 순회 시 확인'), { history: '', caution: '', medication: '', memo: '휠체어 사용\n야간 순회 시 확인' })
  assert.deepEqual(parseNote(''), { history: '', caution: '', medication: '', memo: '' })
  assert.deepEqual(parseNote(null), { history: '', caution: '', medication: '', memo: '' })
})

test('tagged sections are split, including multi-line text', () => {
  const profile = parseNote('[병력] 뇌병변 장애\n거동 보조 필요\n[주의] 경련 병력 있음\r\n[약물] 항경련제 1일 2회\n[메모] 보호자 면회 주 1회')
  assert.deepEqual(profile, {
    history: '뇌병변 장애\n거동 보조 필요',
    caution: '경련 병력 있음',
    medication: '항경련제 1일 2회',
    memo: '보호자 면회 주 1회',
  })
})

test('text before the first tag stays in the memo', () => {
  assert.deepEqual(parseNote('기존 메모\n[주의] 낙상 주의'), { history: '', caution: '낙상 주의', medication: '', memo: '기존 메모' })
})

test('a memo on its own is saved without a tag', () => {
  assert.equal(composeNote({ memo: '  창가 자리 선호  ' }), '창가 자리 선호')
  assert.equal(composeNote({}), '')
})

test('compose and parse round-trip', () => {
  const profile = { history: '뇌병변 장애', caution: '경련 병력 있음\n낙상 주의', medication: '항경련제', memo: '보호자 연락 선호: 오후' }
  const note = composeNote(profile)
  assert.equal(note, '[병력] 뇌병변 장애\n[주의] 경련 병력 있음\n낙상 주의\n[약물] 항경련제\n[메모] 보호자 연락 선호: 오후')
  assert.deepEqual(parseNote(note), profile)
  const partial = { history: '', caution: '낙상 주의', medication: '', memo: '' }
  assert.deepEqual(parseNote(composeNote(partial)), partial)
})

test('care info is detected only for medical sections', () => {
  assert.equal(hasCareInfo(parseNote('일반 메모')), false)
  assert.equal(hasCareInfo(parseNote('[약물] 항경련제')), true)
})
