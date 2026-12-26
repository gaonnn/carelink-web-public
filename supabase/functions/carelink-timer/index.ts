// A single-use 90-second capability is consumed by the database before delivery.
// Recipients, subject codes and message types cannot be supplied by the caller.
Deno.serve(async req => {
  if (req.method !== 'POST') return new Response(null,{status:405})
  const ticket = (await req.json().catch(()=>null))?.ticket
  if (typeof ticket !== 'string' || !/^[0-9a-f-]{36}$/.test(ticket)) return new Response(null,{status:400})
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  async function rpc(outcome?:string) {
    const res = await fetch(Deno.env.get('SUPABASE_URL')+'/rest/v1/rpc/carelink_timer_worker',{
      method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({job:ticket,outcome})
    })
    if (!res.ok) throw Error('rpc')
    return res.json()
  }
  try {
    const appUrl = Deno.env.get('CARELINK_APP_URL')
    if (!appUrl || new URL(appUrl).protocol !== 'https:') return new Response(null, {status:503})
    const job = await rpc()
    if (!job) return new Response(null,{status:403})
    const title = job.test ? '단축어 연동 테스트' : '모니터링 확인 요청'
    const res = await fetch('https://api.resend.com/emails',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{Authorization:'Bearer '+job.key,'Content-Type':'application/json','Idempotency-Key':'cl-timer-'+ticket},
      body:JSON.stringify({from:job.sender,to:[job.recipient],subject:'[CareLink] '+title+' '+job.pattern,
        text:(job.test?'단축어 확인용 테스트입니다. 실제 경고가 아닙니다.':'연구용 모니터링에서 확인할 기록이 있습니다. 현재 상태를 직접 확인하세요.')+' '+appUrl})
    })
    await rpc(res.ok?'accepted':'failed')
    return new Response(null,{status:res.ok?200:502})
  } catch { return new Response(null,{status:500}) }
})
