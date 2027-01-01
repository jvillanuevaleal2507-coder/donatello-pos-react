import { useState } from "react";
import { normalizeTotpCode } from "./adminMfa.js";

// A single focusable input is more reliable on mobile and with password
// managers than six separately focusable fields. The cells are visual only.
export default function TotpCodeInput({ id, value, onChange, disabled }) {
  const [focused, setFocused] = useState(false);
  const [cursor, setCursor] = useState(0);
  const active = Math.min(cursor, 5);

  function update(e) {
    const raw = e.currentTarget.value;
    onChange(normalizeTotpCode(raw));
    setCursor(Math.min(normalizeTotpCode(raw.slice(0,e.currentTarget.selectionStart ?? raw.length)).length,6));
  }
  function paste(e) {
    const pasted=normalizeTotpCode(e.clipboardData.getData("text"));
    // A complete copied code should replace the previous one, not append.
    if (pasted.length===6) {
      e.preventDefault();
      onChange(pasted);
      setCursor(6);
    }
  }

  return <div style={{position:"relative",width:"100%",minWidth:0,margin:"4px 0 8px"}}>
    <div aria-hidden="true" style={{display:"grid",gridTemplateColumns:"repeat(6,minmax(0,1fr))",gap:"clamp(5px,1.6vw,9px)"}}>
      {Array.from({length:6},(_,index)=>{
        const selected=focused && active===index && !disabled;
        return <span key={index} data-totp-cell={index} style={{
          boxSizing:"border-box",height:"clamp(46px,12vw,60px)",borderRadius:11,
          border:selected?"2px solid #174d36":"1px solid #c8d0c9",
          boxShadow:selected?"0 0 0 3px #174d3620":"none",
          background:disabled?"#f5f4f0":"#fff",color:"#174d36",
          display:"flex",alignItems:"center",justifyContent:"center",
          fontSize:"clamp(20px,6vw,30px)",fontWeight:800,fontVariantNumeric:"tabular-nums",
          minWidth:0
        }}>{value[index] || ""}</span>;
      })}
    </div>
    <input id={id} type="text" inputMode="numeric" autoComplete="one-time-code"
      autoCapitalize="off" spellCheck={false} pattern="[0-9]{6}"
      value={value} onChange={update} onPaste={paste} disabled={disabled}
      onFocus={e=>{setFocused(true);setCursor(e.currentTarget.selectionStart ?? value.length);}}
      onBlur={()=>setFocused(false)}
      onSelect={e=>setCursor(e.currentTarget.selectionStart ?? value.length)}
      style={{position:"absolute",inset:0,width:"100%",height:"100%",boxSizing:"border-box",opacity:0,cursor:"text",margin:0,fontSize:16}}/>
  </div>;
}
