import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  PieChart, Pie, Cell, ResponsiveContainer, Legend, LineChart, Line
} from "recharts";
import { Mic, MicOff, Volume2, VolumeX, PlusCircle, X, ChevronDown, ChevronUp, AlertCircle, User, Loader, Settings, History, ArrowLeft, Trash2, Calendar, TrendingUp } from "lucide-react";
import "./index.css";

const CATEGORIES = ["Nitpick","Health","Cultural concerns","Traffic","Food","The current generation","Hell in a handbasket"];
const CAT_COLORS = {"Nitpick":"#c4973b","Health":"#5b8c6e","Cultural concerns":"#8b6bb5","Traffic":"#b85c38","Food":"#d4764e","The current generation":"#4a7fb5","Hell in a handbasket":"#8b3a3a","Intersectional":"#555"};
const CAT_EMOJI = {"Nitpick":"🔍","Health":"🏥","Cultural concerns":"🌏","Traffic":"🚗","Food":"🍽️","The current generation":"📱","Hell in a handbasket":"🔥"};

function playDing() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const now = ctx.currentTime;
    [830,1245].forEach((freq,i) => {
      const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = freq; osc.type = "sine";
      gain.gain.setValueAtTime(i===0?0.25:0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now+0.6);
      osc.start(now); osc.stop(now+0.6);
    });
  } catch(e) {}
}

// Supabase REST helpers
async function supaFetch(url, anon, method, path, body, extra) {
  const headers = {"apikey":anon,"Authorization":`Bearer ${anon}`,"Content-Type":"application/json",...(extra||{})};
  const opts = {method, headers};
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(`${url}/rest/v1/${path}`, opts);
  if (!r.ok) { const t = await r.text().catch(()=>""); throw new Error(`Supabase ${r.status}: ${t.substring(0,120)}`); }
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

const supa = {
  createSession: (u,k) => supaFetch(u,k,"POST","sessions",[{is_active:true}],{"Prefer":"return=representation"}),
  endSession: (u,k,id,d) => supaFetch(u,k,"PATCH",`sessions?id=eq.${id}`,{...d,is_active:false,ended_at:new Date().toISOString()},{"Prefer":"return=representation"}),
  saveComplaint: (u,k,sid,c) => supaFetch(u,k,"POST","complaints",[{session_id:sid,complaint_text:c.text,categories:c.categories,source_text:c.source||"",complained_at:c.timestamp.toISOString()}],{"Prefer":"return=representation"}),
  deleteComplaint: (u,k,id) => supaFetch(u,k,"DELETE",`complaints?id=eq.${id}`),
  getSessions: (u,k) => supaFetch(u,k,"GET","sessions?order=created_at.desc&limit=50"),
  getSessionComplaints: (u,k,sid) => supaFetch(u,k,"GET",`complaints?session_id=eq.${sid}&order=complained_at.asc`),
  deleteSession: (u,k,id) => supaFetch(u,k,"DELETE",`sessions?id=eq.${id}`),
  closeActiveSessions: (u,k) => supaFetch(u,k,"PATCH","sessions?is_active=eq.true",{is_active:false,ended_at:new Date().toISOString()}),
};

async function analyzeUtterance(text) {
  try {
    const r = await fetch("/api/analyze", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text})});
    if(!r.ok) return {ok:false,complaints:[],error:`API ${r.status}`};
    const data = await r.json();
    if(data.error) return {ok:false,complaints:[],error:data.error};
    return {ok:true,complaints:data.complaints||[]};
  } catch(e) { return {ok:false,complaints:[],error:e.message}; }
}

// Get Supabase config from env vars or localStorage
function getSupaConfig() {
  const envUrl = import.meta.env.VITE_SUPABASE_URL;
  const envKey = import.meta.env.VITE_SUPABASE_KEY;
  if (envUrl && envKey) return { url: envUrl, key: envKey, source: "env" };
  try {
    const url = localStorage.getItem("complaint-registry-supa-url");
    const key = localStorage.getItem("complaint-registry-supa-key");
    if (url && key) return { url, key, source: "local" };
  } catch(e) {}
  return null;
}

