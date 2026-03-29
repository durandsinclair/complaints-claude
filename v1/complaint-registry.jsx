import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  PieChart, Pie, Cell, ResponsiveContainer, Legend, LineChart, Line
} from "recharts";
import { Mic, MicOff, Volume2, VolumeX, PlusCircle, X, ChevronDown, ChevronUp, AlertCircle, User, Loader, Settings, History, ArrowLeft, Trash2, Calendar, Clock, TrendingUp } from "lucide-react";

// ─── CONSTANTS ───
const CATEGORIES = ["Nitpick","Health","Cultural concerns","Traffic","Food","The current generation","Hell in a handbasket"];
const CAT_COLORS = {"Nitpick":"#c4973b","Health":"#5b8c6e","Cultural concerns":"#8b6bb5","Traffic":"#b85c38","Food":"#d4764e","The current generation":"#4a7fb5","Hell in a handbasket":"#8b3a3a","Intersectional":"#555"};
const CAT_EMOJI = {"Nitpick":"🔍","Health":"🏥","Cultural concerns":"🌏","Traffic":"🚗","Food":"🍽️","The current generation":"📱","Hell in a handbasket":"🔥"};

const EXAMPLE_CONTEXT = `Past complaint examples for calibration:
- The spiciness of Durand's food
- The wetness of Canada's snow
- The Ramada Inn (in general)
- The cost of the Internet
- The wateriness of the ship's lemon drink
- Eric's planning / not knowing what to order
- Michelle only having an iPhone and not a proper camera
- Eric manipulating her images
- The low quality of Lido's restaurant and the softness of their toast
- The flavour of the onion soup she once had
- The Russian boat she once went on
- The sogginess of the bread in French Onion Soup
- The footwear choices of other diners
- Eric's trousers
- The lack of pineapple in the pina colada
- American coffee
- What Michelle was eating
- Durand's beard / Her ex-husband's beard / Beards in general
- The soft edge on someone else's picture of the moon
- The salmon`;

// ─── AUDIO ───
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

// ─── SUPABASE HELPERS ───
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
  createSession: (url,key) => supaFetch(url,key,"POST","sessions",[{is_active:true}],{"Prefer":"return=representation"}),
  
  endSession: (url,key,id,data) => supaFetch(url,key,"PATCH",`sessions?id=eq.${id}`,{...data, is_active:false, ended_at: new Date().toISOString()},{"Prefer":"return=representation"}),
  
  saveComplaint: (url,key,sessionId,c) => supaFetch(url,key,"POST","complaints",[{
    session_id: sessionId,
    complaint_text: c.text,
    categories: c.categories,
    source_text: c.source || "",
    complained_at: c.timestamp.toISOString()
  }],{"Prefer":"return=representation"}),
  
  deleteComplaint: (url,key,id) => supaFetch(url,key,"DELETE",`complaints?id=eq.${id}`,null),
  
  getSessions: (url,key) => supaFetch(url,key,"GET","sessions?order=created_at.desc&limit=50"),
  
  getSessionComplaints: (url,key,sessionId) => supaFetch(url,key,"GET",`complaints?session_id=eq.${sessionId}&order=complained_at.asc`),
  
  deleteSession: (url,key,id) => supaFetch(url,key,"DELETE",`sessions?id=eq.${id}`),
  
  updateSessionStats: (url,key,id,total,rate) => supaFetch(url,key,"PATCH",`sessions?id=eq.${id}`,{total_complaints:total, complaints_per_hour:rate},{"Prefer":"return=representation"}),
};

// ─── AI ANALYSIS ───
const PROMPT = (text) => `You are a complaint detection system analyzing live transcribed speech.
Identify specific complaints—expressions of dissatisfaction, criticism, grumbling, or negative opinions.

${EXAMPLE_CONTEXT}

The speaker tends to complain about food, people's appearances, service quality, technology, other people's choices, and general decline.

UTTERANCE: "${text}"

Respond ONLY with valid JSON (no markdown, no backticks):
If complaint(s): {"complaints":[{"text":"one pithy sentence","categories":["cat1"]}]}
If none: {"complaints":[]}

Categories (pick ALL that apply):
- Nitpick: Small, petty complaints about minor details
- Health: Health, hygiene, physical comfort
- Cultural concerns: Cultural differences, customs, social norms
- Traffic: Traffic, transport, logistics, travel
- Food: Food, drink, dining quality
- The current generation: Young people, modern technology, changing times
- Hell in a handbasket: General societal/moral decline

RESPOND ONLY WITH JSON.`;

async function analyzeUtterance(text) {
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({model:"claude-sonnet-4-20250514",max_tokens:1000,messages:[{role:"user",content:PROMPT(text)}]})
    });
    if(!r.ok){const t=await r.text().catch(()=>"");return{ok:false,complaints:[],error:`API ${r.status}: ${t.substring(0,120)}`};}
    const data=await r.json();
    if(data.error) return{ok:false,complaints:[],error:`API error: ${data.error.message||""}`};
    const raw=data.content?.map(b=>b.text||"").join("")||"";
    if(!raw) return{ok:false,complaints:[],error:"Empty API response"};
    const cleaned=raw.replace(/```json|```/g,"").trim();
    try{const p=JSON.parse(cleaned);return{ok:true,complaints:p.complaints||[]};}
    catch(e){return{ok:false,complaints:[],error:`Parse error: "${cleaned.substring(0,80)}…"`};}
  }catch(e){return{ok:false,complaints:[],error:`Network: ${e.message}`};}
}

