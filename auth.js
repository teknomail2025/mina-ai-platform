/* Mina AI single-admin authentication. Session storage is the default; persistent storage is opt-in and server-revocable. */
(() => {
  "use strict";
  const API_BASE=(window.MINA_API_BASE||"https://mina-ai-api.teknomail2025.workers.dev").replace(/\/$/,"");
  const TOKEN_KEY="mina-admin-session-v1";
  const nativeFetch=window.fetch.bind(window);
  const screen=document.getElementById("minaLogin");
  const form=document.getElementById("minaLoginForm");
  const username=document.getElementById("minaUsername");
  const password=document.getElementById("minaPassword");
  const errorBox=document.getElementById("minaLoginError");
  const submit=document.getElementById("minaLoginSubmit");
  const remember=document.getElementById("minaRememberMe");
  const profileName=document.getElementById("sidebarProfileName");
  const profileAvatar=document.getElementById("sidebarProfileAvatar");
  const setProfile=username=>{const name=String(username||"Argion").trim()||"Argion";if(profileName)profileName.textContent=name;if(profileAvatar)profileAvatar.textContent=Array.from(name)[0]?.toLocaleUpperCase("tr-TR")||"A";};
  const LEGACY_TOKEN_MIGRATION_KEY="mina-admin-session-migration-v1";
  const legacyPersistentToken=(()=>{
    try{
      if(localStorage.getItem(LEGACY_TOKEN_MIGRATION_KEY)==="done")return "";
      const value=localStorage.getItem(TOKEN_KEY)||"";
      if(value)localStorage.removeItem(TOKEN_KEY);
      localStorage.setItem(LEGACY_TOKEN_MIGRATION_KEY,"done");
      return value;
    }catch{return "";}
  })();
  if(legacyPersistentToken)nativeFetch(API_BASE+"/api/auth/logout",{method:"POST",headers:{Authorization:"Bearer "+legacyPersistentToken}}).catch(()=>{});
  const token=()=>{
    try{const sessionToken=sessionStorage.getItem(TOKEN_KEY)||"";if(sessionToken)return sessionToken;}catch{}
    try{return localStorage.getItem(TOKEN_KEY)||"";}catch{return "";}
  };
  const setToken=(value,rememberMe=false)=>{
    try{localStorage.removeItem(TOKEN_KEY);}catch{}
    try{sessionStorage.removeItem(TOKEN_KEY);}catch{}
    if(value){try{(rememberMe?localStorage:sessionStorage).setItem(TOKEN_KEY,value);}catch{}}
  };
  function showLogin(message=""){
    window.MINA_AUTHENTICATED=false;
    window.dispatchEvent(new CustomEvent("mina:unauthenticated"));
    document.body.classList.remove("mina-authenticated");
    screen.hidden=false;
    errorBox.textContent=message;
    password.value="";
    setTimeout(()=>username.focus(),0);
  }
  function enterApp(){
    window.MINA_AUTHENTICATED=true;
    screen.hidden=true;
    document.body.classList.add("mina-authenticated");
  }
  const isApiUrl=value=>{try{return new URL(value,location.href).origin===new URL(API_BASE).origin;}catch{return false;}};
  window.fetch=async(input,init={})=>{
    const rawUrl=typeof input==="string"?input:input.url;
    if(!isApiUrl(rawUrl)) return nativeFetch(input,init);
    const headers=new Headers(init.headers||(input instanceof Request?input.headers:undefined));
    if(token()&&!rawUrl.includes("/api/auth/login")&&!rawUrl.includes("/api/health")) headers.set("Authorization","Bearer "+token());
    const response=await nativeFetch(input,{...init,headers});
    if(response.status===401&&!rawUrl.includes("/api/auth/login")){
      setToken("");
      showLogin("Oturumun sona erdi. Yeniden giriş yap.");
    }
    return response;
  };
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    errorBox.textContent="";
    submit.disabled=true;submit.textContent="Kontrol ediliyor…";
    try{
      const response=await nativeFetch(API_BASE+"/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username:username.value.trim(),password:password.value,rememberMe:!!remember?.checked})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.token) throw new Error(data.error||"Giriş başarısız. Bilgilerini kontrol et.");
      setToken(data.token,data.remembered===true);setProfile(data.user?.username||username.value.trim());password.value="";enterApp();
      window.dispatchEvent(new CustomEvent("mina:authenticated"));
    }catch(error){errorBox.textContent=error.message||"Sunucuya bağlanılamadı.";}
    finally{submit.disabled=false;submit.textContent="Giriş yap";}
  });
  document.getElementById("minaLogoutBtn")?.addEventListener("click",async()=>{
    const current=token();
    let serverRevoked=!current;
    try{
      if(current){
        const response=await nativeFetch(API_BASE+"/api/auth/logout",{method:"POST",headers:{Authorization:"Bearer "+current}});
        serverRevoked=response.ok;
      }
    }catch{}
    // Always clear this device's credential, but only claim server revocation when confirmed.
    setToken("");
    showLogin(serverRevoked
      ? "Güvenli çıkış yapıldı."
      : "Bu cihazdaki oturum kapatıldı; sunucu oturumu iptal edilemedi. Güvenlik için yeniden giriş yapmadan önce bağlantıyı kontrol et.");
  });
  async function verifySession(){
    showLogin();
    const current=token();
    if(!current)return;
    try{
      const response=await nativeFetch(API_BASE+"/api/auth/me",{headers:{Authorization:"Bearer "+current}});
      if(token()!==current)return;
      if(response.ok){const data=await response.json().catch(()=>({}));setProfile(data.user?.username||"Argion");enterApp();window.dispatchEvent(new CustomEvent("mina:authenticated"));return;}
    }catch{}
    if(token()!==current)return;
    setToken("");
    showLogin("Oturum doğrulanamadı. Lütfen yeniden giriş yap.");
  }
  verifySession();
})();
