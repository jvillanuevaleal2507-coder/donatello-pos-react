import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { readSecuritySignals, securityNotices } from "./securitySignals.js";

const POLL_MS = 5 * 60 * 1000;
const shell = {border:"1px solid #c9d5c9",borderRadius:12,background:"#f9fbf8",color:"#214633",padding:"12px 16px",marginBottom:14};
const warning = {...shell,borderColor:"#bc8829",background:"#fff8e6",color:"#62460f"};

export default function SecuritySignals({client}) {
  const {pathname} = useLocation();
  const [signals,setSignals] = useState(null);
  const [status,setStatus] = useState("loading");
  const [revision,setRevision] = useState(0);
  useEffect(() => {
    let active=true, busy=false, lastAttempt=0, controller;
    async function refresh(force=false) {
      if (!active || busy || document.visibilityState==="hidden" ||
        (!force && Date.now()-lastAttempt < 60000)) return;
      busy=true;lastAttempt=Date.now();setStatus("loading");
      controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),8000);
      try {
        const {data,error}=await client.rpc("donatello_security_signals").abortSignal(controller.signal);
        const summary=!error && readSecuritySignals(data);
        if (active) {
          setSignals(summary || null);
          setStatus(summary ? "ready" : "unavailable");
        }
      } catch {
        if (active) {setSignals(null);setStatus("unavailable");}
      } finally {clearTimeout(timer);busy=false;}
    }
    void refresh(true);
    const interval=setInterval(()=>void refresh(),POLL_MS);
    const onVisible=()=>{if (document.visibilityState==="visible") void refresh();};
    document.addEventListener("visibilitychange",onVisible);
    return ()=>{
      active=false;controller?.abort();clearInterval(interval);
      document.removeEventListener("visibilitychange",onVisible);
    };
  },[client,revision]);

  const notices=securityNotices(signals);
  const dashboard=pathname==="/dashboard";
  const hasNotice=notices.length>0;
  // On operational screens only show a relevant warning. Monitoring failures
  // never block a sale; status and manual refresh remain visible in Resumen.
  if (!dashboard && !hasNotice) return null;
  return <section aria-label="Seguridad del POS" style={hasNotice?warning:shell}>
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}>
      <strong>{hasNotice?"Seguridad · actividad para revisar":"Seguridad del POS"}</strong>
      {!dashboard && <Link to="/dashboard" style={{fontWeight:700,color:"inherit"}}>Ver resumen</Link>}
      {dashboard && <button type="button" disabled={status==="loading"} onClick={()=>setRevision(v=>v+1)}
        style={{border:"1px solid currentColor",borderRadius:8,background:"transparent",color:"inherit",padding:"8px 12px",fontWeight:700}}>
        {status==="loading"?"Actualizando…":"Actualizar"}
      </button>}
    </div>
    {hasNotice && <ul aria-live="polite" style={{margin:"8px 0",paddingLeft:20}}>{notices.map(n=><li key={n}>{n}</li>)}</ul>}
    {dashboard && <>
      {status==="unavailable" && <p role="status">No se pudo comprobar la actividad. Reintenta; esta consulta no impide operar el POS.</p>}
      {status==="loading" && !signals && <p role="status">Comprobando actividad reciente…</p>}
      {signals && <>
        {!hasNotice && <p style={{margin:"8px 0"}}>No se detectaron los indicadores de alerta configurados.</p>}
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:10,marginTop:10}}>
          {[
            ["Permisos · 24 h",signals.role_changes],
            ["Comisiones · 24 h",signals.fee_changes],
            ["Productos eliminados · 1 h",signals.product_deletions],
            ["Cuentas con límite Atlas · 24 h",signals.quota_limited_accounts],
          ].map(([label,count])=><div key={label} style={{border:"1px solid #d6d9cf",padding:10,borderRadius:8,background:"#fff"}}>
            <small>{label}</small><div style={{fontSize:22,fontWeight:800}}>{count}</div>
          </div>)}
        </div>
        <small style={{display:"block",marginTop:10}}>Última consulta: {new Date(signals.checked_at).toLocaleString("es-MX")}. Los avisos no implican necesariamente un incidente. No incluyen intentos fallidos de inicio de sesión.</small>
      </>}
    </>}
  </section>;
}