// ─── MAIN COMPONENT ───
export default function ComplaintRegistry() {
  // View: "live" | "history" | "settings" | "session-detail"
  const [view, setView] = useState("live");
  
  // Supabase config
  const [supaUrl, setSupaUrl] = useState("");
  const [supaKey, setSupaKey] = useState("");
  const [dbConnected, setDbConnected] = useState(false);
  const [dbError, setDbError] = useState(null);
  const [dbLoading, setDbLoading] = useState(false);
  
  // Live session
  const [isListening, setIsListening] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [transcriptLines, setTranscriptLines] = useState([]);
  const [interimText, setInterimText] = useState("");
  const [complaints, setComplaints] = useState([]);
  const [sessionStart, setSessionStart] = useState(null);
  const [sessionId, setSessionId] = useState(null); // Supabase session UUID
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

  // History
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

  // ─── LOAD SUPABASE CONFIG FROM STORAGE ───
  useEffect(() => {
    (async () => {
      try {
        const urlRes = await window.storage.get("supabase-url");
        const keyRes = await window.storage.get("supabase-key");
        if (urlRes?.value && keyRes?.value) {
          setSupaUrl(urlRes.value);
          setSupaKey(keyRes.value);
          setDbConnected(true);
        }
      } catch(e) { /* no stored config */ }
    })();
  }, []);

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

  // ─── SUPABASE CONNECT ───
  const connectSupabase = async () => {
    if (!supaUrl.trim() || !supaKey.trim()) { setDbError("Please enter both URL and anon key."); return; }
    const url = supaUrl.trim().replace(/\/$/,"");
    setDbLoading(true); setDbError(null);
    try {
      await supa.getSessions(url, supaKey.trim());
      await window.storage.set("supabase-url", url);
      await window.storage.set("supabase-key", supaKey.trim());
      setSupaUrl(url);
      setDbConnected(true);
      setView("live");
    } catch(e) {
      setDbError(`Connection failed: ${e.message}. Check your URL and anon key, and make sure you've run the schema SQL.`);
    }
    setDbLoading(false);
  };

  const disconnectSupabase = async () => {
    try { await window.storage.delete("supabase-url"); await window.storage.delete("supabase-key"); } catch(e) {}
    setDbConnected(false); setSupaUrl(""); setSupaKey("");
  };

  // ─── PROCESS QUEUE ───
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
          id: Date.now()+Math.random(),
          text: c.text,
          categories: c.categories || ["Nitpick"],
          timestamp: new Date(),
          source: text.substring(0,100),
          dbId: null // will be set after save
        }));
        
        // Save each to Supabase
        if (dbConnected && sessionId) {
          for (const nc of newComplaints) {
            try {
              const saved = await supa.saveComplaint(supaUrl, supaKey, sessionId, nc);
              if (saved?.[0]?.id) nc.dbId = saved[0].id;
            } catch(e) { console.warn("DB save failed:", e); }
          }
        }

        setComplaints(prev => [...prev, ...newComplaints]);
        if (soundEnabled) playDing();
        setDingFlash(true); setTimeout(()=>setDingFlash(false),600);
        setStatusMsg("🔔 Complaint registered!");
      } else {
        setStatusMsg("✓ No complaint detected.");
      }
    }
    isProcessingRef.current = false; setProcessing(false); setProcessingText("");
  }, [soundEnabled, dbConnected, sessionId, supaUrl, supaKey]);

  const enqueueForAnalysis = useCallback((text) => {
    processingQueueRef.current.push(text);
    processQueue();
  }, [processQueue]);

  // ─── START SESSION ───
  const startSession = useCallback(async () => {
    setSessionStart(new Date());
    if (dbConnected) {
      try {
        const res = await supa.createSession(supaUrl, supaKey);
        if (res?.[0]?.id) setSessionId(res[0].id);
      } catch(e) { console.warn("Session create failed:", e); }
    }
  }, [dbConnected, supaUrl, supaKey]);

  // ─── END SESSION ───
  const endSession = useCallback(async () => {
    if (dbConnected && sessionId && sessionStart) {
      const dur = Math.floor((Date.now()-sessionStart)/60000);
      const rate = dur > 0 ? parseFloat((complaints.length/dur*60).toFixed(1)) : 0;
      try {
        await supa.endSession(supaUrl, supaKey, sessionId, {
          duration_minutes: dur,
          total_complaints: complaints.length,
          complaints_per_hour: rate
        });
      } catch(e) { console.warn("Session end save failed:", e); }
    }
    setShowSummary(true);
  }, [dbConnected, sessionId, sessionStart, complaints, supaUrl, supaKey]);

  // ─── TOGGLE LISTENING ───
  const toggleListening = useCallback(() => {
    if (isListening) {
      listeningRef.current = false; recognitionRef.current?.stop(); recognitionRef.current = null;
      setIsListening(false); return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setSpeechSupported(false); return; }
    const recognition = new SR();
    recognition.continuous = true; recognition.interimResults = true; recognition.lang = "en-AU";
    recognition.onresult = (event) => {
      let interim = "";
      for (let i=event.resultIndex;i<event.results.length;i++){
        const t=event.results[i][0].transcript;
        if(event.results[i].isFinal){setTranscriptLines(p=>[...p,{text:t.trim(),time:new Date()}]);setInterimText("");enqueueForAnalysis(t.trim());}
        else interim+=t;
      }
      if(interim) setInterimText(interim);
    };
    recognition.onerror=(e)=>{if(e.error==="not-allowed")setError("Microphone access denied.");else if(e.error!=="no-speech"&&e.error!=="aborted")setError(`Speech error: ${e.error}`);};
    recognition.onend=()=>{if(listeningRef.current){try{recognition.start();}catch(e){}}};
    recognitionRef.current=recognition; listeningRef.current=true;
    if(!sessionStart) startSession();
    setError(null);
    try{recognition.start();setIsListening(true);}catch(e){setError("Could not start speech recognition.");}
  }, [isListening, sessionStart, enqueueForAnalysis, startSession]);

  useEffect(()=>{return()=>{listeningRef.current=false;recognitionRef.current?.stop();};},[]);

  const handleManualSubmit = () => {
    if(!manualInput.trim()||processing)return;
    if(!sessionStart) startSession();
    setTranscriptLines(p=>[...p,{text:manualInput.trim(),time:new Date(),manual:true}]);
    enqueueForAnalysis(manualInput.trim());
    setManualInput("");
  };

  const removeComplaint = async (c) => {
    setComplaints(prev=>prev.filter(x=>x.id!==c.id));
    if(dbConnected && c.dbId){try{await supa.deleteComplaint(supaUrl,supaKey,c.dbId);}catch(e){}}
  };

  // ─── HISTORY ───
  const loadHistory = async () => {
    if (!dbConnected) return;
    setHistoryLoading(true);
    try {
      const sessions = await supa.getSessions(supaUrl, supaKey);
      setPastSessions(sessions || []);
    } catch(e) { setError(`Failed to load history: ${e.message}`); }
    setHistoryLoading(false);
  };

  const loadSessionDetail = async (session) => {
    setSelectedSession(session);
    setView("session-detail");
    try {
      const comps = await supa.getSessionComplaints(supaUrl, supaKey, session.id);
      setSelectedComplaints(comps || []);
    } catch(e) { setError(`Failed to load complaints: ${e.message}`); setSelectedComplaints([]); }
  };

  const deleteSession = async (id) => {
    try {
      await supa.deleteSession(supaUrl, supaKey, id);
      setPastSessions(p=>p.filter(s=>s.id!==id));
      if(selectedSession?.id===id){setSelectedSession(null);setView("history");}
    } catch(e) { setError(`Delete failed: ${e.message}`); }
  };

  // ─── COMPUTED ───
  const timelineData = useMemo(()=>{
    if(!sessionStart||complaints.length===0)return[];
    const now=new Date();const elM=Math.max(15,Math.ceil((now-sessionStart)/(15*60000))*15);
    const b={};for(let m=0;m<elM;m+=15)b[m]={interval:`${m}–${m+15}m`,count:0};
    complaints.forEach(c=>{const mins=Math.floor((c.timestamp-sessionStart)/60000);const bk=Math.floor(mins/15)*15;if(b[bk])b[bk].count++;});
    return Object.values(b);
  },[complaints,sessionStart]);

  const pieData = useMemo(()=>{
    if(complaints.length===0)return[];
    const counts={};complaints.forEach(c=>{const cats=c.categories.sort();const l=cats.length>1?cats.join(" + "):cats[0];counts[l]=(counts[l]||0)+1;});
    return Object.entries(counts).map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value);
  },[complaints]);
  const pieColors=useMemo(()=>pieData.map(d=>CAT_COLORS[d.name]||CAT_COLORS[d.name.split(" + ")[0]]||"#555"),[pieData]);

  // History chart: complaints per session over time
  const historyChartData = useMemo(()=>{
    return pastSessions.filter(s=>!s.is_active&&s.total_complaints>0).reverse().map((s,i)=>({
      label: new Date(s.created_at).toLocaleDateString([],{month:"short",day:"numeric"}),
      complaints: s.total_complaints||0,
      rate: s.complaints_per_hour||0,
    }));
  },[pastSessions]);

  // Detail session pie data
  const detailPieData = useMemo(()=>{
    if(selectedComplaints.length===0) return [];
    const counts={};
    selectedComplaints.forEach(c=>{
      const cats = (c.categories||[]).sort();
      const l = cats.length>1 ? cats.join(" + ") : (cats[0]||"Nitpick");
      counts[l]=(counts[l]||0)+1;
    });
    return Object.entries(counts).map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value);
  },[selectedComplaints]);
  const detailPieColors=useMemo(()=>detailPieData.map(d=>CAT_COLORS[d.name]||CAT_COLORS[d.name.split(" + ")[0]]||"#555"),[detailPieData]);

  // ─── STYLES ───
  const S=`@import url('https://fonts.googleapis.com/css2?family=Crimson+Text:ital,wght@0,400;0,600;0,700;1,400&family=JetBrains+Mono:wght@400;500&family=Cinzel:wght@400;600;700&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
.gb{border:1px solid rgba(196,151,59,0.3)}.gg{box-shadow:0 0 20px rgba(196,151,59,0.15),inset 0 1px 0 rgba(196,151,59,0.1)}
.pnl{background:rgba(26,26,46,0.8);backdrop-filter:blur(10px);border-radius:8px}
.df{animation:fg .6s ease-out}
@keyframes fg{0%{box-shadow:0 0 40px rgba(196,151,59,0.8)}100%{box-shadow:none}}
@keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.5;transform:scale(1.2)}}
@keyframes si{from{opacity:0;transform:translateX(-20px)}to{opacity:1;transform:translateX(0)}}
@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
.ci{animation:si .3s ease-out}
.ld{width:10px;height:10px;border-radius:50%;background:#e74c3c;display:inline-block;animation:pulse 1.5s infinite}
.sb{overflow-y:auto;scrollbar-width:thin;scrollbar-color:rgba(196,151,59,0.3) transparent}
.sb::-webkit-scrollbar{width:6px}.sb::-webkit-scrollbar-track{background:transparent}.sb::-webkit-scrollbar-thumb{background:rgba(196,151,59,0.3);border-radius:3px}
.btn{cursor:pointer;border:none;border-radius:6px;font-family:'Crimson Text',serif;font-size:15px;padding:10px 20px;transition:all .2s;display:inline-flex;align-items:center;gap:8px}
.btn:hover{transform:translateY(-1px)}.btn:disabled{opacity:.5;cursor:not-allowed;transform:none}
.bg{background:linear-gradient(135deg,#c4973b,#d4a94e);color:#1a1a2e;font-weight:700}
.bo{background:transparent;color:#c4973b;border:1px solid rgba(196,151,59,0.4)}.bo:hover{background:rgba(196,151,59,0.1)}
.bd{background:rgba(184,92,56,0.2);color:#e8a88a;border:1px solid rgba(184,92,56,0.3)}
.cb{display:inline-block;padding:2px 8px;border-radius:12px;font-size:12px;font-family:'JetBrains Mono',monospace;margin:2px;border:1px solid}
input,textarea{background:rgba(255,255,255,0.05);border:1px solid rgba(196,151,59,0.2);border-radius:6px;padding:10px 14px;color:#e8e0d4;font-family:'Crimson Text',serif;font-size:15px;outline:none;width:100%}
input:focus{border-color:rgba(196,151,59,0.5)}
.recharts-text{fill:#e8e0d4!important;font-size:11px!important}
.session-row{padding:14px 16px;border-bottom:1px solid rgba(196,151,59,0.08);cursor:pointer;transition:background .15s}
.session-row:hover{background:rgba(196,151,59,0.06)}`;

  const mono = {fontFamily:"'JetBrains Mono',monospace"};
  const cinzel = {fontFamily:"'Cinzel',serif"};
  const gold = "#c4973b";
  const dim = "rgba(232,224,212,0.4)";

  // ─── NAV ───
  const NavBar = () => (
    <div style={{display:"flex",gap:6,marginBottom:20,flexWrap:"wrap"}}>
      <button className={`btn ${view==="live"?"bg":"bo"}`} onClick={()=>setView("live")} style={{fontSize:13,padding:"8px 16px"}}>
        <Mic size={14}/> Live
      </button>
      <button className={`btn ${view==="history"?"bg":"bo"}`}
        onClick={()=>{setView("history");loadHistory();}}
        disabled={!dbConnected} style={{fontSize:13,padding:"8px 16px"}}>
        <History size={14}/> History
      </button>
      <button className={`btn ${view==="settings"?"bg":"bo"}`} onClick={()=>setView("settings")} style={{fontSize:13,padding:"8px 16px"}}>
        <Settings size={14}/> Database
      </button>
      {dbConnected && (
        <span style={{...mono,fontSize:11,color:"#5b8c6e",display:"flex",alignItems:"center",gap:4,marginLeft:"auto"}}>
          <span style={{width:7,height:7,borderRadius:"50%",background:"#5b8c6e",display:"inline-block"}}/>
          Supabase connected
        </span>
      )}
    </div>
  );

  // ─── SETTINGS VIEW ───
  const SettingsView = () => (
    <div>
      <div className="pnl gb" style={{padding:24,maxWidth:600,margin:"0 auto"}}>
        <h2 style={{...cinzel,color:gold,fontSize:20,marginBottom:6}}>Database Connection</h2>
        <p style={{fontSize:14,color:dim,marginBottom:20}}>
          Connect to Supabase to persist sessions and enable complaint history across visits.
        </p>
        {dbConnected ? (
          <div>
            <div style={{...mono,fontSize:13,color:"#5b8c6e",marginBottom:16,display:"flex",alignItems:"center",gap:8}}>
              <span style={{width:8,height:8,borderRadius:"50%",background:"#5b8c6e"}}/>
              Connected to {supaUrl.replace("https://","").split(".")[0]}
            </div>
            <button className="btn bd" onClick={disconnectSupabase}>Disconnect</button>
          </div>
        ) : (
          <div>
            <div style={{marginBottom:16}}>
              <label style={{...mono,fontSize:11,color:dim,display:"block",marginBottom:4,letterSpacing:1}}>SUPABASE URL</label>
              <input value={supaUrl} onChange={e=>setSupaUrl(e.target.value)} placeholder="https://xxxxx.supabase.co"/>
            </div>
            <div style={{marginBottom:16}}>
              <label style={{...mono,fontSize:11,color:dim,display:"block",marginBottom:4,letterSpacing:1}}>ANON KEY</label>
              <input value={supaKey} onChange={e=>setSupaKey(e.target.value)} placeholder="eyJhbGciOiJIUzI1NiIs..." type="password"/>
            </div>
            {dbError && <div style={{color:"#e8a88a",fontSize:13,...mono,marginBottom:12,padding:"8px 12px",background:"rgba(184,92,56,0.1)",borderRadius:6}}>{dbError}</div>}
            <button className="btn bg" onClick={connectSupabase} disabled={dbLoading}>
              {dbLoading ? <><Loader size={14} style={{animation:"spin 1.5s linear infinite"}}/> Connecting...</> : "Connect"}
            </button>
            <div style={{marginTop:20,padding:16,background:"rgba(196,151,59,0.05)",borderRadius:8,border:"1px solid rgba(196,151,59,0.1)"}}>
              <h4 style={{...cinzel,color:gold,fontSize:14,marginBottom:8}}>Setup Steps</h4>
              <ol style={{fontSize:13,lineHeight:1.8,paddingLeft:20,color:"rgba(232,224,212,0.7)"}}>
                <li>Create a free project at <span style={{color:gold}}>supabase.com</span></li>
                <li>Go to SQL Editor and run the schema SQL (download below)</li>
                <li>Copy your project URL from Settings → API</li>
                <li>Copy your anon/public key from Settings → API</li>
                <li>Paste both above and connect</li>
              </ol>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  // ─── HISTORY VIEW ───
  const HistoryView = () => (
    <div>
      <h2 style={{...cinzel,color:gold,fontSize:20,marginBottom:16}}>Session History</h2>
      {historyLoading ? (
        <div style={{textAlign:"center",padding:40,color:dim}}>
          <Loader size={24} style={{color:gold,animation:"spin 1.5s linear infinite",marginBottom:8}}/>
          <div style={mono}>Loading sessions...</div>
        </div>
      ) : pastSessions.length===0 ? (
        <div className="pnl gb" style={{padding:40,textAlign:"center",color:dim,fontStyle:"italic"}}>
          No sessions recorded yet. Start a live session to begin building history.
        </div>
      ) : (
        <div>
          {/* Trend chart */}
          {historyChartData.length > 1 && (
            <div className="pnl gb" style={{padding:16,marginBottom:20}}>
              <h3 style={{...cinzel,fontSize:14,color:gold,letterSpacing:2,marginBottom:16,textTransform:"uppercase"}}>
                <TrendingUp size={14} style={{marginRight:6,verticalAlign:"middle"}}/> Complaints Over Time
              </h3>
              <ResponsiveContainer width="100%" height={180}>
                <LineChart data={historyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(196,151,59,0.1)"/>
                  <XAxis dataKey="label" tick={{fill:"#e8e0d4",fontSize:10}} axisLine={{stroke:"rgba(196,151,59,0.2)"}}/>
                  <YAxis allowDecimals={false} tick={{fill:"#e8e0d4",fontSize:10}} axisLine={{stroke:"rgba(196,151,59,0.2)"}}/>
                  <Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/>
                  <Line type="monotone" dataKey="complaints" stroke={gold} strokeWidth={2} dot={{fill:gold,r:4}}/>
                  <Line type="monotone" dataKey="rate" stroke="#5b8c6e" strokeWidth={1.5} strokeDasharray="4 4" dot={{fill:"#5b8c6e",r:3}} name="per hour"/>
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Session list */}
          <div className="pnl gb" style={{overflow:"hidden"}}>
            {pastSessions.map(s => (
              <div key={s.id} className="session-row" onClick={()=>loadSessionDetail(s)}
                style={{display:"flex",alignItems:"center",gap:16}}>
                <div style={{flex:1}}>
                  <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
                    <Calendar size={13} style={{color:gold}}/>
                    <span style={{fontSize:15,fontWeight:600}}>
                      {new Date(s.created_at).toLocaleDateString([],{weekday:"short",month:"short",day:"numeric",year:"numeric"})}
                    </span>
                    <span style={{...mono,fontSize:11,color:dim}}>
                      {new Date(s.created_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}
                    </span>
                    {s.is_active && <span style={{...mono,fontSize:10,color:"#e74c3c",background:"rgba(231,76,60,0.1)",padding:"2px 6px",borderRadius:4}}>ACTIVE</span>}
                  </div>
                  <div style={{display:"flex",gap:16,...mono,fontSize:12,color:dim}}>
                    <span>{s.total_complaints||0} complaints</span>
                    <span>{s.duration_minutes||0} min</span>
                    {s.complaints_per_hour>0 && <span>{s.complaints_per_hour}/hr</span>}
                  </div>
                </div>
                <button className="btn" onClick={(e)=>{e.stopPropagation();deleteSession(s.id);}}
                  style={{background:"none",color:"rgba(232,224,212,0.2)",padding:6}} title="Delete session">
                  <Trash2 size={14}/>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  // ─── SESSION DETAIL VIEW ───
  const SessionDetailView = () => {
    if (!selectedSession) return null;
    const s = selectedSession;
    return (
      <div>
        <button className="btn bo" onClick={()=>{setView("history");setSelectedSession(null);}} style={{marginBottom:16,fontSize:13,padding:"8px 14px"}}>
          <ArrowLeft size={14}/> Back to History
        </button>

        <div className="pnl gb gg" style={{padding:20,marginBottom:20,textAlign:"center"}}>
          <div style={{...mono,fontSize:11,color:gold,letterSpacing:4,marginBottom:6}}>SESSION RECORD</div>
          <div style={{fontSize:16,marginBottom:4}}>
            {new Date(s.created_at).toLocaleDateString([],{weekday:"long",month:"long",day:"numeric",year:"numeric"})}
          </div>
          <div style={{...cinzel,fontSize:42,color:gold,fontWeight:700}}>{s.total_complaints||selectedComplaints.length}</div>
          <div style={{fontSize:15}}>complaints in {s.duration_minutes||"?"} minutes</div>
          {s.complaints_per_hour>0 && <div style={{...mono,fontSize:12,color:dim,marginTop:4}}>{s.complaints_per_hour} complaints/hour</div>}
        </div>

        {selectedComplaints.length > 0 && (
          <>
            <div className="pnl gb" style={{padding:20,marginBottom:20}}>
              <h3 style={{...cinzel,fontSize:14,color:gold,letterSpacing:2,marginBottom:12,textTransform:"uppercase"}}>Complaints</h3>
              {selectedComplaints.map((c,i) => (
                <div key={c.id} style={{display:"flex",gap:12,marginBottom:10,paddingBottom:10,borderBottom:"1px solid rgba(196,151,59,0.06)"}}>
                  <span style={{...cinzel,fontSize:16,color:gold,fontWeight:700,minWidth:32}}>#{i+1}</span>
                  <div style={{flex:1}}>
                    <div style={{fontSize:14,lineHeight:1.4,marginBottom:4}}>{c.complaint_text}</div>
                    <div>
                      {(c.categories||[]).map(cat=>(
                        <span key={cat} className="cb" style={{background:`${CAT_COLORS[cat]||"#555"}22`,color:CAT_COLORS[cat]||"#999",borderColor:`${CAT_COLORS[cat]||"#555"}66`}}>
                          {CAT_EMOJI[cat]||"📋"} {cat}
                        </span>
                      ))}
                    </div>
                    <div style={{...mono,fontSize:10,color:dim,marginTop:4}}>
                      {new Date(c.complained_at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:"2-digit"})}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {detailPieData.length > 0 && (
              <div className="pnl gb" style={{padding:20,marginBottom:20}}>
                <h3 style={{...cinzel,fontSize:14,color:gold,letterSpacing:2,marginBottom:16,textTransform:"uppercase"}}>Category Breakdown</h3>
                <ResponsiveContainer width="100%" height={220}>
                  <PieChart>
                    <Pie data={detailPieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={85} innerRadius={40} paddingAngle={2}
                      label={({name,percent})=>`${name.length>15?name.substring(0,15)+"…":name} ${(percent*100).toFixed(0)}%`}
                      labelLine={{stroke:"rgba(196,151,59,0.3)"}} style={{fontSize:11}}>
                      {detailPieData.map((_,i)=><Cell key={i} fill={detailPieColors[i]} stroke="rgba(26,26,46,0.8)" strokeWidth={2}/>)}
                    </Pie>
                    <Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/>
                    <Legend wrapperStyle={{fontSize:11,color:"#e8e0d4"}}/>
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  // ─── RENDER ───
  return (
    <div style={{minHeight:"100vh",background:"linear-gradient(170deg,#1a1a2e 0%,#16213e 40%,#1a1a2e 100%)",color:"#e8e0d4",fontFamily:"'Crimson Text','Georgia',serif",position:"relative",overflow:"hidden"}}>
      <style>{S}</style>
      <div style={{position:"fixed",top:20,left:20,width:60,height:60,borderTop:"2px solid rgba(196,151,59,0.3)",borderLeft:"2px solid rgba(196,151,59,0.3)",pointerEvents:"none"}}/>
      <div style={{position:"fixed",bottom:20,right:20,width:60,height:60,borderBottom:"2px solid rgba(196,151,59,0.3)",borderRight:"2px solid rgba(196,151,59,0.3)",pointerEvents:"none"}}/>

      <div style={{maxWidth:1000,margin:"0 auto",padding:"24px 16px"}}>
        {/* Header */}
        <header style={{textAlign:"center",marginBottom:24}}>
          <div style={{...mono,fontSize:11,color:gold,letterSpacing:6,marginBottom:8,textTransform:"uppercase"}}>Official Record</div>
          <h1 style={{...cinzel,fontSize:"clamp(28px,5vw,42px)",fontWeight:700,color:gold,letterSpacing:2,lineHeight:1.2}}>The Complaint Registry</h1>
          <p style={{fontStyle:"italic",color:"rgba(232,224,212,0.5)",marginTop:6,fontSize:15}}>A meticulous record of grievances, grumbles &amp; general dissatisfaction</p>
        </header>

        <NavBar/>

        {/* Error banner */}
        {error && (
          <div style={{background:"rgba(184,92,56,0.15)",border:"1px solid rgba(184,92,56,0.3)",borderRadius:8,padding:"12px 16px",marginBottom:16,fontSize:14,color:"#e8a88a"}}>
            <div style={{display:"flex",alignItems:"flex-start",gap:10}}>
              <AlertCircle size={18} style={{flexShrink:0,marginTop:1}}/>
              <div style={{flex:1}}><strong style={{display:"block",marginBottom:2}}>Error</strong><span style={{...mono,fontSize:12,wordBreak:"break-word"}}>{error}</span></div>
              <button onClick={()=>setError(null)} style={{background:"none",border:"none",color:"#e8a88a",cursor:"pointer"}}><X size={14}/></button>
            </div>
          </div>
        )}

        {/* SETTINGS */}
        {view==="settings" && <SettingsView/>}

        {/* HISTORY */}
        {view==="history" && <HistoryView/>}

        {/* SESSION DETAIL */}
        {view==="session-detail" && <SessionDetailView/>}

        {/* LIVE VIEW */}
        {view==="live" && !showSummary && (
          <>
            {/* Speaker note */}
            {speakerNote && (
              <div className="pnl gb" style={{padding:"14px 18px",marginBottom:16,display:"flex",alignItems:"flex-start",gap:12}}>
                <User size={18} style={{color:gold,marginTop:2,flexShrink:0}}/>
                <div style={{flex:1,fontSize:14}}><span style={{color:gold,fontWeight:600}}>Tip:</span> Position your device near the target speaker. Dismiss false entries with ✕.</div>
                <button onClick={()=>setSpeakerNote(false)} style={{background:"none",border:"none",color:dim,cursor:"pointer",padding:4,flexShrink:0}}><X size={16}/></button>
              </div>
            )}

            {/* Controls */}
            <div style={{display:"flex",flexWrap:"wrap",gap:10,marginBottom:20,alignItems:"center"}}>
              <button className={`btn ${isListening?"bd":"bg"}`} onClick={toggleListening} disabled={!speechSupported&&!showManual}>
                {isListening?<MicOff size={16}/>:<Mic size={16}/>}{isListening?"Stop":"Start Listening"}
              </button>
              <button className="btn bo" onClick={()=>setSoundEnabled(!soundEnabled)}>
                {soundEnabled?<Volume2 size={15}/>:<VolumeX size={15}/>} {soundEnabled?"On":"Off"}
              </button>
              <button className="btn bo" onClick={()=>setShowManual(!showManual)}><PlusCircle size={15}/> Manual</button>
              <button className="btn bo" onClick={()=>setShowStats(!showStats)} style={{marginLeft:"auto"}}>
                {showStats?<ChevronUp size={15}/>:<ChevronDown size={15}/>} Stats
              </button>
              {complaints.length>0 && <button className="btn bg" onClick={endSession}>End Session</button>}
            </div>

            {!speechSupported && (
              <div style={{background:"rgba(184,92,56,0.15)",border:"1px solid rgba(184,92,56,0.3)",borderRadius:8,padding:"14px 18px",marginBottom:16,fontSize:14,color:"#e8a88a"}}>
                <strong>Speech unavailable</strong> — Use Chrome/Edge for live transcription, or Manual Entry.
              </div>
            )}

            {showManual && (
              <div className="pnl gb" style={{padding:16,marginBottom:16}}>
                <div style={{display:"flex",gap:10}}>
                  <input value={manualInput} onChange={e=>setManualInput(e.target.value)} onKeyDown={e=>e.key==="Enter"&&handleManualSubmit()}
                    placeholder='Type overheard speech, e.g. "This soup is absolutely tasteless"' style={{flex:1}}/>
                  <button className="btn bg" onClick={handleManualSubmit} disabled={!manualInput.trim()||processing}>{processing?"…":"Analyse"}</button>
                </div>
              </div>
            )}

            {/* Status bar */}
            <div className={`pnl gb gg ${dingFlash?"df":""}`} style={{padding:"12px 20px",marginBottom:20,display:"flex",flexWrap:"wrap",gap:16,alignItems:"center",justifyContent:"space-between"}}>
              <div style={{display:"flex",alignItems:"center",gap:10}}>
                {isListening&&<span className="ld"/>}
                <span style={{...mono,fontSize:13,color:isListening?"#e74c3c":dim}}>{isListening?"RECORDING":"STANDBY"}</span>
              </div>
              <div style={{display:"flex",gap:20,flexWrap:"wrap"}}>
                <div style={{textAlign:"center"}}><div style={{...cinzel,fontSize:28,color:gold,fontWeight:700,lineHeight:1}}>{complaints.length}</div><div style={{...mono,fontSize:11,color:dim,letterSpacing:1}}>COMPLAINTS</div></div>
                {sessionStart&&<div style={{textAlign:"center"}}><div style={{...cinzel,fontSize:28,color:gold,fontWeight:700,lineHeight:1}}>{elapsed}</div><div style={{...mono,fontSize:11,color:dim,letterSpacing:1}}>MINUTES</div></div>}
                {elapsed>0&&<div style={{textAlign:"center"}}><div style={{...cinzel,fontSize:28,color:gold,fontWeight:700,lineHeight:1}}>{(complaints.length/Math.max(1,elapsed)*15).toFixed(1)}</div><div style={{...mono,fontSize:11,color:dim,letterSpacing:1}}>PER 15 MIN</div></div>}
              </div>
              {processing&&<div style={{width:"100%",marginTop:4,padding:"8px 12px",borderRadius:6,background:"rgba(196,151,59,0.08)",border:"1px solid rgba(196,151,59,0.15)",display:"flex",alignItems:"center",gap:10}}>
                <Loader size={14} style={{color:gold,animation:"spin 1.5s linear infinite"}}/><span style={{...mono,fontSize:13,color:gold}}>Analysing: "{processingText}"</span>
              </div>}
              {!processing&&statusMsg&&<div style={{width:"100%",marginTop:4,padding:"6px 12px",borderRadius:6,background:statusMsg.startsWith("🔔")?"rgba(196,151,59,0.1)":"rgba(91,140,110,0.08)",border:`1px solid ${statusMsg.startsWith("🔔")?"rgba(196,151,59,0.2)":"rgba(91,140,110,0.15)"}`,fontSize:12,color:statusMsg.startsWith("🔔")?gold:"#5b8c6e",...mono}}>{statusMsg}</div>}
            </div>

            {/* Main panels */}
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(300px,1fr))",gap:16,marginBottom:20}}>
              <div className="pnl gb" style={{padding:16}}>
                <h3 style={{...cinzel,fontSize:14,color:gold,letterSpacing:2,marginBottom:12,textTransform:"uppercase"}}>Live Transcript</h3>
                <div className="sb" style={{height:280,fontSize:14,lineHeight:1.6}}>
                  {transcriptLines.length===0&&!interimText&&<div style={{color:dim,fontStyle:"italic",padding:20,textAlign:"center"}}>{isListening?"Listening...":showManual?'Type above and press "Analyse"':"Press Start Listening or open Manual"}</div>}
                  {transcriptLines.map((l,i)=><p key={i} style={{marginBottom:8,paddingLeft:10,borderLeft:`2px solid ${l.manual?"rgba(196,151,59,0.3)":"rgba(232,224,212,0.1)"}`}}><span style={{...mono,fontSize:10,color:dim}}>{l.time.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}{l.manual&&" ✏️"}</span> {l.text}</p>)}
                  {interimText&&<p style={{marginBottom:8,paddingLeft:10,color:dim,borderLeft:"2px solid rgba(196,151,59,0.2)",fontStyle:"italic"}}>{interimText}</p>}
                  <div ref={transcriptEndRef}/>
                </div>
              </div>
              <div className="pnl gb" style={{padding:16}}>
                <h3 style={{...cinzel,fontSize:14,color:gold,letterSpacing:2,marginBottom:12,textTransform:"uppercase"}}>Registered Complaints</h3>
                <div className="sb" style={{height:280}}>
                  {complaints.length===0?<div style={{color:dim,fontStyle:"italic",padding:20,textAlign:"center"}}>No complaints yet. The calm before the storm.</div>
                  :complaints.map((c,i)=>(
                    <div key={c.id} className="ci" style={{marginBottom:10,padding:"10px 12px",borderRadius:6,background:"rgba(196,151,59,0.05)",border:"1px solid rgba(196,151,59,0.12)",display:"flex",alignItems:"flex-start",gap:8}}>
                      <span style={{...cinzel,fontSize:18,color:gold,fontWeight:700,lineHeight:1,minWidth:28}}>#{i+1}</span>
                      <div style={{flex:1}}>
                        <div style={{fontSize:14,lineHeight:1.4,marginBottom:4}}>{c.text}</div>
                        <div>{c.categories.map(cat=><span key={cat} className="cb" style={{background:`${CAT_COLORS[cat]||"#555"}22`,color:CAT_COLORS[cat]||"#999",borderColor:`${CAT_COLORS[cat]||"#555"}66`}}>{CAT_EMOJI[cat]||"📋"} {cat}</span>)}</div>
                        <div style={{...mono,fontSize:10,color:dim,marginTop:4}}>{c.timestamp.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:"2-digit"})}{c.dbId&&" · saved"}</div>
                      </div>
                      <button onClick={()=>removeComplaint(c)} style={{background:"none",border:"none",color:"rgba(232,224,212,0.2)",cursor:"pointer",padding:2,flexShrink:0}} title="Dismiss"><X size={14}/></button>
                    </div>
                  ))}
                  <div ref={complaintsEndRef}/>
                </div>
              </div>
            </div>

            {/* Stats */}
            {showStats&&complaints.length>0&&(
              <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(300px,1fr))",gap:16,marginBottom:20}}>
                <div className="pnl gb" style={{padding:16}}>
                  <h3 style={{...cinzel,fontSize:14,color:gold,letterSpacing:2,marginBottom:16,textTransform:"uppercase"}}>Complaints per 15 Minutes</h3>
                  <ResponsiveContainer width="100%" height={200}><BarChart data={timelineData}><CartesianGrid strokeDasharray="3 3" stroke="rgba(196,151,59,0.1)"/><XAxis dataKey="interval" tick={{fill:"#e8e0d4",fontSize:10}} axisLine={{stroke:"rgba(196,151,59,0.2)"}}/><YAxis allowDecimals={false} tick={{fill:"#e8e0d4",fontSize:10}} axisLine={{stroke:"rgba(196,151,59,0.2)"}}/><Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/><Bar dataKey="count" fill={gold} radius={[4,4,0,0]}/></BarChart></ResponsiveContainer>
                </div>
                <div className="pnl gb" style={{padding:16}}>
                  <h3 style={{...cinzel,fontSize:14,color:gold,letterSpacing:2,marginBottom:16,textTransform:"uppercase"}}>Category Breakdown</h3>
                  <ResponsiveContainer width="100%" height={200}><PieChart><Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={75} innerRadius={35} paddingAngle={2} label={({name,percent})=>`${name.length>12?name.substring(0,12)+"…":name} ${(percent*100).toFixed(0)}%`} labelLine={{stroke:"rgba(196,151,59,0.3)"}} style={{fontSize:10}}>{pieData.map((_,i)=><Cell key={i} fill={pieColors[i]} stroke="rgba(26,26,46,0.8)" strokeWidth={2}/>)}</Pie><Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/></PieChart></ResponsiveContainer>
                </div>
              </div>
            )}
          </>
        )}

        {/* SUMMARY */}
        {view==="live"&&showSummary&&(
          <div>
            <div className="pnl gb gg" style={{padding:24,marginBottom:20,textAlign:"center"}}>
              <div style={{...mono,fontSize:11,color:gold,letterSpacing:4,marginBottom:8}}>SESSION COMPLETE{dbConnected?" · SAVED":""}</div>
              <div style={{...cinzel,fontSize:48,color:gold,fontWeight:700}}>{complaints.length}</div>
              <div style={{fontSize:18}}>complaint{complaints.length!==1?"s":""}{sessionStart&&<span style={{color:dim}}> in {elapsed} min</span>}</div>
              {elapsed>0&&<div style={{...mono,fontSize:13,color:dim,marginTop:6}}>{(complaints.length/Math.max(1,elapsed)*60).toFixed(1)} complaints/hour</div>}
            </div>

            <div className="pnl gb" style={{padding:20,marginBottom:20}}>
              <h3 style={{...cinzel,fontSize:16,color:gold,letterSpacing:2,marginBottom:16,textTransform:"uppercase"}}>Complete Grievance Record</h3>
              {complaints.map((c,i)=>(
                <div key={c.id} style={{display:"flex",gap:12,marginBottom:12,paddingBottom:12,borderBottom:"1px solid rgba(196,151,59,0.08)"}}>
                  <span style={{...cinzel,fontSize:16,color:gold,fontWeight:700,minWidth:36}}>#{i+1}</span>
                  <div><div style={{fontSize:15,lineHeight:1.4}}>{c.text}</div><div style={{marginTop:4}}>{c.categories.map(cat=><span key={cat} className="cb" style={{background:`${CAT_COLORS[cat]||"#555"}22`,color:CAT_COLORS[cat]||"#999",borderColor:`${CAT_COLORS[cat]||"#555"}66`}}>{CAT_EMOJI[cat]} {cat}</span>)}</div></div>
                </div>
              ))}
            </div>

            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(300px,1fr))",gap:16,marginBottom:20}}>
              {timelineData.length>0&&<div className="pnl gb" style={{padding:20}}><h3 style={{...cinzel,fontSize:14,color:gold,letterSpacing:2,marginBottom:16,textTransform:"uppercase"}}>Rate Over Time</h3><ResponsiveContainer width="100%" height={220}><BarChart data={timelineData}><CartesianGrid strokeDasharray="3 3" stroke="rgba(196,151,59,0.1)"/><XAxis dataKey="interval" tick={{fill:"#e8e0d4",fontSize:11}} axisLine={{stroke:"rgba(196,151,59,0.2)"}}/><YAxis allowDecimals={false} tick={{fill:"#e8e0d4",fontSize:11}} axisLine={{stroke:"rgba(196,151,59,0.2)"}}/><Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/><Bar dataKey="count" fill={gold} radius={[4,4,0,0]}/></BarChart></ResponsiveContainer></div>}
              {pieData.length>0&&<div className="pnl gb" style={{padding:20}}><h3 style={{...cinzel,fontSize:14,color:gold,letterSpacing:2,marginBottom:16,textTransform:"uppercase"}}>Classification</h3><ResponsiveContainer width="100%" height={220}><PieChart><Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={85} innerRadius={40} paddingAngle={2} label={({name,percent})=>`${name.length>15?name.substring(0,15)+"…":name} ${(percent*100).toFixed(0)}%`} labelLine={{stroke:"rgba(196,151,59,0.3)"}} style={{fontSize:11}}>{pieData.map((_,i)=><Cell key={i} fill={pieColors[i]} stroke="rgba(26,26,46,0.8)" strokeWidth={2}/>)}</Pie><Tooltip contentStyle={{background:"#1a1a2e",border:"1px solid rgba(196,151,59,0.3)",borderRadius:6,color:"#e8e0d4"}}/><Legend wrapperStyle={{fontSize:11,color:"#e8e0d4"}}/></PieChart></ResponsiveContainer></div>}
            </div>

            <div style={{textAlign:"center"}}>
              <button className="btn bo" onClick={()=>setShowSummary(false)} style={{marginRight:10}}>← Back</button>
              <button className="btn bg" onClick={()=>{setComplaints([]);setTranscriptLines([]);setSessionStart(null);setSessionId(null);setShowSummary(false);setShowStats(false);setElapsed(0);setStatusMsg(null);}}>New Session</button>
            </div>
          </div>
        )}

        <footer style={{textAlign:"center",marginTop:40,paddingTop:20,borderTop:"1px solid rgba(196,151,59,0.1)",...mono,fontSize:12,color:"rgba(232,224,212,0.2)"}}>
          On-device transcription via Web Speech API · Complaints analysed by Claude AI · {dbConnected?"Persisted to Supabase":"Local session only"}
        </footer>
      </div>
    </div>
  );
}
