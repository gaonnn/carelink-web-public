import { useState } from 'react'
import { manage } from '../api.js'
import Avatar from '../components/Avatar.jsx'
import Icon from '../components/Icon.jsx'
import Modal from '../components/Modal.jsx'
import { BatteryMeter, GatewayInfo, WearLabel } from '../components/readings.jsx'
import { formatTime } from '../lib/format.js'
import { NOTE_LIMIT, composeNote } from '../lib/profileNote.js'

const unsavedHint = '저장하지 않은 변경 내용이 있습니다. 변경 저장 또는 취소를 눌러 주세요.'

const noteFields = [
  { key: 'history', label: '기존 병력', placeholder: '예: 뇌병변 장애, 경련 병력', rows: 2 },
  { key: 'caution', label: '주의사항', placeholder: '예: 낙상 주의, 식사 시 사레 주의', rows: 2 },
  { key: 'medication', label: '복용 중인 약물', placeholder: '예: 항경련제 1일 2회 (아침, 저녁)', rows: 2 },
  { key: 'memo', label: '관리 메모', placeholder: '일반 운영 메모', rows: 3 },
]

/** Owner-only editor for a resident's name, room and care notes. */
export function ResidentEditor({ resident, token, onSaved, onClose }) {
  const [name, setName] = useState(resident.name)
  const [room, setRoom] = useState(resident.room)
  const [profile, setProfile] = useState(resident.profile)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const note = composeNote(profile)
  const tooLong = note.length > NOTE_LIMIT
  const dirty = name !== resident.name || room !== resident.room || note !== composeNote(resident.profile)

  // Esc or a click outside must not throw away typed notes; 취소 does that on purpose.
  function requestClose() {
    if (busy) return
    if (dirty) setMessage(unsavedHint)
    else onClose()
  }

  async function save(event) {
    event.preventDefault()
    if (tooLong || busy) return
    setBusy(true)
    setMessage('')
    try {
      await manage(token, { p_action: 'profile', p_participant_id: resident.id, p_name: name.trim(), p_room: room.trim(), p_note: note })
      onSaved('거주인 정보를 저장했습니다.')
      onClose()
    } catch (error) {
      setMessage(error.message)
      setBusy(false)
    }
  }

  return (
    <Modal onClose={requestClose} labelledBy="resident-editor-title" size="medium">
      <form className="form" onSubmit={save}>
        <header className="dialog-head">
          <Avatar name={name || resident.name} seed={resident.id} size={56} />
          <div>
            <h2 id="resident-editor-title">거주인 정보 수정</h2>
            <p className="note">거주인 ID와 기기 연결, 측정 기록은 변경하지 않습니다. 사진 등록은 아직 지원하지 않아 이름 첫 글자로 표시합니다.</p>
          </div>
        </header>
        <div className="form-row">
          <label>표시 이름<input className="input" data-autofocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
          <label>호실 / 위치<input className="input" maxLength={80} value={room} onChange={event => setRoom(event.target.value)} placeholder="예: 2층 203호" /></label>
        </div>
        {noteFields.map(field => (
          <label key={field.key}>{field.label}
            <textarea className="input" rows={field.rows} value={profile[field.key]} placeholder={field.placeholder} onChange={event => setProfile(previous => ({ ...previous, [field.key]: event.target.value }))} />
          </label>
        ))}
        <p className={'note counter' + (tooLong ? ' over' : '')}>
          병력·주의사항·약물·메모를 합쳐 {NOTE_LIMIT}자까지 저장됩니다. 현재 <strong>{note.length}</strong> / {NOTE_LIMIT}자
        </p>
        <p className="note"><Icon name="shield" size={14} /> 이 내용은 조회 권한이 승인된 관리자 계정에만 표시되며, 조회 전용 접속 코드로는 볼 수 없습니다. 꼭 필요한 내용만 입력하세요.</p>
        {message && <p role="alert" className="inline-status error">{message}</p>}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>취소</button>
          <button type="submit" className="button primary" disabled={busy || tooLong || !name.trim()}>{busy ? '저장 중…' : '변경 저장'}</button>
        </div>
      </form>
    </Modal>
  )
}

