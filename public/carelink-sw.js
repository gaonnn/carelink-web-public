self.addEventListener('push', event => {
  const test = event.data?.json()?.test === true
  event.waitUntil(self.registration.showNotification(test ? 'CareLink · 알림 테스트' : 'CareLink · 새 알림', {
    body: test ? '이 기기에서 알림을 받을 수 있습니다.' : '새로운 확인 요청이 있습니다. CareLink에서 확인하세요.',
    icon: '/favicon.svg',
    silent: false,
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin)
    return existing ? existing.focus() : self.clients.openWindow('/')
  })())
})
