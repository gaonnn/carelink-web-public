import webpush from 'npm:web-push@3.6.7'

async function rpc(name: string, args: object) {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const response = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
  if (!response.ok) throw new Error('Database operation failed')
  return response.status === 204 ? null : response.json()
}

function prepare(subscription: { endpoint: string, keys: {p256dh: string, auth: string} },
  pair: { publicKey: string, privateKey: string }, test: boolean) {
  const subject = Deno.env.get('CARELINK_APP_URL')!
  return webpush.generateRequestDetails(subscription, JSON.stringify({test}), {
    TTL: 180, urgency: 'high', vapidDetails: { subject, ...pair },
  })
}

// Only a single-use random ticket, minted by the database, can authorize a delivery.
Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null, {status: 405})
  const input = await request.json().catch(() => null)
  if (!/^[0-9a-f-]{36}$/.test(input?.ticket ?? '')) return new Response(null, {status: 400})
  try {
    const appUrl = Deno.env.get('CARELINK_APP_URL')
    if (!appUrl || new URL(appUrl).protocol !== 'https:') return new Response(null, {status: 503})
    const proposed = webpush.generateVAPIDKeys()
    const job = await rpc('carelink_push_worker', {job: input.ticket, proposed})
    if (!job) return new Response(null, {status: 403})
    if (job.initialized) {
      const sample = {endpoint: 'https://web.push.apple.com/test', keys: {
        p256dh: webpush.generateVAPIDKeys().publicKey, auth: 'AAAAAAAAAAAAAAAAAAAAAA',
      }}
      const signed = prepare(sample, proposed, true)
      return Response.json({initialized: true, encrypted: signed.body.length > 0})
    }
    const push = prepare(job.subscription, job.pair, job.test)
    const endpoint = new URL(push.endpoint)
    if (endpoint.protocol !== 'https:' || !/^(web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)$/.test(endpoint.host)) {
      return new Response(null, {status: 400})
    }
    const headers = new Headers(push.headers)
    headers.delete('content-length')
    const result = await fetch(endpoint, {method: 'POST', headers, body: push.body, redirect: 'error', signal: AbortSignal.timeout(9000)})
    if ([404,410].includes(result.status)) await rpc('carelink_push_expire', {url: endpoint.href})
    return Response.json({provider: result.status}, {status: result.ok ? 200 : 502})
  } catch (error) {
    return Response.json({error: error instanceof Error ? error.name : 'Error'}, {status: 500})
  }
})