/** Shows which band is linked to a resident and how to change it. */
export function DeviceDialog({ resident, onClose }) {
  if (!resident) {
    return (
      <Modal onClose={onClose} labelledBy="device-dialog-title" size="medium">
        <h2 id="device-dialog-title">기기 연결 정보를 표시할 수 없습니다</h2>
        <p className="note">기록을 조회 중이거나 조회에 실패했습니다. 연결이 복구되면 자동으로 다시 표시됩니다.</p>
        <div className="modal-actions"><button type="button" className="button" onClick={onClose}>닫기</button></div>
      </Modal>
    )
  }
  return (
    <Modal onClose={onClose} labelledBy="device-dialog-title" size="medium">
      <header className="dialog-head">
        <span className="dialog-icon"><Icon name="watch" size={26} /></span>
        <div>
          <h2 id="device-dialog-title">기기 연결 정보</h2>
          <p className="note">{resident.name}{resident.room ? ' · ' + resident.room : ''}</p>
        </div>
      </header>

      {resident.binding ? (
        <dl className="fact-list">
          <div><dt>연결된 기기</dt><dd><strong>{resident.deviceLabel}</strong></dd></div>
          <div><dt>기기 ID</dt><dd><code>{resident.binding.device_id}</code></dd></div>
          {resident.device?.gateway_id && <div><dt>수집 노트북 ID</dt><dd><code>{resident.device.gateway_id}</code></dd></div>}
          <div><dt>연결 등록 시각</dt><dd>{formatTime(resident.binding.bound_at)}</dd></div>
          <div><dt>배터리</dt><dd><BatteryMeter battery={resident.battery} showTime /></dd></div>
          <div><dt>착용 상태</dt><dd><WearLabel wear={resident.wear} detailed /></dd></div>
          <div><dt>수집기 통신</dt><dd><GatewayInfo gateway={resident.gateway} /></dd></div>
        </dl>
      ) : (
        <p className="inline-status">{resident.bindingReadable ? '연결된 기기가 없거나 이 계정에서 조회할 수 없습니다.' : '기기 연결 정보를 조회하지 못했습니다. 잠시 후 다시 확인해 주세요.'}</p>
      )}

      <section className="guide">
        <h3>새 밴드를 연결하거나 수집 노트북을 바꾸려면</h3>
        <p className="note">밴드 연결은 밴드와 Bluetooth로 통신하는 수집 노트북에서 인증키로 확인한 뒤 서버에 등록됩니다. 이 화면에서는 연결 상태를 확인할 수 있습니다.</p>
        <ol>
          <li>수집 노트북에서 <code>START-CareLink.cmd</code>를 실행합니다. <small>(설치 위치: <code>%LOCALAPPDATA%\CareLink-Portable</code>)</small></li>
          <li>메뉴 <strong>1 · Add or transfer band</strong>를 선택하고 밴드를 고릅니다.</li>
          <li>해당 밴드의 인증키를 입력하고 착용자 동의를 확인합니다.</li>
          <li>새 밴드는 거주인 이름을 입력하고 최고관리자가 로그인해 등록합니다. 이미 등록된 밴드는 그 노트북으로 이전됩니다.</li>
          <li>등록이 끝나면 이 화면에 새 연결이 표시됩니다. 이름·호실은 거주인 관리에서 수정할 수 있습니다.</li>
        </ol>
        <p className="note">같은 밴드를 두 노트북에서 동시에 수집하지 마세요. 이전하기 전에 기존 노트북에서 해당 밴드의 수집을 먼저 중지해야 합니다.</p>
        <p className="note">현재는 밴드 1개가 거주인 1명으로 등록됩니다. 새 밴드를 등록하면 새 거주인 항목이 만들어지며, 이미 등록된 거주인의 밴드를 이 화면에서 다른 밴드로 바꾸는 기능은 아직 제공하지 않습니다.</p>
      </section>

      <div className="modal-actions"><button type="button" className="button" onClick={onClose}>닫기</button></div>
    </Modal>
  )
}
