(() => {
  "use strict";
  const API_BASE=(window.MINA_API_BASE||"https://mina-ai-api.teknomail2025.workers.dev").replace(/\/$/,"");
  const TOKEN_KEY="mina-task-approver-session-v1";
  const $=id=>document.getElementById(id);
  const loginPanel=$("approverLogin"),dashboard=$("approverDashboard"),loginForm=$("approverLoginForm");
  const loginStatus=$("approverLoginStatus"),status=$("approverStatus"),taskList=$("approverTaskList"),detail=$("approverTaskDetail");
  let selectedTask=null,selectedTaskId=null,busy=false;
  const getToken=()=>{try{return sessionStorage.getItem(TOKEN_KEY)||"";}catch{return "";}};
  const setToken=value=>{try{if(value)sessionStorage.setItem(TOKEN_KEY,value);else sessionStorage.removeItem(TOKEN_KEY);}catch{}};
  function setStatus(message,type=""){status.textContent=message||"";status.className="status"+(type?" "+type:"");}
  function showLogin(message=""){dashboard.hidden=true;loginPanel.hidden=false;loginStatus.textContent=message;loginStatus.className="status error";selectedTask=null;selectedTaskId=null;}
  function showDashboard(){loginPanel.hidden=true;dashboard.hidden=false;loginStatus.textContent="";setStatus("Güvenli onaylayıcı oturumu açık.","success");}
  async function api(path,{method="GET",body,totp,auth=true}={}){
    const headers={Accept:"application/json"};
    if(body!==undefined)headers["Content-Type"]="application/json";
    if(auth&&getToken())headers.Authorization="Bearer "+getToken();
    if(totp)headers["X-Mina-TOTP"]=totp;
    const response=await fetch(API_BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:"no-store"});
    const data=await response.json().catch(()=>({}));
    if(response.status===401&&auth){setToken("");showLogin("Onaylayıcı oturumun sona erdi. Yeniden giriş yap.");}
    if(!response.ok)throw new Error(data.error||"İstek güvenli biçimde tamamlanamadı.");
    return data;
  }
  function make(tag,className,text){
    const node=document.createElement(tag);
    if(className)node.className=className;
    if(text!==undefined)node.textContent=String(text);
    return node;
  }
  function renderTasks(tasks){
    taskList.replaceChildren();
    if(!Array.isArray(tasks)||tasks.length===0){taskList.append(make("p","empty","Şu anda inceleme bekleyen görev yok."));return;}
    for(const task of tasks){
      const button=make("button","task-card");
      button.type="button";button.dataset.taskId=task.id;
      button.setAttribute("aria-current",task.id===selectedTaskId?"true":"false");
      button.append(make("strong","",task.title||"Başlıksız görev"));
      const summary=String(task.description||"").trim();
      button.append(make("p","",summary.length>150?summary.slice(0,147)+"…":summary||"Açıklama yok."));
      const meta=make("div","task-meta");
      meta.append(make("span","pill","Sürüm "+task.version));
      meta.append(make("span","pill",task.priority||"normal"));
      if(task.approvedAt)meta.append(make("span","pill","Daha önce onaylandı"));
      button.append(meta);taskList.append(button);
    }
  }
  function addField(grid,label,value){
    const field=make("div","detail-field");
    field.append(make("small","",label),make("strong","",value===null||value===undefined||value===""?"—":value));
    grid.append(field);
  }
  function renderDetail(task){
    detail.replaceChildren();
    const title=make("h2","detail-title",task.title||"Başlıksız görev");
    detail.append(title);
    detail.append(make("p","detail-description",task.description||"Açıklama girilmemiş."));
    const grid=make("div","detail-grid");
    addField(grid,"Durum",task.status);addField(grid,"Öncelik",task.priority);
    addField(grid,"Görev sürümü",task.version);addField(grid,"Onay gerekli",task.requiresApproval?"Evet":"Hayır");
    addField(grid,"Son gün",task.dueAt?new Date(task.dueAt).toLocaleString("tr-TR"):"Belirtilmemiş");
    addField(grid,"Oluşturulma",task.createdAt?new Date(task.createdAt).toLocaleString("tr-TR"):"—");
    detail.append(grid);
    if(Array.isArray(task.dependencies)&&task.dependencies.length){
      detail.append(make("h3","detail-subheading","Bağımlı olduğu görevler"));
      const values=make("div","detail-tags");for(const item of task.dependencies)values.append(make("span","pill",item));detail.append(values);
    }
    if(Array.isArray(task.tags)&&task.tags.length){
      detail.append(make("h3","detail-subheading","Etiketler"));
      const values=make("div","detail-tags");for(const item of task.tags)values.append(make("span","pill",item));detail.append(values);
    }
    const box=make("section","approval-box");
    box.append(make("h3","","Bağımsız onay"));
    box.append(make("p","","Onay verdiğinde bu görev, tam olarak bu sürüm ve istek içeriği için beş dakika geçerli bir yürütme onayı alır. Görev değişirse veya süre dolarsa yeniden onay gerekir."));
    if(task.approvedAt&&task.approvedBy){
      const expiry=Number(task.approvedAt)+5*60*1000;
      if(expiry>Date.now()){
        box.append(make("p","approval-note","Bu sürüm "+task.approvedBy+" tarafından onaylanmış. Onay süresi: "+new Date(expiry).toLocaleTimeString("tr-TR")+"."));
        detail.append(box);return;
      }
      box.append(make("p","approval-note","Önceki onayın süresi dolmuş. Güncel sürümü yeniden inceleyip yeni bir kodla onaylayabilirsin."));
    }
    const label=make("label","","Authenticator kodu (6 hane)");
    const code=document.createElement("input");code.type="text";code.inputMode="numeric";code.autocomplete="one-time-code";code.pattern="[0-9]{6}";code.maxLength=6;code.placeholder="123456";code.id="approverTotpCode";
    const actions=make("div","approval-actions");
    const approve=make("button","","Görevi onayla");approve.type="button";approve.id="approveTaskButton";
    actions.append(approve);
    box.append(label,code,actions,make("p","status",""));
    approve.addEventListener("click",()=>approveTask(task,code,approve,box.querySelector(".status")));
    detail.append(box);
  }
  async function loadTasks(){
    setStatus("Görev listesi yenileniyor…");
    const data=await api("/api/approver/tasks");
    renderTasks(data.tasks||[]);
    setStatus((data.tasks||[]).length+" görev incelemeye hazır.","success");
    if(selectedTaskId&&!data.tasks?.some(task=>task.id===selectedTaskId)){selectedTask=null;selectedTaskId=null;detail.replaceChildren(make("p","empty","Seçili görev artık inceleme listesinde değil."));}
  }
  async function openTask(id){
    selectedTaskId=id;
    for(const button of taskList.querySelectorAll("[data-task-id]"))button.setAttribute("aria-current",button.dataset.taskId===id?"true":"false");
    detail.replaceChildren(make("p","empty","Görev ayrıntıları alınıyor…"));
    const data=await api("/api/approver/tasks/"+encodeURIComponent(id));
    selectedTask=data.task;renderDetail(selectedTask);
  }
  async function approveTask(task,codeInput,button,note){
    const code=codeInput.value.trim();
    if(!/^[0-9]{6}$/.test(code)){note.textContent="Altı haneli geçerli bir authenticator kodu gir.";note.className="status error";return;}
    if(busy)return;
    busy=true;button.disabled=true;button.textContent="Onay kaydediliyor…";note.textContent="";
    try{
      const result=await api("/api/approver/tasks/"+encodeURIComponent(task.id)+"/approve",{method:"POST",body:{expectedVersion:task.version,actionScope:"execute"},totp:code});
      note.textContent="Onay kaydedildi. Geçerlilik sonu: "+new Date(result.expiresAt).toLocaleTimeString("tr-TR")+".";
      note.className="status success";
      await openTask(task.id);
      await loadTasks();
    }catch(error){note.textContent=error.message;note.className="status error";}
    finally{codeInput.value="";busy=false;button.disabled=false;button.textContent="Görevi onayla";}
  }
  loginForm.addEventListener("submit",async event=>{
    event.preventDefault();if(busy)return;
    const button=$("approverLoginButton");busy=true;button.disabled=true;button.textContent="Kontrol ediliyor…";loginStatus.textContent="";
    try{
      const data=await api("/api/approver/login",{method:"POST",auth:false,body:{username:$("approverUsername").value.trim(),password:$("approverPassword").value}});
      if(!data.token||data.user?.role!=="task_approver")throw new Error("Sunucu bağımsız onaylayıcı oturumu vermedi.");
      setToken(data.token);$("approverPassword").value="";
      await api("/api/approver/me");showDashboard();await loadTasks();
    }catch(error){setToken("");loginStatus.textContent=error.message;$("approverPassword").value="";}
    finally{busy=false;button.disabled=false;button.textContent="Giriş yap";}
  });
  taskList.addEventListener("click",async event=>{
    const button=event.target.closest("[data-task-id]");if(!button||busy)return;
    try{await openTask(button.dataset.taskId);}catch(error){setStatus(error.message,"error");}
  });
  $("refreshTasks").addEventListener("click",()=>loadTasks().catch(error=>setStatus(error.message,"error")));
  $("approverLogout").addEventListener("click",async()=>{
    const current=getToken();
    try{if(current)await api("/api/auth/logout",{method:"POST"});}catch{}
    setToken("");showLogin("Güvenli çıkış yapıldı.");
  });
  async function restoreSession(){
    if(!getToken()){showLogin();return;}
    try{await api("/api/approver/me");showDashboard();await loadTasks();}
    catch(error){setToken("");showLogin(error.message);}
  }
  restoreSession();
})();
