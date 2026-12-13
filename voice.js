/* Mina AI real-time voice chat using Gemini Live API. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const openBtn = $("voiceModeBtn"), panel = $("liveVoice");
  if (!openBtn || !panel) return;
  const status = $("liveVoiceStatus"), transcript = $("liveVoiceTranscript"), orb = $("liveVoiceOrb");
  const closeBtn = $("liveVoiceClose"), endBtn = $("liveVoiceEnd"), muteBtn = $("liveVoiceMute");
  const API_BASE = (window.MINA_API_BASE || "https://mina-ai-api.teknomail2025.workers.dev").replace(/\/$/, "");
  let socket=null, stream=null, audioContext=null, processor=null, source=null, silentGain=null, muted=false, active=false, nextPlayTime=0, playing=[], pendingInputText="", pendingOutputText="", pendingAudioChunks=[], pendingAudioBytes=0, userAudioSinceTurn=false, outputGeneration=0, moderationBusy=false, moderationSessionId=0, moderationQueue=[], setupTimer=null, liveQuotaTimer=null, intentionalClose=false, connecting=false, sessionId=0, lastUnexpectedCloseCode=0;
  const ui = value => window.MinaI18n?.t(value) || value;
  let lastVoiceIncidentAt = 0;
  function reportVoiceIncident(message, error) {
    if (window.MINA_AUTHENTICATED !== true) return;
    const now = Date.now();
    if (now - lastVoiceIncidentAt < 30000) return;
    lastVoiceIncidentAt = now;
    fetch(API_BASE + "/api/admin/self-healing/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "browser",
        route: "/voice",
        message: String(message || error?.message || "Voice connection error").slice(0, 1000),
        stack: String(error?.stack || "").slice(0, 2500)
      })
    }).catch(() => {});
  }
  const setStatus = (s, state="") => { status.textContent=ui(s); orb.dataset.state=state; };
  async function moderateVoiceText(text,currentSessionId) {
    if(!text||currentSessionId!==sessionId)return false;
    return new Promise(resolve=>{
      moderationQueue.push({text,sessionId:currentSessionId,resolve});
      if(moderationBusy&&moderationSessionId===currentSessionId)return;
      moderationBusy=true;moderationSessionId=currentSessionId;
      void (async()=>{
        try{
          while(moderationQueue.length&&active&&currentSessionId===sessionId){
            const item=moderationQueue.shift();
            if(item.sessionId!==currentSessionId){item.resolve(false);continue;}
            try{
              const response=await fetch(API_BASE+"/api/discipline/voice-check",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:item.text})});
              const data=await response.json().catch(()=>({}));
              if(currentSessionId!==sessionId){item.resolve(false);return;}
              if(!response.ok&&!(response.status===429&&data.restricted===true)){
                item.resolve(false);
                if(currentSessionId===sessionId)setStatus("Sesli sohbet güvenlik kontrolü yapılamadığı için kapatıldı.","error");
                await cleanup(false,currentSessionId);
                return;
              }
              if(data.warning){
                transcript.textContent=ui("Mina: ")+(data.message||"Baba, lütfen saygılı konuşalım.");
                setStatus("Mina sana bir uyarı verdi.","listening");
              }
              if(response.status===429||data.restricted){
                item.resolve(false);
                transcript.textContent=ui("Mina: ")+(data.error||"Sesli sohbet geçici olarak kısıtlandı.");
                if(currentSessionId===sessionId)setStatus(data.error||"Sesli sohbet geçici olarak kısıtlandı.","error");
                await cleanup(false,currentSessionId);
                return;
              }
              item.resolve(true);
            }catch(error){
              item.resolve(false);
              if(active&&currentSessionId===sessionId){
                if(currentSessionId===sessionId)setStatus("Sesli sohbet güvenlik kontrolü yapılamadığı için kapatıldı.","error");
                await cleanup(false,currentSessionId);
              }
              return;
            }
          }
        }finally{
          if(moderationSessionId===currentSessionId){moderationBusy=false;moderationSessionId=0;}
        }
      })();
    });
  }
  function friendlyVoiceError(error) {
    if(error?.name==="NotAllowedError"||error?.name==="SecurityError")return "Mikrofon izni verilmedi. Tarayıcı adres çubuğundaki mikrofon iznini açıp yeniden dene.";
    if(error?.name==="NotFoundError")return "Kullanılabilir mikrofon bulunamadı. Mikrofonun bağlı olduğundan emin ol.";
    if(error?.name==="NotReadableError")return "Mikrofon başka bir uygulama tarafından kullanılıyor veya açılamıyor.";
    return error?.message||"Sesli sohbet başlatılamadı.";
  }
  async function consumeLiveMinute(currentSessionId){
    if(!active||currentSessionId!==sessionId)return false;
    try{
      const response=await fetch(API_BASE+"/api/live-minute",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
      const data=await response.json().catch(()=>({}));
      if(currentSessionId!==sessionId)return false;
      if(!response.ok){
        transcript.textContent=ui("Mina: ")+(data.error||"Günlük canlı ses kotası doldu.");
        if(currentSessionId===sessionId)setStatus(data.error||"Günlük canlı ses kotası doldu.","error");
        await cleanup(false,currentSessionId);
        return false;
      }
      return true;
    }catch(error){
      if(currentSessionId===sessionId){setStatus("Canlı ses kullanım kotası doğrulanamadı. Güvenlik için oturum kapatıldı.","error");await cleanup(false,currentSessionId);}
      return false;
    }
  }
  function pcmToBase64(float32, inputRate) {
    const ratio=inputRate/16000, length=Math.floor(float32.length/ratio), pcm=new Int16Array(length);
    for(let i=0;i<length;i++){const sample=float32[Math.floor(i*ratio)]||0;pcm[i]=Math.max(-1,Math.min(1,sample))*32767;}
    const bytes=new Uint8Array(pcm.buffer); let binary="";
    for(let i=0;i<bytes.length;i+=0x8000) binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length)));
    return btoa(binary);
  }
  function stopPlayback(){ playing.forEach(p=>{try{p.stop();}catch{}});playing=[];nextPlayTime=0; }
  function playPcm(base64,currentSessionId) {
    if(currentSessionId!==sessionId||!audioContext)return;
    const playbackContext=audioContext;
    const binary=atob(base64), pcm=new Int16Array(binary.length/2);
    for(let i=0;i<pcm.length;i++) pcm[i]=(binary.charCodeAt(i*2)&255)|(binary.charCodeAt(i*2+1)<<8);
    const buffer=playbackContext.createBuffer(1,pcm.length,24000), channel=buffer.getChannelData(0);
    for(let i=0;i<pcm.length;i++) channel[i]=pcm[i]/32768;
    const node=playbackContext.createBufferSource();node.buffer=buffer;node.connect(playbackContext.destination);
    const start=Math.max(playbackContext.currentTime+0.03,nextPlayTime);node.start(start);nextPlayTime=start+buffer.duration;
    playing.push(node);node.onended=()=>{playing=playing.filter(x=>x!==node);if(currentSessionId===sessionId&&!playing.length&&active)setStatus("Seni dinliyorum…","listening");};
    setStatus("Mina konuşuyor…","speaking");
  }
  async function failVoice(message,currentSessionId) {
    if(currentSessionId!==sessionId)return;
    setStatus(message,"error");
    await cleanup(false,currentSessionId);
  }
  async function start() {
    if(active||connecting)return;
    lastUnexpectedCloseCode=0;
    const currentSessionId=++sessionId;
    connecting=true;moderationBusy=false;moderationSessionId=0;
    panel.hidden=false;openBtn.disabled=true;intentionalClose=false;pendingInputText="";pendingOutputText="";pendingAudioChunks=[];pendingAudioBytes=0;userAudioSinceTurn=false;outputGeneration++;moderationQueue.splice(0).forEach(item=>item.resolve?.(false));setStatus("Güvenli ses bağlantısı kuruluyor…");
    try{
      if(!navigator.mediaDevices?.getUserMedia||!(window.AudioContext||window.webkitAudioContext)||!window.WebSocket) throw new Error("Bu tarayıcı canlı ses veya mikrofon erişimini desteklemiyor. Güncel Chrome ya da Edge kullan.");
      const microphoneStream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      if(currentSessionId!==sessionId){microphoneStream.getTracks().forEach(track=>track.stop());return;}
      microphoneStream.getAudioTracks?.().forEach(track=>{track.enabled=!muted;});
      stream=microphoneStream;
      // Request the short-lived Live token only after microphone permission is granted.
      // This prevents a slow permission prompt from expiring the token's new-session window.
      const liveContext=typeof window.MINA_GET_LIVE_CONTEXT==="function"?window.MINA_GET_LIVE_CONTEXT():[];
      const tokenResponse=await fetch(API_BASE+"/api/live-token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages:liveContext})});
      if(currentSessionId!==sessionId)return;
      const tokenData=await tokenResponse.json().catch(()=>({}));
      if(currentSessionId!==sessionId)return;
      if(!tokenResponse.ok||!tokenData.token){
        const detail=tokenData.provider_detail?(" ("+(tokenData.provider_status||"Google")+": "+tokenData.provider_detail+")"):"";
        throw new Error((tokenData.error||"Canlı ses anahtarı alınamadı.")+detail);
      }
      audioContext=new (window.AudioContext||window.webkitAudioContext)();
      await audioContext.resume();
      if(currentSessionId!==sessionId)return;
      const liveSocket=new WebSocket("wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token="+encodeURIComponent(tokenData.token));
      socket=liveSocket;
      setupTimer=setTimeout(()=>{if(currentSessionId===sessionId&&!active)void failVoice("Google canlı ses oturumu zamanında hazır olmadı. Bir kez daha deneyebilirsin.",currentSessionId);},20000);
      liveSocket.onopen=()=>{
        if(currentSessionId!==sessionId||socket!==liveSocket)return;
        liveSocket.send(JSON.stringify({setup:{model:tokenData.model,generationConfig:{responseModalities:["AUDIO"],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:"Aoede"}}}},inputAudioTranscription:{},outputAudioTranscription:{},realtimeInputConfig:{automaticActivityDetection:{disabled:false}}}}));
      };
      liveSocket.onmessage=event=>{
        if(currentSessionId!==sessionId||socket!==liveSocket)return;
        let msg;try{msg=JSON.parse(event.data);}catch{return;}
        if(msg.setupComplete){
          if(active)return;
          connecting=false;openBtn.disabled=false;
          if(setupTimer)clearTimeout(setupTimer);setupTimer=null;active=true;muteBtn.disabled=false;
          setStatus("Günlük ses kotası kontrol ediliyor…");
          void consumeLiveMinute(currentSessionId).then(ok=>{
            if(!ok||!active)return;
            setStatus("Seni dinliyorum…","listening");startMicStream(currentSessionId);
            liveQuotaTimer=setInterval(()=>{if(currentSessionId===sessionId)void consumeLiveMinute(currentSessionId).then(allowed=>{if(allowed&&currentSessionId===sessionId&&active&&!muted)setStatus("Seni dinliyorum…","listening");});},60000);
          });
          return;
        }
        const interrupted=!!msg.serverContent?.interrupted;
        if(interrupted){outputGeneration++;stopPlayback();pendingOutputText="";pendingAudioChunks=[];pendingAudioBytes=0;setStatus("Seni dinliyorum…","listening");}
        const inputText=msg.serverContent?.inputTranscription?.text;
        const outputText=msg.serverContent?.outputTranscription?.text;
        if(inputText){pendingInputText+=inputText;transcript.textContent=ui("Sen: ")+pendingInputText;}
        if(outputText&&!interrupted)pendingOutputText+=outputText;
        const parts=msg.serverContent?.modelTurn?.parts||[];
        if(!interrupted){
          for(const part of parts){
            const data=part.inlineData?.data||part.inline_data?.data;
            if(!data)continue;
            pendingAudioBytes+=Math.floor(data.length*3/4);
            if(pendingAudioBytes>8*1024*1024){void failVoice("Mina ses yanıtı izin verilen boyutu aştı.",currentSessionId);return;}
            pendingAudioChunks.push(data);
          }
        }
        if(msg.serverContent?.turnComplete){
          const completedInput=pendingInputText.trim();
          const completedOutput=pendingOutputText.trim();
          const completedAudio=pendingAudioChunks;
          const completedOutputGeneration=outputGeneration;
          const userAudio=userAudioSinceTurn;
          pendingInputText="";pendingOutputText="";pendingAudioChunks=[];pendingAudioBytes=0;userAudioSinceTurn=false;
          if(userAudio&&!completedInput){void failVoice("Konuşma metni güvenlik kontrolü için alınamadı. Sesli oturum durduruldu.",currentSessionId);return;}
          void (async()=>{
            if(completedInput&&!await moderateVoiceText(completedInput,currentSessionId))return;
            if(currentSessionId!==sessionId||!active||completedOutputGeneration!==outputGeneration)return;
            if(completedInput||completedOutput)window.MINA_ADD_VOICE_TURN?.(completedInput,completedOutput);
            if(completedOutput)transcript.textContent=ui("Mina: ")+completedOutput;
            for(const chunk of completedAudio){
              if(currentSessionId!==sessionId||!active||completedOutputGeneration!==outputGeneration)return;
              playPcm(chunk,currentSessionId);
            }
            if(!completedAudio.length&&!playing.length)setStatus("Seni dinliyorum…","listening");
          })();
        }
        if(msg.error){reportVoiceIncident("Live voice provider error: "+(msg.error.message||"unknown error"));void failVoice(ui("Ses bağlantısı hatası: ")+(msg.error.message||ui("bilinmeyen hata")),currentSessionId);}
      };
      liveSocket.onerror=()=>{if(currentSessionId!==sessionId||socket!==liveSocket)return;reportVoiceIncident("Live voice WebSocket error");void failVoice("Canlı ses bağlantısında hata oluştu. Mikrofon kapatıldı; tekrar deneyebilirsin.",currentSessionId);};
      liveSocket.onclose=event=>{
        if(currentSessionId!==sessionId||socket!==liveSocket)return;
        const wasActive=active;active=false;
        const closeCode=Number(event?.code)||0;
        const closeReason=String(event?.reason||"").replace(/[\\r\\n]/g," ").slice(0,160);
        if(setupTimer)clearTimeout(setupTimer);setupTimer=null;
        if(!intentionalClose){
          lastUnexpectedCloseCode=wasActive?closeCode:0;
          reportVoiceIncident("Live voice WebSocket closed: code="+(closeCode||"unknown")+(closeReason?"; reason="+closeReason:""));
          setStatus(wasActive?ui("Ses bağlantısı kapandı")+(closeCode?" ("+closeCode+")":"")+ui(". Yeniden başlatabilirsin."):"Google canlı ses oturumu kurulamadı"+(closeCode?" ("+closeCode+")":"")+". API anahtarını ve model erişimini kontrol et.","error");
          void cleanup(false,currentSessionId);
        }
      };
    }catch(error){if(currentSessionId!==sessionId)return;reportVoiceIncident("Voice startup failed: "+(error?.name||"Error")+": "+(error?.message||"unknown error"),error);setStatus(friendlyVoiceError(error),"error");await cleanup(false,currentSessionId);}
    finally{if(currentSessionId===sessionId&&!connecting)openBtn.disabled=false;}
  }
  function startMicStream(currentSessionId){
    if(currentSessionId!==sessionId||!stream||!audioContext||!socket)return;
    const micStream=stream,micAudioContext=audioContext,micSocket=socket;
    const micSource=micAudioContext.createMediaStreamSource(micStream);
    const micProcessor=micAudioContext.createScriptProcessor(4096,1,1);
    const micSilentGain=micAudioContext.createGain();micSilentGain.gain.value=0;
    source=micSource;processor=micProcessor;silentGain=micSilentGain;
    micProcessor.onaudioprocess=e=>{
      if(currentSessionId!==sessionId||!active||muted||socket!==micSocket||micSocket.readyState!==WebSocket.OPEN)return;
      const data=pcmToBase64(e.inputBuffer.getChannelData(0),micAudioContext.sampleRate);
      userAudioSinceTurn=true;micSocket.send(JSON.stringify({realtimeInput:{audio:{data,mimeType:"audio/pcm;rate=16000"}}}));
    };
    micSource.connect(micProcessor);micProcessor.connect(micSilentGain);micSilentGain.connect(micAudioContext.destination);
  }
  async function cleanup(hide=true,expectedSessionId=null){
    if(expectedSessionId!==null&&expectedSessionId!==sessionId)return;
    sessionId++;connecting=false;
    intentionalClose=true;
    if(setupTimer)clearTimeout(setupTimer);setupTimer=null;
    if(liveQuotaTimer)clearInterval(liveQuotaTimer);liveQuotaTimer=null;
    active=false;muted=false;pendingInputText="";pendingOutputText="";pendingAudioChunks=[];pendingAudioBytes=0;userAudioSinceTurn=false;outputGeneration++;moderationQueue.splice(0).forEach(item=>item.resolve?.(false));moderationBusy=false;moderationSessionId=0;stopPlayback();
    try{processor?.disconnect();source?.disconnect();silentGain?.disconnect();}catch{}
    processor=null;source=null;silentGain=null;
    stream?.getTracks().forEach(t=>t.stop());stream=null;
    const closingSocket=socket;socket=null;
    if(closingSocket){try{closingSocket.close();}catch{}}
    const closingAudioContext=audioContext;audioContext=null;
    muteBtn.textContent=ui("Mikrofonu kapat");muteBtn.disabled=true;
    if(hide)panel.hidden=true;
    openBtn.disabled=false;
    if(closingAudioContext){try{await closingAudioContext.close();}catch{}}
  }
  window.addEventListener("mina:unauthenticated",()=>cleanup(true));
  openBtn.addEventListener("click",()=>{panel.hidden=false;start();});
  closeBtn.addEventListener("click",()=>cleanup(true));
  endBtn.addEventListener("click",()=>cleanup(true));
  muteBtn.addEventListener("click",()=>{
    muted=!muted;muteBtn.textContent=ui(muted?"Mikrofonu aç":"Mikrofonu kapat");
    stream?.getAudioTracks?.().forEach(track=>{track.enabled=!muted;});
    setStatus(muted?"Mikrofon kapalı":"Seni dinliyorum…",muted?"muted":"listening");
  });
  window.addEventListener("mina:ui-language-changed",()=>{
    muteBtn.textContent=ui(muted?"Mikrofonu aç":"Mikrofonu kapat");
    if(lastUnexpectedCloseCode){setStatus(ui("Ses bağlantısı kapandı")+(lastUnexpectedCloseCode?" ("+lastUnexpectedCloseCode+")":"")+ui(". Yeniden başlatabilirsin."),"error");}
    else if(active)setStatus(muted?"Mikrofon kapalı":playing.length?"Mina konuşuyor…":"Seni dinliyorum…",muted?"muted":playing.length?"speaking":"listening");
  });
  openBtn.addEventListener("click",()=>{muteBtn.disabled=false;});
  panel.addEventListener("keydown",e=>{if(e.key==="Escape")cleanup(true);});
  window.addEventListener("beforeunload",()=>{void cleanup(false);});
})();

