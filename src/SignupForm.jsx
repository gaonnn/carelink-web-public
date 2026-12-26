import {useState} from 'react'
import {projectUrl,publishableKey} from './cloudConfig.js'

const redirectUrl = window.location.origin + '/'
const messages={
 signup_disabled:'현재 서버의 회원가입 설정이 비활성화되어 있습니다. 최고관리자에게 문의하세요.',
 email_provider_disabled:'이메일 가입이 비활성화되어 있습니다. 최고관리자에게 문의하세요.',
 email_address_not_authorized:'인증 이메일을 보낼 수 없는 주소입니다. 관리자에게 이메일 발송 설정을 문의하세요.',
 over_email_send_rate_limit:'이메일 발송 제한에 도달했습니다. 잠시 후 다시 시도하세요.',
 over_request_rate_limit:'요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
 weak_password:'서버의 비밀번호 보안 조건을 충족하지 않습니다. 더 강한 비밀번호를 사용하세요.',
 validation_failed:'이메일 형식과 비밀번호 입력 내용을 확인하세요.',
 email_address_invalid:'올바른 이메일 주소를 입력하세요.',
 user_already_exists:'이미 가입한 계정일 수 있습니다. 로그인하거나 이메일 인증을 확인하세요.',
 captcha_failed:'서버에서 추가 인증을 요구합니다. 최고관리자에게 문의하세요.'
}
async function authRequest(path,body){
 const params=new URLSearchParams({redirect_to:redirectUrl})
 const response=await fetch(projectUrl+'/auth/v1/'+path+'?'+params,{method:'POST',cache:'no-store',headers:{apikey:publishableKey,'Content-Type':'application/json'},body:JSON.stringify(body)})
 const data=await response.json().catch(()=>({}))
 if(!response.ok){
  const code=data.error_code||data.code
  const error=new Error(messages[code]||(response.status===429?'요청이 너무 많습니다. 잠시 후 다시 시도하세요.':'요청을 완료하지 못했습니다. 인증 이메일 발송 설정 또는 네트워크를 확인해 주세요.'))
  throw error
 }
 return data
}
export default function SignupForm({onBack}){
 const [email,setEmail]=useState('')
 const [busy,setBusy]=useState(false)
 const [message,setMessage]=useState('')
 const [done,setDone]=useState(false)
 async function signup(e){
  e.preventDefault()
  if(busy)return
  const form=e.currentTarget,fields=new FormData(form)
  const password=String(fields.get('password')||'')
  if(password!==fields.get('confirm')){setMessage('비밀번호와 비밀번호 확인이 일치하지 않습니다.');return}
  if(password.length<12){setMessage('비밀번호는 12자 이상으로 설정하세요.');return}
  setBusy(true);setMessage('')
  try{
   const result=await authRequest('signup',{email:email.trim().toLowerCase(),password})
   if(result.access_token){
    // Never grant monitoring access here; a signup session is not needed.
    fetch(projectUrl+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:publishableKey,Authorization:'Bearer '+result.access_token}}).catch(()=>{})
   }
   form.reset();setDone(true)
   setMessage('가입 요청을 접수했습니다. 받은 인증 메일이 있다면 링크를 눌러 인증한 뒤 로그인하세요. 이미 가입한 경우 기존 계정으로 로그인하세요. 인증 후에도 최고관리자의 별도 조회 권한 승인이 필요합니다.')
  }catch(e){setMessage(e.message||'가입 요청 실패: 네트워크를 확인하세요.')}
  finally{setBusy(false)}
 }
 async function resend(){
  if(busy||!email.trim())return
  setBusy(true);setMessage('')
  try{await authRequest('resend',{type:'signup',email:email.trim().toLowerCase()});setMessage('인증 메일 재전송 요청을 접수했습니다. 받은 편지함과 스팸함을 확인하세요.')}
  catch(e){setMessage(e.message)}
  finally{setBusy(false)}
 }
 return <div className="signup-panel">
  <h3>이메일 회원가입</h3>
  <p className="note">개인 계정을 만들고 이메일을 인증하세요. 가입만으로 거주인 또는 건강 정보에 접근할 수 없습니다. 승인된 사용자만 조회 권한을 받을 수 있습니다.</p>
  {!done?<form className="form" onSubmit={signup}>
   <label>이메일<input className="input" name="email" type="email" autoComplete="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} disabled={busy} required/></label>
   <label>비밀번호 (12자 이상)<input className="input" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={72} disabled={busy} required/></label>
   <label>비밀번호 확인<input className="input" name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={72} disabled={busy} required/></label>
   <div className="controls"><button type="submit" className="button primary" disabled={busy}>{busy?'가입 요청 중…':'회원가입'}</button><button type="button" className="button" disabled={busy} onClick={onBack}>로그인으로 돌아가기</button></div>
  </form>:<div className="controls"><button type="button" className="button" onClick={resend} disabled={busy}>인증 메일 다시 요청</button><button type="button" className="button" onClick={onBack} disabled={busy}>로그인으로 돌아가기</button></div>}
  {message&&<p role="status" className="inline-status signup-feedback">{message}</p>}
 </div>
}
