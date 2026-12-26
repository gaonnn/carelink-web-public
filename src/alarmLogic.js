export const alarmMetrics=new Set(['heart_rate','spo2','battery','wear_suspected','collection'])
export function newAlarmRows(rows,seen,now){
 const fresh=[]
 for(const row of rows){
  const id=String(row.id), stamp=Date.parse(row.created_at)
  if(seen.has(id))continue
  seen.add(id)
  if(alarmMetrics.has(row.metric)&&Number.isFinite(stamp)&&stamp>=now-300000&&stamp<=now+60000)fresh.push(row)
 }
 return fresh.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))
}
