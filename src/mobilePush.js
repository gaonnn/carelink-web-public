import { request } from './api.js'

export function deviceRequest(token, action, subscription) {
  return request('/rest/v1/rpc/carelink_push_device', {
    token, body: { action, subscription: subscription?.toJSON() ?? {} },
    signal: AbortSignal.timeout(10000),
  })
}

export async function disablePush(token) {
  const registration = await navigator.serviceWorker?.getRegistration('/')
  const subscription = await registration?.pushManager?.getSubscription()
  if (!subscription) return
  try {
    await deviceRequest(token, 'remove', subscription)
  } finally {
    await subscription.unsubscribe()
  }
}

export function applicationKey(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0))
}
