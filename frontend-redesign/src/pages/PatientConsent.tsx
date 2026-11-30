import {useEffect,useState} from "react";
import {useParams} from "react-router-dom";
import {request,json} from "../api";
import {Btn,Panel} from "../ui";
type Result={state:"pending"|"accepted"|"rejected";notice:string|null};
export default function PatientConsent(){
 const {token}=useParams();
 const [result,setResult]=useState<Result|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(true),[confirmed,setConfirmed]=useState(false);
 const call=async(action:"inspect"|"accepted"|"rejected")=>{
   setBusy(true);setError("");
   try{setResult(await request<Result>("/sandbox/consents/public",undefined,json("POST",{token,action})));}
   catch(e){setError(e instanceof Error?e.message:"No se pudo consultar la solicitud.");}
   finally{setBusy(false);}
 };
 useEffect(()=>{if(token)void call("inspect");},[token]);
 return <div className="grid min-h-screen place-items-center bg-slate-950 p-5"><div className="w-full max-w-lg"><Panel title="BodyVision · Autorización">
 {busy&&<p className="text-sm text-slate-400">Procesando solicitud…</p>}
 {error&&<p role="alert" className="text-rose-300">{error}</p>}
 {result?.state==="pending"&&<div className="space-y-5"><p className="text-sm leading-relaxed text-slate-200">{result.notice}</p><label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>He leído la información y acepto voluntariamente.</label><div className="flex flex-wrap gap-3"><Btn variant="primary" disabled={busy||!confirmed} onClick={()=>call("accepted")}>Autorizar</Btn><Btn variant="outline" disabled={busy} onClick={()=>call("rejected")}>No autorizar</Btn></div></div>}
 {result?.state==="accepted"&&<p className="text-emerald-300">Autorización registrada. Ya puedes cerrar esta página.</p>}
 {result?.state==="rejected"&&<p className="text-slate-300">Solicitud rechazada. No se habilitará el tratamiento de datos.</p>}
 </Panel></div></div>;
}
