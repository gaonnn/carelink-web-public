import { useEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon.jsx'

// Open dialogs, lowest first. A modal dialog makes everything outside it
// inert, so whatever must stay usable on top of it (the alarm popup, the
// toast) is moved into the top one.
const openDialogs = []
const listeners = new Set()
const notify = () => listeners.forEach(listener => listener())
const subscribe = listener => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const topDialog = () => openDialogs[openDialogs.length - 1] || null

/** Renders its children inside the top open dialog, or in place when none is open. */
export function AboveDialogs({ children }) {
  const host = useSyncExternalStore(subscribe, topDialog)
  return host ? createPortal(children, host) : children
}

/**
 * Native modal dialog: focus is trapped, Esc and a click on the backdrop ask to close it.
 * Render it only while it should be open.
 */
export default function Modal({ onClose, labelledBy, size = 'medium', children }) {
  const ref = useRef(null)
  const pressedBackdrop = useRef(false)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const opener = document.activeElement
    if (!dialog.open) dialog.showModal()
    // Start on the field marked for it, otherwise on the dialog itself so
    // its title is announced and no button looks pre-selected.
    const first = dialog.querySelector('[data-autofocus]') || dialog
    first.focus()
    openDialogs.push(dialog)
    notify()
    return () => {
      const index = openDialogs.indexOf(dialog)
      if (index >= 0) openDialogs.splice(index, 1)
      notify()
      if (dialog.open) dialog.close()
      // Hand focus back to the control that opened the dialog.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={'modal modal-' + size}
      aria-labelledby={labelledBy}
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onClose={event => {
        // The browser can close a dialog by itself (a second Esc cannot be
        // cancelled in Chrome). Ignore the echo of our own close() calls.
        const dialog = event.currentTarget
        if (!dialog.isConnected || dialog.open) return
        onClose()
        // If the owner keeps it mounted, show it again instead of leaving it
        // invisible. The microtask runs after React has applied the owner's answer.
        queueMicrotask(() => {
          if (dialog.isConnected && !dialog.open) dialog.showModal()
        })
      }}
      onMouseDown={event => {
        pressedBackdrop.current = event.target === ref.current
      }}
      onClick={event => {
        if (event.target === ref.current && pressedBackdrop.current) onClose()
      }}
    >
      <div className="modal-surface">
        <button type="button" className="modal-close" onClick={onClose} aria-label="닫기">
          <Icon name="close" size={22} />
        </button>
        {children}
      </div>
    </dialog>
  )
}
