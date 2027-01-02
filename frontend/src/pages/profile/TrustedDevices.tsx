import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiDelete, apiGet } from '../../api/client'

type Device = { id:string; browser:string; trusted_ip:string; last_used_at:string; is_current:boolean }
const path = '/api/auth/trusted-devices'

export default function TrustedDevices() {
  const { t, i18n } = useTranslation()
  const [rows, setRows] = useState<Device[]>()
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  useEffect(()=>{
    let live = true
    apiGet<Device[]>(path).then(data=>{ if(live) setRows(data) }).catch(()=>{ if(live) setFailed(true) })
    return ()=>{live=false}
  },[])
  async function revoke(id?:string) {
    setPending(true)
    setFailed(false)
    try {
      await apiDelete(id ? path+'/'+id : path)
      setRows(previous=>id ? previous?.filter(row=>row.id!==id) : [])
    } catch { setFailed(true) }
    finally { setPending(false) }
  }
  return <div className="trusted-list">
    <div><h3>{t('trust.devices')}</h3>
      {!!rows?.length && <button disabled={pending} onClick={()=>void revoke()}>{t('trust.all')}</button>}
    </div>
    {failed && <p role="alert">{t('trust.failed')}</p>}
    {rows?.length === 0 && <p>{t('trust.empty')}</p>}
    {rows?.map(row=><div key={row.id}>
      <section><strong>{row.browser}</strong> {row.is_current && <small>{t('trust.current')}</small>}
        <p>{row.trusted_ip} · {new Date(row.last_used_at).toLocaleString(i18n.language,{dateStyle:'short',timeStyle:'short'})}</p>
      </section>
      <button disabled={pending} onClick={()=>void revoke(row.id)}>{t('trust.revoke')}</button>
    </div>)}
  </div>
}