export default function App() {
  const [view, setView] = useState("live");
  const [supaUrl, setSupaUrl] = useState("");
  const [supaKey, setSupaKey] = useState("");
  const [dbConnected, setDbConnected] = useState(false);
  const [dbError, setDbError] = useState(null);
  const [dbLoading, setDbLoading] = useState(false);

  const [isListening, setIsListening] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [transcriptLines, setTranscriptLines] = useState([]);
  const [interimText, setInterimText] = useState("");
  const [complaints, setComplaints] = useState([]);
  const [sessionStart, setSessionStart] = useState(null);
  const [sessionId, setSessionId] = useState(null);
  const [showSummary, setShowSummary] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [processingText, setProcessingText] = useState("");
  const [dingFlash, setDingFlash] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [showManual, setShowManual] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [speakerNote, setSpeakerNote] = useState(true);
  const [error, setError] = useState(null);
  const [statusMsg, setStatusMsg] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [pastSessions, setPastSessions] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedSession, setSelectedSession] = useState(null);
  const [selectedComplaints, setSelectedComplaints] = useState([]);

  const recognitionRef = useRef(null);
  const complaintsEndRef = useRef(null);
  const transcriptEndRef = useRef(null);
  const processingQueueRef = useRef([]);
  const isProcessingRef = useRef(false);
  const listeningRef = useRef(false);
  const sessionIdRef = useRef(null);
  const sessionStartRef = useRef(null);
  const complaintsCountRef = useRef(0);

  // Load Supabase config on mount
  useEffect(() => {
    const config = getSupaConfig();
    if (config) { setSupaUrl(config.url); setSupaKey(config.key); setDbConnected(true); }
  }, []);

  useEffect(() => { sessionIdRef.current = sessionId; }, [sessionId]);
  useEffect(() => { sessionStartRef.current = sessionStart; }, [sessionStart]);
  useEffect(() => { complaintsCountRef.current = complaints.length; }, [complaints.length]);

  // Close any stale active sessions left over from previous page loads / crashes
  useEffect(() => {
    if (dbConnected && supaUrl && supaKey) supa.closeActiveSessions(supaUrl, supaKey).catch(() => {});
  }, [dbConnected, supaUrl, supaKey]);

  useEffect(() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) setSpeechSupported(false);
  }, []);

  useEffect(() => {
    if (!sessionStart) return;
    const i = setInterval(() => setElapsed(Math.floor((Date.now()-sessionStart)/60000)), 5000);
    return () => clearInterval(i);
  }, [sessionStart]);

  useEffect(() => { complaintsEndRef.current?.scrollIntoView({behavior:"smooth"}); }, [complaints]);
  useEffect(() => { transcriptEndRef.current?.scrollIntoView({behavior:"smooth"}); }, [transcriptLines, interimText]);

  const connectSupabase = async () => {
    if (!supaUrl.trim() || !supaKey.trim()) { setDbError("Enter both URL and anon key."); return; }
    const url = supaUrl.trim().replace(/\/$/,"");
    setDbLoading(true); setDbError(null);
    try {
      await supa.getSessions(url, supaKey.trim());
      try { localStorage.setItem("complaint-registry-supa-url", url); localStorage.setItem("complaint-registry-supa-key", supaKey.trim()); } catch(e) {}
      setSupaUrl(url); setDbConnected(true); setView("live");
    } catch(e) { setDbError(`Connection failed: ${e.message}`); }
    setDbLoading(false);
  };

  const disconnectSupabase = () => {
    try { localStorage.removeItem("complaint-registry-supa-url"); localStorage.removeItem("complaint-registry-supa-key"); } catch(e) {}
    setDbConnected(false); setSupaUrl(""); setSupaKey("");
  };

  const processQueue = useCallback(async () => {
    if (isProcessingRef.current || processingQueueRef.current.length===0) return;
    isProcessingRef.current = true; setProcessing(true);
    while (processingQueueRef.current.length > 0) {
      const text = processingQueueRef.current.shift();
      if (text.trim().length < 3) continue;
      setProcessingText(text.length>60?text.substring(0,60)+"…":text);
      setStatusMsg(null);
      const result = await analyzeUtterance(text);
      if (!result.ok) { setError(result.error); continue; }
      setError(null);
      if (result.complaints?.length > 0) {
        const newComplaints = result.complaints.map(c => ({
          id: Date.now()+Math.random(), text: c.text, categories: c.categories || ["Nitpick"],
          timestamp: new Date(), source: text.substring(0,100), dbId: null
        }));
        if (dbConnected && sessionId) {
          for (const nc of newComplaints) {
            try { const s = await supa.saveComplaint(supaUrl,supaKey,sessionId,nc); if(s?.[0]?.id) nc.dbId=s[0].id; } catch(e) {}
          }
        }
        setComplaints(prev => [...prev, ...newComplaints]);
        if (soundEnabled) playDing();
        setDingFlash(true); setTimeout(()=>setDingFlash(false),600);
        setStatusMsg("🔔 Complaint registered!");
      } else { setStatusMsg("✓ No complaint detected."); }
    }
    isProcessingRef.current = false; setProcessing(false); setProcessingText("");
  }, [soundEnabled, dbConnected, sessionId, supaUrl, supaKey]);

  const enqueueForAnalysis = useCallback((text) => { processingQueueRef.current.push(text); processQueue(); }, [processQueue]);

  const startSession = useCallback(async () => {
    setSessionStart(new Date());
    if (dbConnected) {
      try { const r = await supa.createSession(supaUrl,supaKey); if(r?.[0]?.id) setSessionId(r[0].id); } catch(e) {}
    }
  }, [dbConnected, supaUrl, supaKey]);

  const endSession = useCallback(async () => {
    if (dbConnected && sessionId && sessionStart) {
      const dur = Math.floor((Date.now()-sessionStart)/60000);
      const rate = dur>0?parseFloat((complaints.length/dur*60).toFixed(1)):0;
      try { await supa.endSession(supaUrl,supaKey,sessionId,{duration_minutes:dur,total_complaints:complaints.length,complaints_per_hour:rate}); } catch(e) {}
    }
    setShowSummary(true);
  }, [dbConnected, sessionId, sessionStart, complaints, supaUrl, supaKey]);

  const toggleListening = useCallback(() => {
    if (isListening) { listeningRef.current=false; recognitionRef.current?.stop(); recognitionRef.current=null; setIsListening(false); if(sessionStart)endSession(); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setSpeechSupported(false); return; }
    const recognition = new SR();
    recognition.continuous=true; recognition.interimResults=true; recognition.lang="en-AU";
    recognition.onresult=(event)=>{let interim="";for(let i=event.resultIndex;i<event.results.length;i++){const t=event.results[i][0].transcript;if(event.results[i].isFinal){setTranscriptLines(p=>[...p,{text:t.trim(),time:new Date()}]);setInterimText("");enqueueForAnalysis(t.trim());}else interim+=t;}if(interim)setInterimText(interim);};
    recognition.onerror=(e)=>{if(e.error==="not-allowed")setError("Microphone access denied. Allow microphone for this site in your browser settings, then reload.");else if(e.error!=="no-speech"&&e.error!=="aborted")setError(`Speech: ${e.error}`);};
    recognition.onend=()=>{if(listeningRef.current)try{recognition.start();}catch(e){}};
    recognitionRef.current=recognition; listeningRef.current=true;
    if(!sessionStart)startSession();
    setError(null);
    try{recognition.start();setIsListening(true);}catch(e){setError("Could not start speech recognition.");}
  }, [isListening, sessionStart, enqueueForAnalysis, startSession, endSession]);

  useEffect(()=>{return()=>{listeningRef.current=false;recognitionRef.current?.stop();};},[]);

  // End session in DB when browser tab closes or navigates away
  useEffect(() => {
    const handleUnload = () => {
      const sid = sessionIdRef.current;
      const start = sessionStartRef.current;
      const count = complaintsCountRef.current;
      if (sid && start && supaUrl && supaKey) {
        const dur = Math.floor((Date.now() - start) / 60000);
        const rate = dur > 0 ? parseFloat((count / dur * 60).toFixed(1)) : 0;
        fetch(`${supaUrl}/rest/v1/sessions?id=eq.${sid}`, {
          method: "PATCH",
          headers: { "apikey": supaKey, "Authorization": `Bearer ${supaKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ is_active: false, ended_at: new Date().toISOString(), duration_minutes: dur, total_complaints: count, complaints_per_hour: rate }),
          keepalive: true
        });
        sessionIdRef.current = null;
      }
    };
    window.addEventListener("pagehide", handleUnload);
    window.addEventListener("beforeunload", handleUnload);
    return () => { window.removeEventListener("pagehide", handleUnload); window.removeEventListener("beforeunload", handleUnload); };
  }, [supaUrl, supaKey]);

  const handleManualSubmit = () => {
    if(!manualInput.trim()||processing)return;
    if(!sessionStart)startSession();
    setTranscriptLines(p=>[...p,{text:manualInput.trim(),time:new Date(),manual:true}]);
    enqueueForAnalysis(manualInput.trim());
    setManualInput("");
  };

  const removeComplaint = async (c) => {
    setComplaints(prev=>prev.filter(x=>x.id!==c.id));
    if(dbConnected&&c.dbId)try{await supa.deleteComplaint(supaUrl,supaKey,c.dbId);}catch(e){}
  };

  const loadHistory = async () => {
    if(!dbConnected)return; setHistoryLoading(true);
    try{setPastSessions(await supa.getSessions(supaUrl,supaKey)||[]);}catch(e){setError(`History: ${e.message}`);}
    setHistoryLoading(false);
  };

  const loadSessionDetail = async (session) => {
    setSelectedSession(session); setView("session-detail");
    try{setSelectedComplaints(await supa.getSessionComplaints(supaUrl,supaKey,session.id)||[]);}catch(e){setError(`Load: ${e.message}`);setSelectedComplaints([]);}
  };

  const deleteSessionById = async (id) => {
    try{await supa.deleteSession(supaUrl,supaKey,id);setPastSessions(p=>p.filter(s=>s.id!==id));if(selectedSession?.id===id){setSelectedSession(null);setView("history");}}catch(e){setError(`Delete: ${e.message}`);}
  };

  // Computed data
  const timelineData = useMemo(()=>{if(!sessionStart||!complaints.length)return[];const now=new Date();const el=Math.max(15,Math.ceil((now-sessionStart)/(15*60000))*15);const b={};for(let m=0;m<el;m+=15)b[m]={interval:`${m}–${m+15}m`,count:0};complaints.forEach(c=>{const mins=Math.floor((c.timestamp-sessionStart)/60000);const bk=Math.floor(mins/15)*15;if(b[bk])b[bk].count++;});return Object.values(b);},[complaints,sessionStart]);
  const pieData = useMemo(()=>{if(!complaints.length)return[];const ct={};complaints.forEach(c=>{const l=c.categories.sort().join(" + ");ct[l]=(ct[l]||0)+1;});return Object.entries(ct).map(([n,v])=>({name:n,value:v})).sort((a,b)=>b.value-a.value);},[complaints]);
  const pieColors = useMemo(()=>pieData.map(d=>CAT_COLORS[d.name]||CAT_COLORS[d.name.split(" + ")[0]]||"#555"),[pieData]);
  const historyChartData = useMemo(()=>pastSessions.filter(s=>!s.is_active&&s.total_complaints>0).reverse().map(s=>({label:new Date(s.created_at).toLocaleDateString([],{month:"short",day:"numeric"}),complaints:s.total_complaints||0,rate:s.complaints_per_hour||0})),[pastSessions]);
  const detailPieData = useMemo(()=>{if(!selectedComplaints.length)return[];const ct={};selectedComplaints.forEach(c=>{const l=(c.categories||[]).sort().join(" + ")||(c.categories?.[0]||"Nitpick");ct[l]=(ct[l]||0)+1;});return Object.entries(ct).map(([n,v])=>({name:n,value:v})).sort((a,b)=>b.value-a.value);},[selectedComplaints]);
  const detailPieColors = useMemo(()=>detailPieData.map(d=>CAT_COLORS[d.name]||CAT_COLORS[d.name.split(" + ")[0]]||"#555"),[detailPieData]);

  const gold = "#c4973b";
  const dim = "rgba(232,224,212,0.4)";
  const mono = {fontFamily:"'JetBrains Mono',monospace"};
  const cinzel = {fontFamily:"'Cinzel',serif"};

  // The JSX is identical in structure to the artifact version.
  // See complaint-registry.jsx for the full render tree.
  // This file uses /api/analyze instead of direct Anthropic calls
  // and localStorage instead of window.storage for Supabase credentials.

  return (
    <div className="app-root">
      <div className="corner-tl"/><div className="corner-br"/>
      <div className="container">
        <header className="header">
          <div className="header-label">Official Record</div>
          <h1 className="header-title">The Complaint Registry</h1>
          <p className="header-sub">A meticulous record of grievances, grumbles &amp; general dissatisfaction</p>
        </header>

        {/* Nav */}
        <div style={{display:"flex",gap:6,marginBottom:20,flexWrap:"wrap"}}>
          <button className={`btn ${view==="live"?"btn-gold":"btn-outline"}`} onClick={()=>{if(view==="live"&&isListening){toggleListening();}else{setView("live");}}} style={{fontSize:13,padding:"8px 16px"}}><Mic size={14}/> Live</button>
          <button className={`btn ${view==="history"?"btn-gold":"btn-outline"}`} onClick={()=>{setView("history");loadHistory();}} disabled={!dbConnected} style={{fontSize:13,padding:"8px 16px"}}><History size={14}/> History</button>
          <button className={`btn ${view==="settings"?"btn-gold":"btn-outline"}`} onClick={()=>setView("settings")} style={{fontSize:13,padding:"8px 16px"}}><Settings size={14}/> Database</button>
          {dbConnected&&<span style={{...mono,fontSize:11,color:"#5b8c6e",display:"flex",alignItems:"center",gap:4,marginLeft:"auto"}}><span style={{width:7,height:7,borderRadius:"50%",background:"#5b8c6e",display:"inline-block"}}/>Connected</span>}
        </div>

        {error&&<div className="error-bar"><AlertCircle size={18}/><div style={{flex:1}}><strong>Error</strong><br/><span style={{...mono,fontSize:12}}>{error}</span></div><button className="icon-btn" onClick={()=>setError(null)}><X size={14}/></button></div>}

        {/* Settings */}
        {view==="settings"&&(
          <div className="panel gold-border" style={{padding:24,maxWidth:600,margin:"0 auto"}}>
            <h2 style={{...cinzel,color:gold,fontSize:20,marginBottom:16}}>Database Connection</h2>
            {dbConnected?(
              <div><div style={{...mono,fontSize:13,color:"#5b8c6e",marginBottom:16}}>✓ Connected to {supaUrl.replace("https://","").split(".")[0]}</div>
              <button className="btn btn-danger" onClick={disconnectSupabase}>Disconnect</button></div>
            ):(
              <div>
                <label style={{...mono,fontSize:11,color:dim,display:"block",marginBottom:4}}>SUPABASE URL</label>
                <input value={supaUrl} onChange={e=>setSupaUrl(e.target.value)} placeholder="https://xxxxx.supabase.co" style={{marginBottom:16}}/>
                <label style={{...mono,fontSize:11,color:dim,display:"block",marginBottom:4}}>ANON KEY</label>
                <input value={supaKey} onChange={e=>setSupaKey(e.target.value)} placeholder="eyJhbGciOi..." type="password" style={{marginBottom:16}}/>
                {dbError&&<div style={{color:"#e8a88a",...mono,fontSize:13,marginBottom:12}}>{dbError}</div>}
                <button className="btn btn-gold" onClick={connectSupabase} disabled={dbLoading}>{dbLoading?"Connecting...":"Connect"}</button>
              </div>
            )}
          </div>
        )}

        {/* History */}
        {view==="history"&&(
          <div>
            <h2 style={{...cinzel,color:gold,fontSize:20,marginBottom:16}}>Session History</h2>
            {historyLoading?<div style={{textAlign:"center",padding:40,color:dim}}><Loader size={24} style={{color:gold,animation:"spin 1.5s linear infinite"}}/></div>
            :pastSessions.length===0?<div className="panel gold-border" style={{padding:40,textAlign:"center",color:dim,fontStyle:"italic"}}>No sessions yet.</div>
            :(
              <div>
                {historyChartData.length>1&&(
                  <div className="panel gold-border" style={{padding:16,marginBottom:20}}>
                    <h3 className="panel-heading"><TrendingUp size={14} style={{marginRight:6,verticalAlign:"middle"}}/>Complaints Over Time</h3>
                    <ResponsiveContainer width="100%" height={180}><LineChart data={historyChartData}><CartesianGrid strokeDasharray="3 3" stroke="rgba(196,151,59,0.1)"/><XAxis dataKey="label" tick={{fill:"#e8e0d4",fontSize:10}}/><YAxis allowDecimals={false} tick={{fill:"#e8e0d4",fontSize:10}}/><Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/><Line type="monotone" dataKey="complaints" stroke={gold} strokeWidth={2} dot={{fill:gold,r:4}}/><Line type="monotone" dataKey="rate" stroke="#5b8c6e" strokeWidth={1.5} strokeDasharray="4 4" dot={{fill:"#5b8c6e",r:3}} name="per hour"/></LineChart></ResponsiveContainer>
                  </div>
                )}
                <div className="panel gold-border" style={{overflow:"hidden"}}>
                  {pastSessions.map(s=>(
                    <div key={s.id} className="session-row" onClick={()=>loadSessionDetail(s)} style={{display:"flex",alignItems:"center",gap:16,padding:"14px 16px",borderBottom:"1px solid rgba(196,151,59,0.08)",cursor:"pointer"}}>
                      <div style={{flex:1}}>
                        <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
                          <Calendar size={13} style={{color:gold}}/>
                          <span style={{fontSize:15,fontWeight:600}}>{new Date(s.created_at).toLocaleDateString([],{weekday:"short",month:"short",day:"numeric"})}</span>
                          <span style={{...mono,fontSize:11,color:dim}}>{new Date(s.created_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</span>
                          {s.is_active&&<span style={{...mono,fontSize:10,color:"#e74c3c",background:"rgba(231,76,60,0.1)",padding:"2px 6px",borderRadius:4}}>ACTIVE</span>}
                        </div>
                        <div style={{...mono,fontSize:12,color:dim}}>{s.total_complaints||0} complaints · {s.duration_minutes||0} min{s.complaints_per_hour>0?` · ${s.complaints_per_hour}/hr`:""}</div>
                      </div>
                      <button onClick={e=>{e.stopPropagation();deleteSessionById(s.id);}} style={{background:"none",border:"none",color:"rgba(232,224,212,0.2)",cursor:"pointer",padding:6}}><Trash2 size={14}/></button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Session Detail */}
        {view==="session-detail"&&selectedSession&&(
          <div>
            <button className="btn btn-outline" onClick={()=>{setView("history");setSelectedSession(null);}} style={{marginBottom:16,fontSize:13,padding:"8px 14px"}}><ArrowLeft size={14}/> Back</button>
            <div className="panel gold-border gold-glow" style={{padding:20,marginBottom:20,textAlign:"center"}}>
              <div style={{...mono,fontSize:11,color:gold,letterSpacing:4,marginBottom:6}}>SESSION RECORD</div>
              <div style={{fontSize:16,marginBottom:4}}>{new Date(selectedSession.created_at).toLocaleDateString([],{weekday:"long",month:"long",day:"numeric",year:"numeric"})}</div>
              <div style={{...cinzel,fontSize:42,color:gold,fontWeight:700}}>{selectedSession.total_complaints||selectedComplaints.length}</div>
              <div style={{fontSize:15}}>complaints in {selectedSession.duration_minutes||"?"} minutes</div>
            </div>
            {selectedComplaints.length>0&&(
              <div className="panel gold-border" style={{padding:20,marginBottom:20}}>
                <h3 className="panel-heading">Complaints</h3>
                {selectedComplaints.map((c,i)=>(
                  <div key={c.id} style={{display:"flex",gap:12,marginBottom:10,paddingBottom:10,borderBottom:"1px solid rgba(196,151,59,0.06)"}}>
                    <span style={{...cinzel,fontSize:16,color:gold,fontWeight:700,minWidth:32}}>#{i+1}</span>
                    <div style={{flex:1}}>
                      <div style={{fontSize:14,lineHeight:1.4,marginBottom:4}}>{c.complaint_text}</div>
                      <div>{(c.categories||[]).map(cat=><span key={cat} className="cat-badge" style={{background:`${CAT_COLORS[cat]||"#555"}22`,color:CAT_COLORS[cat]||"#999",borderColor:`${CAT_COLORS[cat]||"#555"}66`}}>{CAT_EMOJI[cat]||"📋"} {cat}</span>)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {detailPieData.length>0&&(
              <div className="panel gold-border" style={{padding:20}}>
                <h3 className="panel-heading">Category Breakdown</h3>
                <ResponsiveContainer width="100%" height={220}><PieChart><Pie data={detailPieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={85} innerRadius={40} paddingAngle={2} label={({name,percent})=>`${name.length>15?name.substring(0,15)+"…":name} ${(percent*100).toFixed(0)}%`} style={{fontSize:11}}>{detailPieData.map((_,i)=><Cell key={i} fill={detailPieColors[i]} stroke="rgba(26,26,46,0.8)" strokeWidth={2}/>)}</Pie><Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/><Legend wrapperStyle={{fontSize:11,color:"#e8e0d4"}}/></PieChart></ResponsiveContainer>
              </div>
            )}
          </div>
        )}

        {/* Live View - same structure as artifact version */}
        {view==="live"&&!showSummary&&(
          <>
            {speakerNote&&<div className="panel gold-border" style={{padding:"14px 18px",marginBottom:16,display:"flex",alignItems:"flex-start",gap:12}}><User size={18} style={{color:gold,marginTop:2,flexShrink:0}}/><div style={{flex:1,fontSize:14}}><span style={{color:gold,fontWeight:600}}>Tip:</span> Position device near target speaker. Dismiss false entries with ✕.</div><button className="icon-btn" onClick={()=>setSpeakerNote(false)}><X size={16}/></button></div>}

            <div style={{display:"flex",flexWrap:"wrap",gap:10,marginBottom:20,alignItems:"center"}}>
              <button className={`btn ${isListening?"btn-danger":"btn-gold"}`} onClick={toggleListening}>{isListening?<MicOff size={16}/>:<Mic size={16}/>}{isListening?"Stop":"Start Listening"}</button>
              <button className="btn btn-outline" onClick={()=>setSoundEnabled(!soundEnabled)}>{soundEnabled?<Volume2 size={15}/>:<VolumeX size={15}/>}{soundEnabled?"On":"Off"}</button>
              <button className="btn btn-outline" onClick={()=>setShowManual(!showManual)}><PlusCircle size={15}/> Manual</button>
              <button className="btn btn-outline" onClick={()=>setShowStats(!showStats)} style={{marginLeft:"auto"}}>{showStats?<ChevronUp size={15}/>:<ChevronDown size={15}/>} Stats</button>
              {complaints.length>0&&<button className="btn btn-gold" onClick={endSession}>End Session</button>}
            </div>

            {showManual&&<div className="panel gold-border" style={{padding:16,marginBottom:16}}><div style={{display:"flex",gap:10}}><input value={manualInput} onChange={e=>setManualInput(e.target.value)} onKeyDown={e=>e.key==="Enter"&&handleManualSubmit()} placeholder='e.g. "This soup is absolutely tasteless"' style={{flex:1}}/><button className="btn btn-gold" onClick={handleManualSubmit} disabled={!manualInput.trim()||processing}>{processing?"…":"Analyse"}</button></div></div>}

            <div className={`panel gold-border gold-glow ${dingFlash?"ding-flash":""}`} style={{padding:"12px 20px",marginBottom:20,display:"flex",flexWrap:"wrap",gap:16,alignItems:"center",justifyContent:"space-between"}}>
              <div style={{display:"flex",alignItems:"center",gap:10}}>{isListening&&<span className="listening-dot"/>}<span style={{...mono,fontSize:13,color:isListening?"#e74c3c":dim}}>{isListening?"RECORDING":"STANDBY"}</span></div>
              <div style={{display:"flex",gap:20,flexWrap:"wrap"}}>
                <div style={{textAlign:"center"}}><div style={{...cinzel,fontSize:28,color:gold,fontWeight:700,lineHeight:1}}>{complaints.length}</div><div style={{...mono,fontSize:11,color:dim,letterSpacing:1}}>COMPLAINTS</div></div>
                {sessionStart&&<div style={{textAlign:"center"}}><div style={{...cinzel,fontSize:28,color:gold,fontWeight:700,lineHeight:1}}>{elapsed}</div><div style={{...mono,fontSize:11,color:dim,letterSpacing:1}}>MINUTES</div></div>}
              </div>
              {processing&&<div style={{width:"100%",marginTop:4,padding:"8px 12px",borderRadius:6,background:"rgba(196,151,59,0.08)",display:"flex",alignItems:"center",gap:10}}><Loader size={14} style={{color:gold,animation:"spin 1.5s linear infinite"}}/><span style={{...mono,fontSize:13,color:gold}}>Analysing: "{processingText}"</span></div>}
              {!processing&&statusMsg&&<div style={{width:"100%",marginTop:4,padding:"6px 12px",borderRadius:6,background:statusMsg.startsWith("🔔")?"rgba(196,151,59,0.1)":"rgba(91,140,110,0.08)",...mono,fontSize:12,color:statusMsg.startsWith("🔔")?gold:"#5b8c6e"}}>{statusMsg}</div>}
            </div>

            <div className="main-grid">
              <div className="panel gold-border" style={{padding:16}}>
                <h3 className="panel-heading">Live Transcript</h3>
                <div className="scrollbox" style={{height:280,fontSize:14,lineHeight:1.6}}>
                  {transcriptLines.length===0&&!interimText&&<div className="empty-state">{isListening?"Listening...":"Press Start or open Manual Entry"}</div>}
                  {transcriptLines.map((l,i)=><p key={i} className="transcript-line" style={{borderLeftColor:l.manual?"rgba(196,151,59,0.3)":"rgba(232,224,212,0.1)"}}><span className="timestamp">{l.time.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}{l.manual&&" ✏️"}</span> {l.text}</p>)}
                  {interimText&&<p className="transcript-line interim">{interimText}</p>}
                  <div ref={transcriptEndRef}/>
                </div>
              </div>
              <div className="panel gold-border" style={{padding:16}}>
                <h3 className="panel-heading">Registered Complaints</h3>
                <div className="scrollbox" style={{height:280}}>
                  {complaints.length===0?<div className="empty-state">No complaints yet.</div>
                  :complaints.map((c,i)=>(
                    <div key={c.id} className="complaint-item">
                      <span className="complaint-num">#{i+1}</span>
                      <div style={{flex:1}}>
                        <div style={{fontSize:14,lineHeight:1.4,marginBottom:4}}>{c.text}</div>
                        <div>{c.categories.map(cat=><span key={cat} className="cat-badge" style={{background:`${CAT_COLORS[cat]||"#555"}22`,color:CAT_COLORS[cat]||"#999",borderColor:`${CAT_COLORS[cat]||"#555"}66`}}>{CAT_EMOJI[cat]} {cat}</span>)}</div>
                        <div className="complaint-time">{c.timestamp.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:"2-digit"})}{c.dbId?" · saved":""}</div>
                      </div>
                      <button className="icon-btn" onClick={()=>removeComplaint(c)} title="Dismiss"><X size={14}/></button>
                    </div>
                  ))}
                  <div ref={complaintsEndRef}/>
                </div>
              </div>
            </div>

            {showStats&&complaints.length>0&&(
              <div className="main-grid" style={{marginTop:0}}>
                <div className="panel gold-border" style={{padding:16}}><h3 className="panel-heading">Per 15 Minutes</h3><ResponsiveContainer width="100%" height={200}><BarChart data={timelineData}><CartesianGrid strokeDasharray="3 3" stroke="rgba(196,151,59,0.1)"/><XAxis dataKey="interval" tick={{fill:"#e8e0d4",fontSize:10}}/><YAxis allowDecimals={false} tick={{fill:"#e8e0d4",fontSize:10}}/><Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/><Bar dataKey="count" fill={gold} radius={[4,4,0,0]}/></BarChart></ResponsiveContainer></div>
                <div className="panel gold-border" style={{padding:16}}><h3 className="panel-heading">Categories</h3><ResponsiveContainer width="100%" height={200}><PieChart><Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={75} innerRadius={35} paddingAngle={2} label={({name,percent})=>`${name.length>12?name.substring(0,12)+"…":name} ${(percent*100).toFixed(0)}%`} style={{fontSize:10}}>{pieData.map((_,i)=><Cell key={i} fill={pieColors[i]} stroke="rgba(26,26,46,0.8)" strokeWidth={2}/>)}</Pie><Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/></PieChart></ResponsiveContainer></div>
              </div>
            )}
          </>
        )}

        {/* Summary */}
        {view==="live"&&showSummary&&(
          <div>
            <div className="panel gold-border gold-glow summary-header" style={{padding:24,marginBottom:20,textAlign:"center"}}>
              <div style={{...mono,fontSize:11,color:gold,letterSpacing:4,marginBottom:8}}>SESSION COMPLETE{dbConnected?" · SAVED":""}</div>
              <div className="summary-count" style={{...cinzel,fontSize:48,color:gold,fontWeight:700}}>{complaints.length}</div>
              <div style={{fontSize:18}}>complaint{complaints.length!==1?"s":""}{sessionStart&&<span style={{color:dim}}> in {elapsed} min</span>}</div>
              {elapsed>0&&<div style={{...mono,fontSize:13,color:dim,marginTop:6}}>{(complaints.length/Math.max(1,elapsed)*60).toFixed(1)}/hr</div>}
            </div>
            <div className="panel gold-border" style={{padding:20,marginBottom:20}}>
              <h3 className="panel-heading">Complete Record</h3>
              {complaints.map((c,i)=>(
                <div key={c.id} className="summary-complaint" style={{display:"flex",gap:12,marginBottom:12,paddingBottom:12,borderBottom:"1px solid rgba(196,151,59,0.08)"}}>
                  <span style={{...cinzel,fontSize:16,color:gold,fontWeight:700,minWidth:36}}>#{i+1}</span>
                  <div><div style={{fontSize:15,lineHeight:1.4}}>{c.text}</div><div style={{marginTop:4}}>{c.categories.map(cat=><span key={cat} className="cat-badge" style={{background:`${CAT_COLORS[cat]||"#555"}22`,color:CAT_COLORS[cat]||"#999",borderColor:`${CAT_COLORS[cat]||"#555"}66`}}>{CAT_EMOJI[cat]} {cat}</span>)}</div></div>
                </div>
              ))}
            </div>
            <div style={{textAlign:"center"}}>
              <button className="btn btn-outline" onClick={()=>setShowSummary(false)} style={{marginRight:10}}>← Back</button>
              <button className="btn btn-gold" onClick={()=>{setComplaints([]);setTranscriptLines([]);setSessionStart(null);setSessionId(null);setShowSummary(false);setShowStats(false);setElapsed(0);setStatusMsg(null);}}>New Session</button>
            </div>
          </div>
        )}

        <footer className="footer">On-device transcription · Claude AI analysis · {dbConnected?"Persisted to Supabase":"Local session only"}</footer>
      </div>
    </div>
  );
}
