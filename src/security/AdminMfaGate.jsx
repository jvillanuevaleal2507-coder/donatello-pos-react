import { useState, useRef } from "react";
import QRCode from "qrcode";
import { validTotp } from "./adminMfa.js";

const actionStyle={border:"none",borderRadius:10,background:"#174d36",color:"#fff",padding:"14px 18px",fontWeight:800,minHeight:48};
const secondaryStyle={...actionStyle,background:"#f5f3ee",color:"#294135",border:"1px solid #b7c5ba"};

export default function AdminMfaGate({client, gate, onRetry, onSignOut}) {
  const [enrollment,setEnrollment]=useState(null);
  const [factor,setFactor]=useState(gate.factors?.[0]?.id || "");
  const [code,setCode]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const pending=useRef(false);

  async function beginEnrollment() {
    if (pending.current || enrollment || gate.state!=="enroll") return;
    pending.current=true;setBusy(true);setMessage("");
    try {
      const {data,error}=await client.auth.mfa.enroll({factorType:"totp"});
      if(error || !data?.id || !data?.totp?.uri || !data?.totp?.secret) throw new Error();
      const qr=await QRCode.toDataURL(data.totp.uri,{width:230,margin:2,errorCorrectionLevel:"M"});
      // Secret and QR stay only in memory and are never logged or persisted.
      setEnrollment({id:data.id,secret:data.totp.secret,qr});
      setFactor(data.id);
    } catch {setMessage("No se pudo preparar el autenticador. Reintenta o solicita recuperación al administrador de Supabase.");}
    finally {pending.current=false;setBusy(false);}
  }
  async function verify(e) {
    e.preventDefault();
    if(pending.current || !factor || !validTotp(code)) return;
    pending.current=true;setBusy(true);setMessage("");
    try {
      const {error}=await client.auth.mfa.challengeAndVerify({factorId:factor,code});
      if(error) {setMessage("Código no válido o vencido. Revisa el reloj de tu dispositivo e intenta de nuevo.");return;}
      setEnrollment(null);setCode("");onRetry();
    } catch {setMessage("No se pudo comprobar el código. Comprueba tu conexión.");}
    finally {pending.current=false;setBusy(false);}
  }
  async function cancelEnrollment() {
    if(pending.current || !enrollment) return;
    pending.current=true;setBusy(true);setMessage("");
    try {
      // Only remove the unverified factor created during this interaction.
      const {data,error}=await client.auth.mfa.listFactors();
      const current=data?.all?.find(f=>f.id===enrollment.id);
      if(error || !current || current.status!=="unverified") throw new Error();
      const result=await client.auth.mfa.unenroll({factorId:enrollment.id});
      if(result.error) throw new Error();
      setEnrollment(null);setFactor("");setCode("");
    } catch {setMessage("No se pudo cancelar. Si ya verificaste el factor, vuelve a comprobar la sesión.");}
    finally {pending.current=false;setBusy(false);}
  }
  return <section aria-label="Verificación de seguridad" style={{maxWidth:460,width:"100%",display:"grid",gap:14,margin:"auto",textAlign:"center",overflowWrap:"anywhere"}}>
    <h2 style={{margin:0,color:"#174d36"}}>Verificación de seguridad</h2>
    {gate.state==="checking" && <p role="status">Comprobando acceso seguro...</p>}
    {gate.state==="error" && <><p>No pudimos validar la sesión de forma segura. No se cargará información del POS hasta comprobarla.</p>
      <button style={actionStyle} onClick={onRetry}>Reintentar</button></>}
    {gate.state==="recovery" && <p>Tu cuenta ya tiene otro factor de seguridad. Si perdiste el acceso, contacta al administrador de Supabase para verificar tu identidad y recuperar la cuenta. No hay acceso alternativo por contraseña.</p>}
    {gate.state==="enroll" && !enrollment && <><p>Protege tu cuenta administrativa con una aplicación autenticadora. Guarda el acceso en un dispositivo seguro antes de continuar.</p>
      <button style={actionStyle} disabled={busy} onClick={beginEnrollment}>{busy?"Preparando...":"Configurar autenticador"}</button></>}
    {enrollment && <><p>Escanea este QR con tu aplicación autenticadora. Si utilizas el mismo dispositivo, introduce la clave manualmente.</p>
      <img src={enrollment.qr} alt="Código QR de configuración del autenticador" width="230" height="230" style={{margin:"auto",maxWidth:"100%",height:"auto"}}/>
      <details><summary>Mostrar clave manual (privada)</summary><p style={{userSelect:"all",fontFamily:"monospace"}}>{enrollment.secret}</p></details></>}
    {(gate.state==="verify" || enrollment) && <form onSubmit={verify} style={{display:"grid",gap:10}}>
      {gate.state==="verify" && <><p>Introduce el código actual de tu aplicación autenticadora.</p>
        <label>Autenticador <select value={factor} onChange={e=>setFactor(e.target.value)} disabled={busy}>
          {gate.factors.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label></>}
      <label htmlFor="pos-mfa-code">Código de seis dígitos</label>
      <input id="pos-mfa-code" type="text" inputMode="numeric" autoComplete="one-time-code"
        maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))} disabled={busy}/>
      <button style={actionStyle} disabled={busy||!factor||!validTotp(code)} type="submit">{busy?"Verificando...":"Verificar e ingresar"}</button>
    </form>}
    {enrollment && <button style={secondaryStyle} disabled={busy} onClick={cancelEnrollment}>Cancelar configuración</button>}
    {message && <p role="alert" style={{color:"#9c2525"}}>{message}</p>}
    <button style={secondaryStyle} disabled={busy} onClick={onSignOut}>Cerrar sesión</button>
  </section>;
}
