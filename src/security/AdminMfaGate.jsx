import { useState, useRef } from "react";
import QRCode from "qrcode";
import TotpCodeInput from "./TotpCodeInput.jsx";
import { validTotp, readTotpEnrollment, optionalTotpQr, newTotpEnrollmentOptions, shouldAutoSubmitTotp, lockTotpVerification } from "./adminMfa.js";

const actionStyle={border:"none",borderRadius:10,background:"#174d36",color:"#fff",padding:"14px 18px",fontWeight:800,minHeight:48};
const secondaryStyle={...actionStyle,background:"#f5f3ee",color:"#294135",border:"1px solid #b7c5ba"};

export default function AdminMfaGate({client, gate, onRetry, onSignOut}) {
  const [enrollment,setEnrollment]=useState(null);
  const [qr,setQr]=useState(null);
  const [copyStatus,setCopyStatus]=useState("");
  const keyInput=useRef(null);
  const [factor,setFactor]=useState(gate.factors?.[0]?.id || "");
  const [code,setCode]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const pending=useRef(false);

  async function beginEnrollment() {
    if (pending.current || enrollment || gate.state!=="enroll") return;
    pending.current=true;setBusy(true);setMessage("");
    try {
      const {data,error}=await client.auth.mfa.enroll(newTotpEnrollmentOptions());
      if(error) throw new Error();
      const prepared=readTotpEnrollment(data);
      // The manual key is available immediately, independent of optional QR.
      // Secret and QR stay only in memory; never log or persist either.
      setEnrollment({id:prepared.id,secret:prepared.secret});
      setFactor(prepared.id);
      setQr(await optionalTotpQr(prepared.uri,uri=>QRCode.toString(uri,{type:"svg",width:230,margin:2,errorCorrectionLevel:"M"})));
    } catch {setMessage("No se pudo preparar el autenticador. Reintenta o solicita recuperación al administrador de Supabase.");}
    finally {pending.current=false;setBusy(false);}
  }
  async function copyManualKey() {
    if (!enrollment?.secret) return;
    try {
      await navigator.clipboard.writeText(enrollment.secret);
      setCopyStatus("Clave copiada. Pégala en el autenticador y después borra el portapapeles.");
    } catch {
      keyInput.current?.focus();
      keyInput.current?.select();
      setCopyStatus("Mantén presionada la clave para copiarla manualmente.");
    }
  }
  function changeCode(next) {
    if (pending.current) return;
    setCode(next);
    setMessage("");
    if (shouldAutoSubmitTotp(code,next)) void verifyCode(next);
  }
  function verify(e) {
    e.preventDefault();
    void verifyCode(code);
  }
  async function verifyCode(code) {
    if (!lockTotpVerification(pending,factor,code)) return;
    setBusy(true);setMessage("");
    try {
      const {error}=await client.auth.mfa.challengeAndVerify({factorId:factor,code});
      if(error) {setMessage("Código no válido o vencido. Revisa el reloj de tu dispositivo e intenta de nuevo.");return;}
      setEnrollment(null);setQr(null);setCopyStatus("");setCode("");onRetry();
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
      setEnrollment(null);setQr(null);setCopyStatus("");setFactor("");setCode("");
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
    {enrollment && <>
      <p>En tu autenticador, elige <strong>Introducir clave de configuración</strong>, escribe Ventas Donatello como nombre y selecciona <strong>Basada en tiempo</strong>.</p>
      <label htmlFor="pos-mfa-manual-key">Clave manual privada</label>
      <input ref={keyInput} id="pos-mfa-manual-key" type="text" readOnly value={enrollment.secret}
        spellCheck={false} autoComplete="off" style={{width:"100%",boxSizing:"border-box",fontFamily:"monospace",fontSize:"1rem",textAlign:"center",userSelect:"all"}}/>
      <button type="button" style={secondaryStyle} onClick={copyManualKey}>Copiar clave manual</button>
      {copyStatus && <p role="status">{copyStatus}</p>}
      <p style={{fontSize:".9rem",margin:0}}>No compartas ni captures esta clave o el QR.</p>
      {qr && <details><summary>Escanear QR desde otro dispositivo</summary>
        <img src={qr} alt="Código QR de configuración del autenticador" width="230" height="230" style={{display:"block",margin:"10px auto",maxWidth:"100%",height:"auto"}}/>
      </details>}
      <p>Regresa aquí e introduce el código de seis dígitos que genera tu autenticador.</p>
    </>}
    {(gate.state==="verify" || enrollment) && <form onSubmit={verify} style={{display:"grid",gap:10}}>
      {gate.state==="verify" && <><p>Introduce el código actual de tu aplicación autenticadora.</p>
        {gate.factors.length > 1 && <label>Autenticador <select value={factor} onChange={e=>setFactor(e.target.value)} disabled={busy}>
          {gate.factors.map((f,index)=><option key={f.id} value={f.id}>{/^Donatello POS /.test(f.name)?`Autenticador ${index+1}`:f.name}</option>)}</select></label>}</>}
      <label htmlFor="pos-mfa-code">Código de seis dígitos</label>
      <TotpCodeInput id="pos-mfa-code" value={code} onChange={changeCode} disabled={busy}/>
      <button style={actionStyle} disabled={busy||!factor||!validTotp(code)} type="submit">{busy?"Verificando...":"Verificar e ingresar"}</button>
    </form>}
    {enrollment && <button style={secondaryStyle} disabled={busy} onClick={cancelEnrollment}>Cancelar configuración</button>}
    {message && <p role="alert" style={{color:"#9c2525"}}>{message}</p>}
    <button style={secondaryStyle} disabled={busy} onClick={onSignOut}>Cerrar sesión</button>
  </section>;
}
