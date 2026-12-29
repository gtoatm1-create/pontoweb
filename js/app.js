/**
 * SistemaDePonto Web — espelha o desktop v1.0.23
 * Tema: preto / branco / vermelho (#E11D2E)
 */
(function () {
  "use strict";
  const CFG = window.PONTO_CONFIG;
  const SK = "ponto_sessao_v23";
  const DIAS = ["segunda","terca","quarta","quinta","sexta","sabado","domingo"];
  const DIAS_L = {segunda:"Segunda",terca:"Terça",quarta:"Quarta",quinta:"Quinta",sexta:"Sexta",sabado:"Sábado",domingo:"Domingo"};
  const TIPO_L = {
    entrada:"Entrada","almoço_inicio":"Saída almoço","almoço_fim":"Retorno almoço",
    saida:"Saída",retorno_extra:"Retorno extra",saida_extra:"Saída extra",
    intervalo2_inicio:"Saída 2º intervalo",intervalo2_fim:"Retorno 2º intervalo"
  };
  const TIPOS = Object.keys(TIPO_L);

  let session = null;
  let cacheFunc = [];
  let clockTimer = null;

  const $ = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s??"").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

  // ---- API ----
  async function sb(path, opt={}) {
    const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/${path}`, {
      ...opt,
      headers: {
        apikey: CFG.SUPABASE_KEY,
        Authorization: `Bearer ${CFG.SUPABASE_KEY}`,
        "Content-Type": "application/json",
        Prefer: opt.prefer || "return=representation",
        ...(opt.headers||{})
      }
    });
    const t = await res.text();
    let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
    if (!res.ok) throw new Error((d && (d.message||d.hint||d.details)) || `HTTP ${res.status}`);
    return d;
  }

  // ---- senha PBKDF2 (igual desktop) ----
  function hexToBytes(h){const a=new Uint8Array(h.length/2);for(let i=0;i<a.length;i++)a[i]=parseInt(h.substr(i*2,2),16);return a;}
  function bytesToHex(b){return Array.from(b).map(x=>x.toString(16).padStart(2,"0")).join("");}
  async function pbkdf2(pwd, salt){
    const km = await crypto.subtle.importKey("raw", new TextEncoder().encode(pwd), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:100000,hash:"SHA-256"}, km, 256);
    return bytesToHex(new Uint8Array(bits));
  }
  async function verifyPwd(plain, stored){
    if(!stored||!stored.includes(":")) return false;
    const [s,h]=stored.split(":");
    return (await pbkdf2(plain, hexToBytes(s))) === h.toLowerCase();
  }
  async function hashPwd(plain){
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return bytesToHex(salt)+":"+(await pbkdf2(plain, salt));
  }

  // ---- sessão ----
  function saveSess(u){
    session = {id:u.id,nome:u.nome,matricula:u.matricula,is_admin:!!u.is_admin||u.tipo_usuario==="administrador",tipo_usuario:u.tipo_usuario,ativo:u.ativo};
    localStorage.setItem(SK, JSON.stringify(session));
  }
  function loadSess(){ try{return JSON.parse(localStorage.getItem(SK)||"null");}catch{return null;} }
  function clearSess(){ localStorage.removeItem(SK); session=null; }

  // ---- tempo ----
  function fmtTime(iso){ return iso?new Date(iso).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit",timeZone:"America/Sao_Paulo"}):"—"; }
  function fmtDate(iso){ return iso?new Date(iso).toLocaleDateString("pt-BR",{weekday:"long",day:"2-digit",month:"2-digit",year:"numeric",timeZone:"America/Sao_Paulo"}):"—"; }
  function fmtDT(iso){ return iso?new Date(iso).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):"—"; }
  function localYMD(d=new Date()){ return d.toLocaleDateString("en-CA",{timeZone:"America/Sao_Paulo"}); }
  function rangeDay(ymd){
    const [y,m,d]=ymd.split("-").map(Number);
    const off=CFG.TZ_OFFSET_HOURS*3600000;
    return {
      start: new Date(Date.UTC(y,m-1,d,0,0,0)-off).toISOString(),
      end: new Date(Date.UTC(y,m-1,d,23,59,59,999)-off).toISOString()
    };
  }
  function labelTipo(t){ return TIPO_L[t]||t; }
  function minsBetween(a,b){ if(!a||!b) return 0; return Math.max(0,(new Date(b)-new Date(a))/60000); }
  function fmtH(m){ return `${Math.floor(m/60)}h ${String(Math.round(m%60)).padStart(2,"0")}m`; }

  // ---- horários ----
  function diaDef(trab){
    return {trabalha:!!trab,tem_almoco:!!trab,entrada:trab?"08:00":null,almoco_saida:trab?"12:00":null,almoco_retorno:trab?"13:00":null,almoco_inicio:trab?"12:00":null,almoco_fim:trab?"13:00":null,saida:trab?"18:00":null,intervalo2_inicio:null,intervalo2_fim:null};
  }
  function escala5x2(){
    const h={}; DIAS.forEach(d=>{
      if(d==="domingo") h[d]=diaDef(false);
      else if(d==="sabado") h[d]={trabalha:true,tem_almoco:false,entrada:"08:00",almoco_saida:null,almoco_retorno:null,almoco_inicio:null,almoco_fim:null,saida:"13:00",intervalo2_inicio:null,intervalo2_fim:null};
      else h[d]=diaDef(true);
    }); return h;
  }
  function escala6x1(){ const h={}; DIAS.forEach(d=>h[d]=d==="domingo"?diaDef(false):diaDef(true)); return h; }
  function parseHor(raw){
    try{ const o=typeof raw==="string"?JSON.parse(raw):raw||{}; DIAS.forEach(d=>{if(!o[d])o[d]=diaDef(d!=="domingo");}); return o; }
    catch{ return escala5x2(); }
  }

  // ---- UI shell ----
  function showLogin(){
    $("#screen-login").classList.remove("hidden");
    $("#screen-app").classList.add("hidden");
    if(clockTimer){clearInterval(clockTimer);clockTimer=null;}
  }
  function showApp(){
    $("#screen-login").classList.add("hidden");
    $("#screen-app").classList.remove("hidden");
    $("#app-ver").textContent = `v${CFG.VERSAO}`;
    $("#app-title").textContent = `SistemaDePonto v${CFG.VERSAO}`;
  }
  function setView(html){
    const v=$("#view"); v.innerHTML=html;
    // bind data-nav
    $$("[data-nav]", v).forEach(b=>b.addEventListener("click",()=>nav(b.dataset.nav, b.dataset.id)));
  }

  // ---- login ----
  async function doLogin(mat, senha){
    const rows = await sb(`funcionarios?matricula=eq.${encodeURIComponent(mat)}&select=id,nome,matricula,senha,ativo,is_admin,tipo_usuario&limit=1`);
    if(!rows?.length) throw new Error("Matrícula não encontrada.");
    const u=rows[0];
    if(!u.ativo) throw new Error("Funcionário bloqueado / desligado.");
    if(!(await verifyPwd(senha, u.senha))) throw new Error("Senha incorreta.");
    delete u.senha; saveSess(u);
    try{
      await sb("logs_admin",{method:"POST",body:JSON.stringify({
        admin_id:u.id,admin_nome:u.nome,admin_matricula:u.matricula,admin_tipo_usuario:u.tipo_usuario,
        acao: session.is_admin?"Login administrativo (web)":"Login (web)",
        detalhes:"Sessão iniciada na versão web.",computador:"WEB"
      })});
    }catch(_){}
  }

  // ---- log admin ----
  async function logAdmin(acao, detalhes, func){
    if(!session) return;
    try{
      await sb("logs_admin",{method:"POST",body:JSON.stringify({
        admin_id:session.id,admin_nome:session.nome,admin_matricula:session.matricula,
        admin_tipo_usuario:session.tipo_usuario,acao,detalhes,
        funcionario_id:func?.id||null,funcionario_nome:func?.nome||null,
        funcionario_matricula:func?.matricula||null,computador:"WEB"
      })});
    }catch(_){}
  }

  async function loadFuncs(){
    cacheFunc = await sb("funcionarios?select=id,nome,matricula,ativo,is_admin,tipo_usuario,email,horarios_semana&order=nome.asc")||[];
    return cacheFunc;
  }

  // ===================== VIEWS =====================

  function viewAdminMenu(){
    setView(`
      <div class="card">
        <div class="user-line">
          <div><div class="nm">${esc(session.nome)}</div><div class="mt">Administrador · mat. ${esc(session.matricula)}</div></div>
        </div>
        <p class="note">Painel do Administrador · ${CFG.DATA_VERSAO}</p>
      </div>
      <div class="card menu-admin">
        <h2>Painel do Administrador</h2>
        <button class="btn btn-card" data-nav="registros">📋  Visualizar / Editar Registros</button>
        <button class="btn btn-card" data-nav="painel-dia">📅  Painel do Dia — Monitorar Funcionários</button>
        <button class="btn btn-card" data-nav="folha">🧾  Folha de Ponto Individual</button>
        <button class="btn btn-card" data-nav="ranking">🏆  Ranking de Funcionários</button>
        <button class="btn btn-card" data-nav="auditoria">📜  Log de Auditoria (quem mudou, o quê e quando)</button>
        <button class="btn btn-card" data-nav="funcionarios">👤  Gerenciar / Editar Funcionários</button>
        <button class="btn btn-card" data-nav="ponto">⏱  Registrar meu ponto</button>
        <button class="btn btn-card" data-nav="sair-admin" style="border-color:rgba(240,68,82,.35)">🚪  Sair da Área Admin</button>
      </div>
    `);
  }

  async function viewPonto(){
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    const ymd=localYMD();
    const {start,end}=rangeDay(ymd);
    const bats = await sb(`registros_ponto?funcionario_id=eq.${session.id}&data_hora=gte.${start}&data_hora=lte.${end}&order=data_hora.asc&select=id,tipo,data_hora`)||[];
    const tipos = bats.map(b=>b.tipo);
    const set=new Set(tipos);
    let prox=null;
    for(const t of ["entrada","almoço_inicio","almoço_fim","saida","retorno_extra","saida_extra"]){
      if(!set.has(t)){ prox=t; break; }
    }
    setView(`
      <div class="card">
        <div class="user-line">
          <div><div class="nm">${esc(session.nome)}</div><div class="mt">Matrícula ${esc(session.matricula)}</div></div>
          ${session.is_admin?`<button class="btn btn-sec btn-sm" data-nav="admin">Painel</button>`:""}
        </div>
        <div class="clock" id="relogio">--:--:--</div>
        <div class="date-line">${fmtDate(new Date().toISOString())}</div>
        <div class="hint">${prox?`Próxima batida: <strong>${labelTipo(prox)}</strong>`:"Jornada completa"}</div>
        <button class="btn btn-acento" id="btn-bater" ${prox?"":"disabled"} data-tipo="${prox||""}">
          ${prox?`Registrar: ${labelTipo(prox)}`:"Jornada completa"}
        </button>
        <p class="status" id="ponto-status"></p>
      </div>
      <div class="card">
        <h2>Batidas de hoje</h2>
        <ul class="lista" id="lista-bats">
          ${bats.length?bats.map(b=>`<li><span>${labelTipo(b.tipo)}</span><span class="hora">${fmtTime(b.data_hora)}</span></li>`).join(""):`<li class="empty">Nenhuma batida hoje.</li>`}
        </ul>
        <div class="mlabel">Ou escolha o tipo:</div>
        <div class="grid-btns" id="manuais"></div>
        <div class="toolbar" style="margin-top:12px">
          <button class="btn btn-sec btn-sm" data-nav="ponto">🔄 Atualizar</button>
        </div>
      </div>
    `);
    const man=$("#manuais");
    TIPOS.forEach(t=>{
      const b=document.createElement("button");
      b.className="btn btn-sec btn-sm"; b.textContent=labelTipo(t);
      b.onclick=()=>registrar(t);
      man.appendChild(b);
    });
    $("#btn-bater")?.addEventListener("click",()=>{ const t=$("#btn-bater").dataset.tipo; if(t) registrar(t); });
    tickClock();
  }

  async function registrar(tipo){
    const st=$("#ponto-status");
    try{
      const check=await sb(`funcionarios?id=eq.${session.id}&select=ativo&limit=1`);
      if(!check?.[0]?.ativo){ clearSess(); showLogin(); return; }
      await sb("registros_ponto",{method:"POST",body:JSON.stringify({
        funcionario_id:session.id, tipo, data_hora:new Date().toISOString()
      })});
      if(st){ st.textContent=`✓ ${labelTipo(tipo)} registrada`; st.className="status ok"; }
      setTimeout(()=>viewPonto(), 400);
    }catch(e){ if(st){ st.textContent=e.message; st.className="status err"; } }
  }

  function tickClock(){
    if(clockTimer) clearInterval(clockTimer);
    const tick=()=>{
      const el=$("#relogio");
      if(el) el.textContent=new Date().toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit",timeZone:"America/Sao_Paulo"});
    };
    tick();
    clockTimer=setInterval(tick,1000);
  }

  // ---- Funcionários ----
  async function viewFuncs(){
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    await loadFuncs();
    setView(`
      <div class="card">
        <div class="toolbar">
          <button class="btn btn-acento" style="width:auto;margin:0" data-nav="func-novo">➕ Novo Funcionário</button>
          <button class="btn btn-sec btn-sm" data-nav="funcionarios">🔄</button>
          <button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button>
        </div>
        <h2>👤 Gestão de Funcionários</h2>
        <div class="table-wrap">
          <table class="data"><thead><tr><th>Nome</th><th>Mat.</th><th>Status</th><th></th></tr></thead>
          <tbody>
          ${cacheFunc.map(f=>`
            <tr>
              <td>${esc(f.nome)}${(f.is_admin||f.tipo_usuario==="administrador")?' <span class="badge badge-admin">Admin</span>':""}</td>
              <td>${esc(f.matricula)}</td>
              <td>${f.ativo?'<span class="badge badge-ok">Ativo</span>':'<span class="badge badge-off">Bloqueado</span>'}</td>
              <td class="actions">
                <button class="btn btn-sec btn-sm" data-nav="func-edit" data-id="${f.id}">✏️ Editar</button>
                <button class="btn btn-sm ${f.ativo?"btn-danger":"btn-ok"}" data-nav="func-toggle" data-id="${f.id}">${f.ativo?"🚫 Bloquear":"✅ Reativar"}</button>
              </td>
            </tr>`).join("")}
          </tbody></table>
        </div>
        <p class="note">${cacheFunc.length} funcionário(s) · Facial: use o app desktop</p>
      </div>
    `);
  }

  async function toggleFunc(id){
    const f=cacheFunc.find(x=>x.id===id); if(!f) return;
    if(!confirm(`${f.ativo?"Bloquear":"Reativar"} ${f.nome}?`)) return;
    await sb(`funcionarios?id=eq.${id}`,{method:"PATCH",body:JSON.stringify({ativo:!f.ativo})});
    await logAdmin(f.ativo?"Bloqueou funcionário":"Reativou funcionário", `${f.nome} (mat. ${f.matricula})`, f);
    viewFuncs();
  }

  async function viewFuncForm(id){
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    let f=null, hor=escala5x2();
    if(id){
      const rows=await sb(`funcionarios?id=eq.${id}&select=*&limit=1`);
      f=rows?.[0]; if(!f){ alert("Não encontrado"); return viewFuncs(); }
      hor=parseHor(f.horarios_semana);
    }
    if(!cacheFunc.length) await loadFuncs();
    setView(`
      <div class="card">
        <h2>${id?"✏️ Editar":"➕ Novo"} Funcionário</h2>
        <form id="form-func">
          <input type="hidden" id="f-id" value="${id||""}" />
          <h3>Informações Gerais</h3>
          <label>Nome Completo</label>
          <input id="f-nome" required value="${esc(f?.nome||"")}" />
          <div class="row">
            <div><label>Matrícula</label><input id="f-mat" required value="${esc(f?.matricula||"")}" /></div>
            <div><label>Senha ${id?"(deixe em branco para manter)":""}</label><input id="f-senha" type="password" ${id?"":"required"} /></div>
          </div>
          <label>E-mail (comprovantes de batida)</label>
          <input id="f-email" value="${esc(f?.email||"")}" />
          <label class="chk" style="margin-top:12px"><input type="checkbox" id="f-admin" ${f&&(f.is_admin||f.tipo_usuario==="administrador")?"checked":""}/> Este usuário é Administrador?</label>
          <label class="chk"><input type="checkbox" id="f-ativo" ${!f||f.ativo?"checked":""}/> Funcionário ativo (desmarque para bloquear)</label>

          <h3>PREENCHIMENTO RÁPIDO</h3>
          <div class="quick">
            <button type="button" class="btn btn-sec btn-sm" id="qf-5x2">Escala 5x2</button>
            <button type="button" class="btn btn-sec btn-sm" id="qf-6x1">Escala 6x1</button>
            <button type="button" class="btn btn-sec btn-sm" id="qf-copy-day">Copiar dia → outros</button>
            <button type="button" class="btn btn-sec btn-sm" id="qf-copy-func">Copiar de funcionário</button>
          </div>
          <div id="copy-func-box" class="hidden" style="margin-bottom:12px">
            <label>Copiar jornada de</label>
            <select id="copy-func-sel">
              <option value="">Selecione…</option>
              ${cacheFunc.filter(x=>x.id!==id).map(x=>`<option value="${x.id}">${esc(x.nome)} (${esc(x.matricula)})</option>`).join("")}
            </select>
            <button type="button" class="btn btn-sec btn-sm" id="qf-copy-func-ok" style="margin-top:8px">Aplicar</button>
          </div>

          <h3>Horários por Dia da Semana</h3>
          <div id="hor-box"></div>

          <button type="submit" class="btn btn-acento">Salvar</button>
          <button type="button" class="btn btn-sec" style="width:100%;margin-top:8px" data-nav="funcionarios">Cancelar</button>
          <p class="status" id="f-status"></p>
        </form>
      </div>
    `);
    renderHorEditor(hor);
    $("#qf-5x2").onclick=()=>{ if(confirm("Aplicar 5x2 (substitui horários)?")) renderHorEditor(escala5x2()); };
    $("#qf-6x1").onclick=()=>{ if(confirm("Aplicar 6x1?")) renderHorEditor(escala6x1()); };
    $("#qf-copy-day").onclick=()=>{
      const h=collectHor(); const src=h.segunda;
      if(!src?.trabalha){ alert("Preencha a segunda primeiro."); return; }
      if(!confirm("Copiar segunda para terça–sexta?")) return;
      ["terca","quarta","quinta","sexta"].forEach(d=>h[d]={...src});
      renderHorEditor(h);
    };
    $("#qf-copy-func").onclick=()=>$("#copy-func-box").classList.toggle("hidden");
    $("#qf-copy-func-ok").onclick=async()=>{
      const sid=$("#copy-func-sel").value; if(!sid) return;
      if(!confirm("Substituir horários pelos do funcionário selecionado?")) return;
      const rows=await sb(`funcionarios?id=eq.${sid}&select=horarios_semana&limit=1`);
      renderHorEditor(parseHor(rows?.[0]?.horarios_semana));
      $("#copy-func-box").classList.add("hidden");
    };
    $("#form-func").onsubmit=saveFunc;
  }

  function renderHorEditor(hor){
    const box=$("#hor-box"); if(!box) return;
    box.innerHTML="";
    DIAS.forEach(d=>{
      const dia=hor[d]||diaDef(false);
      const div=document.createElement("div");
      div.className="dia-card"; div.dataset.dia=d;
      div.innerHTML=`
        <div class="head">
          <span class="name">${DIAS_L[d]}</span>
          <label class="chk"><input type="checkbox" class="c-trab" ${dia.trabalha?"checked":""}/> Trabalha</label>
        </div>
        <div class="times">
          <div><label>Entrada</label><input type="time" class="h-ent" value="${dia.entrada||""}"/></div>
          <div><label>Saída Alm.</label><input type="time" class="h-as" value="${dia.almoco_saida||dia.almoco_inicio||""}"/></div>
          <div><label>Volta Alm.</label><input type="time" class="h-ar" value="${dia.almoco_retorno||dia.almoco_fim||""}"/></div>
          <div><label>Saída</label><input type="time" class="h-sai" value="${dia.saida||""}"/></div>
          <div><label>Saída 2º</label><input type="time" class="h-i2s" value="${dia.intervalo2_inicio||""}"/></div>
          <div><label>Volta 2º</label><input type="time" class="h-i2r" value="${dia.intervalo2_fim||""}"/></div>
        </div>`;
      box.appendChild(div);
    });
  }
  function collectHor(){
    const h={};
    $$("#hor-box .dia-card").forEach(c=>{
      const d=c.dataset.dia;
      const as=c.querySelector(".h-as").value||null;
      const ar=c.querySelector(".h-ar").value||null;
      h[d]={
        trabalha:c.querySelector(".c-trab").checked,
        tem_almoco:!!(as&&ar),
        entrada:c.querySelector(".h-ent").value||null,
        saida:c.querySelector(".h-sai").value||null,
        almoco_saida:as, almoco_retorno:ar, almoco_inicio:as, almoco_fim:ar,
        intervalo2_inicio:c.querySelector(".h-i2s").value||null,
        intervalo2_fim:c.querySelector(".h-i2r").value||null
      };
    });
    return h;
  }
  async function saveFunc(ev){
    ev.preventDefault();
    const st=$("#f-status");
    const id=$("#f-id").value;
    const nome=$("#f-nome").value.trim();
    const matricula=$("#f-mat").value.trim();
    const senha=$("#f-senha").value;
    const email=$("#f-email").value.trim()||null;
    const isAdmin=$("#f-admin").checked;
    const ativo=$("#f-ativo").checked;
    const horarios=collectHor();
    if(!nome||!matricula){ st.textContent="Nome e matrícula obrigatórios."; st.className="status err"; return; }
    if(!id&&!senha){ st.textContent="Senha obrigatória no cadastro."; st.className="status err"; return; }
    st.textContent="Salvando…"; st.className="status";
    try{
      const payload={
        nome,matricula,email,ativo,
        is_admin:isAdmin, tipo_usuario:isAdmin?"administrador":"funcionario",
        horarios_semana:JSON.stringify(horarios)
      };
      const ref=horarios.segunda||{};
      if(ref.entrada) payload.horario_entrada=ref.entrada.length===5?ref.entrada+":00":ref.entrada;
      if(ref.saida) payload.horario_saida=ref.saida.length===5?ref.saida+":00":ref.saida;
      if(senha) payload.senha=await hashPwd(senha);
      if(id){
        await sb(`funcionarios?id=eq.${id}`,{method:"PATCH",body:JSON.stringify(payload)});
        await logAdmin("Editou funcionário (web)", `${nome} (mat. ${matricula})`, {id,nome,matricula});
      } else {
        const ins=await sb("funcionarios",{method:"POST",body:JSON.stringify(payload)});
        const novo=Array.isArray(ins)?ins[0]:ins;
        await logAdmin("Cadastrou funcionário (web)", `${nome} (mat. ${matricula})`, novo);
      }
      st.textContent="Salvo com sucesso."; st.className="status ok";
      setTimeout(()=>viewFuncs(), 500);
    }catch(e){ st.textContent=e.message; st.className="status err"; }
  }


  // ---- Registros (layout igual desktop) ----
  async function viewRegistros() {
    if (!cacheFunc.length) await loadFuncs();
    const ymd = localYMD();
    setView(`
      <div class="card">
        <div class="toolbar">
          <button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button>
        </div>
        <h2>Registros de ponto</h2>
        <p class="note" style="margin-top:0">Por padrão mostra só o dia de hoje. Use o calendário para outro dia ou limpe a data para ver todos.</p>

        <div class="filtros-reg">
          <div class="field">
            <label>Funcionário</label>
            <select id="r-func">
              <option value="">Todos os funcionários</option>
              ${cacheFunc.map(f => `<option value="${f.id}">${esc(f.nome)} (Matr. ${esc(f.matricula)})</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>Data (AAAA-MM-DD)</label>
            <div class="data-row">
              <input type="date" id="r-data" value="${ymd}" />
              <button type="button" class="btn btn-sec btn-sm" id="r-cal" title="Hoje">Cal</button>
              <button type="button" class="btn btn-danger btn-sm" id="r-limpar">Limpar</button>
            </div>
          </div>
          <div class="field">
            <label>Tipo</label>
            <select id="r-tipo">
              <option value="">Todos</option>
              ${TIPOS.map(t => `<option value="${t}">${labelTipo(t)}</option>`).join("")}
            </select>
          </div>
          <div class="field field-btn">
            <label>&nbsp;</label>
            <button type="button" class="btn btn-acento" id="r-filtrar" style="margin-top:0;width:auto;min-width:100px">Filtrar</button>
          </div>
        </div>

        <div class="resumo-reg" id="r-resumo">Carregando…</div>
        <div id="r-lista" class="lista-reg"></div>
        <p class="status" id="r-st"></p>
      </div>
    `);
    $("#r-filtrar").onclick = loadRegistros;
    $("#r-cal").onclick = () => { $("#r-data").value = localYMD(); loadRegistros(); };
    $("#r-limpar").onclick = () => { $("#r-data").value = ""; loadRegistros(); };
    loadRegistros();
  }

  function corTipoClass(tipo) {
    const t = String(tipo || "").toLowerCase();
    if (t === "entrada") return "tipo-entrada";
    if (t.includes("almoço_inicio") || t.includes("almoco_inicio") || t === "saída almoço" || t === "saida almoço") return "tipo-saida-almoco";
    if (t.includes("almoço_fim") || t.includes("almoco_fim")) return "tipo-retorno-almoco";
    if (t === "saida" || t === "saída") return "tipo-saida";
    if (t.includes("extra")) return "tipo-extra";
    if (t.includes("intervalo2")) return "tipo-i2";
    return "tipo-outro";
  }

  async function loadRegistros() {
    const st = $("#r-st");
    const lista = $("#r-lista");
    const resumo = $("#r-resumo");
    st.textContent = "";
    lista.innerHTML = `<p class="empty">Carregando…</p>`;
    try {
      const ymd = $("#r-data").value; // pode estar vazio = todos
      const fid = $("#r-func").value;
      const tipoFiltro = $("#r-tipo").value;

      let path = `registros_ponto?order=data_hora.desc&select=id,tipo,data_hora,funcionario_id,motivo&limit=2000`;
      if (ymd) {
        const { start, end } = rangeDay(ymd);
        path = `registros_ponto?data_hora=gte.${start}&data_hora=lte.${end}&order=data_hora.desc&select=id,tipo,data_hora,funcionario_id,motivo&limit=2000`;
      }
      if (fid) {
        if (ymd) {
          const { start, end } = rangeDay(ymd);
          path = `registros_ponto?funcionario_id=eq.${fid}&data_hora=gte.${start}&data_hora=lte.${end}&order=data_hora.desc&select=id,tipo,data_hora,funcionario_id,motivo&limit=2000`;
        } else {
          path = `registros_ponto?funcionario_id=eq.${fid}&order=data_hora.desc&select=id,tipo,data_hora,funcionario_id,motivo&limit=2000`;
        }
      }
      let rows = await sb(path) || [];
      if (tipoFiltro) rows = rows.filter(r => r.tipo === tipoFiltro);

      const map = Object.fromEntries(cacheFunc.map(f => [f.id, f]));

      // resumo
      const funcsSet = new Set(rows.map(r => r.funcionario_id));
      const contagem = {};
      rows.forEach(r => { contagem[r.tipo] = (contagem[r.tipo] || 0) + 1; });
      const partesTipo = Object.keys(contagem)
        .sort()
        .map(t => `${labelTipo(t)}: ${contagem[t]}`)
        .join(" · ");
      resumo.innerHTML = `<strong>${rows.length} registro(s)</strong> · ${funcsSet.size} funcionário(s)${partesTipo ? " · " + partesTipo : ""}`;

      if (!rows.length) {
        lista.innerHTML = `<p class="empty">Nenhuma batida encontrada.</p>`;
        st.textContent = "";
        return;
      }

      // agrupar por funcionário (ordem: nome)
      const porFunc = {};
      rows.forEach(r => {
        (porFunc[r.funcionario_id] = porFunc[r.funcionario_id] || []).push(r);
      });
      const ordemIds = Object.keys(porFunc).sort((a, b) => {
        const na = (map[a]?.nome || "").toLowerCase();
        const nb = (map[b]?.nome || "").toLowerCase();
        return na.localeCompare(nb);
      });

      let html = "";
      for (const id of ordemIds) {
        const f = map[id];
        const regs = porFunc[id].slice().sort((a, b) => new Date(a.data_hora) - new Date(b.data_hora));
        const nome = f ? f.nome : "Desconhecido";
        const mat = f ? f.matricula : "—";
        html += `<div class="grupo-func">
          <div class="grupo-head">${esc(nome)} · Matr. ${esc(mat)} · ${regs.length} registro(s)</div>`;
        for (const r of regs) {
          const d = new Date(r.data_hora);
          const dataStr = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
          const horaStr = fmtTime(r.data_hora);
          const cls = corTipoClass(r.tipo);
          html += `<div class="reg-linha">
            <div class="reg-info">
              <span class="reg-data">${dataStr}</span>
              <span class="reg-hora">${horaStr}</span>
              <span class="reg-tipo ${cls}">${labelTipo(r.tipo).toUpperCase()}</span>
            </div>
            <div class="reg-acoes">
              <button type="button" class="btn btn-danger btn-sm" data-corr="${r.id}">Corrigir</button>
              <button type="button" class="btn btn-danger btn-sm" data-del="${r.id}">Excluir</button>
            </div>
          </div>`;
        }
        html += `</div>`;
      }
      lista.innerHTML = html;

      // binds
      $$("[data-del]", lista).forEach(b => b.onclick = async () => {
        if (!confirm("Excluir esta batida?")) return;
        try {
          await sb(`registros_ponto?id=eq.${b.dataset.del}`, { method: "DELETE", prefer: "return=minimal" });
          await logAdmin("Excluiu registro de ponto (web)", `id ${b.dataset.del}`);
          loadRegistros();
        } catch (e) { alert(e.message); }
      });
      $$("[data-corr]", lista).forEach(b => {
        const row = rows.find(x => x.id === b.dataset.corr);
        b.onclick = () => corrigirBatida(b.dataset.corr, row);
      });
      st.textContent = "";
    } catch (e) {
      lista.innerHTML = "";
      resumo.textContent = "";
      st.textContent = e.message;
      st.className = "status err";
    }
  }


  function corrigirBatida(id, row) {
    if (!row) {
      alert("Registro não encontrado. Atualize a lista e tente de novo.");
      return;
    }
    // remove modal anterior se existir
    document.querySelectorAll(".modal-bg").forEach(el => el.remove());

    const bg = document.createElement("div");
    bg.className = "modal-bg";
    const dt = new Date(row.data_hora);
    // componentes no fuso de Brasília
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hour12: false,
    }).formatToParts(dt);
    const get = (t) => (parts.find(p => p.type === t) || {}).value || "";
    const datePart = `${get("year")}-${get("month")}-${get("day")}`;
    let hourPart = `${get("hour")}:${get("minute")}:${get("second")}`;
    // alguns browsers usam 24:xx
    if (hourPart.startsWith("24:")) hourPart = "00" + hourPart.slice(2);

    bg.innerHTML = `
      <div class="modal">
        <h2>CORREÇÃO DE BATIDA</h2>
        <p class="note">Revise as informações abaixo. Motivo é obrigatório (auditoria).</p>
        <label>DATA (horário de Brasília)</label>
        <input type="date" id="c-data" value="${datePart}" />
        <label>HORÁRIO (Brasília) HH:MM:SS</label>
        <input type="time" id="c-hora" step="1" value="${hourPart}" />
        <label>TIPO DA BATIDA</label>
        <select id="c-tipo">
          ${TIPOS.map(t => `<option value="${t}" ${t === row.tipo ? "selected" : ""}>${labelTipo(t)}</option>`).join("")}
        </select>
        <label>MOTIVO DA CORREÇÃO (OBRIGATÓRIO)</label>
        <textarea id="c-motivo" rows="3" placeholder="Descreva o motivo da correção…"></textarea>
        <button type="button" class="btn btn-acento" id="c-salvar">Salvar correção</button>
        <button type="button" class="btn btn-sec" style="width:100%;margin-top:8px" id="c-cancel">Cancelar</button>
        <p class="status" id="c-st"></p>
      </div>`;
    document.body.appendChild(bg);

    bg.addEventListener("click", (ev) => { if (ev.target === bg) bg.remove(); });
    bg.querySelector("#c-cancel").onclick = () => bg.remove();
    bg.querySelector("#c-salvar").onclick = async () => {
      const st = bg.querySelector("#c-st");
      const motivo = bg.querySelector("#c-motivo").value.trim();
      if (!motivo) {
        st.textContent = "Motivo obrigatório.";
        st.className = "status err";
        return;
      }
      const data = bg.querySelector("#c-data").value;
      let hora = bg.querySelector("#c-hora").value;
      if (!data || !hora) {
        st.textContent = "Informe data e horário.";
        st.className = "status err";
        return;
      }
      if (hora.length === 5) hora += ":00";
      const tipoNovo = bg.querySelector("#c-tipo").value;
      // ISO com offset de Brasília
      const iso = new Date(`${data}T${hora}-03:00`).toISOString();
      st.textContent = "Salvando…";
      st.className = "status";
      try {
        const func = cacheFunc.find(f => f.id === row.funcionario_id);
        await logAdmin(
          "Corrigiu registro de ponto (web)",
          `de '${row.tipo}' ${row.data_hora} → '${tipoNovo}' ${iso} · motivo: ${motivo}`,
          func
        );
        await sb(`registros_ponto?id=eq.${id}`, {
          method: "PATCH",
          body: JSON.stringify({ tipo: tipoNovo, data_hora: iso, motivo }),
        });
        bg.remove();
        if (typeof loadRegistros === "function") loadRegistros();
      } catch (e) {
        st.textContent = e.message || String(e);
        st.className = "status err";
      }
    };
  }

  // ---- Painel do Dia ----
  async function viewPainelDia(){
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    await loadFuncs();
    const ativos=cacheFunc.filter(f=>f.ativo && !(f.is_admin && f.matricula==="admin")); // mostra todos ativos
    const ymd=localYMD();
    const {start,end}=rangeDay(ymd);
    const bats=await sb(`registros_ponto?data_hora=gte.${start}&data_hora=lte.${end}&order=data_hora.asc&select=tipo,data_hora,funcionario_id`)||[];
    const byF={};
    bats.forEach(b=>{ (byF[b.funcionario_id]=byF[b.funcionario_id]||[]).push(b); });

    const cards=ativos.map(f=>{
      const fb=byF[f.id]||[];
      const tipos=new Set(fb.map(x=>x.tipo));
      let st="Aguardando entrada", cls="st-warn";
      if(tipos.has("saida")) { st="Jornada encerrada"; cls="st-ok"; }
      else if(tipos.has("almoço_fim")) { st="Trabalhando (pós-almoço)"; cls="st-ok"; }
      else if(tipos.has("almoço_inicio")) { st="No almoço"; cls="st-warn"; }
      else if(tipos.has("entrada")) { st="Trabalhando"; cls="st-ok"; }
      else { st="Sem batida"; cls="st-err"; }
      const isSab=new Date(ymd+"T12:00:00").getDay()===6;
      const lines=fb.map(b=>`${labelTipo(b.tipo)} ${fmtTime(b.data_hora)}`).join("<br>")||"—";
      return `<div class="painel-item">
        <div class="pn">${esc(f.nome)}</div>
        <div class="pm">mat. ${esc(f.matricula)}${isSab?" · Sábado=HE":""}</div>
        <div class="pb">${lines}</div>
        <div class="st ${cls}">${st}</div>
      </div>`;
    }).join("");

    setView(`
      <div class="card">
        <div class="toolbar">
          <button class="btn btn-sec btn-sm" data-nav="painel-dia">🔄 Atualizar</button>
          <button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button>
        </div>
        <h2>📅 Painel do Dia</h2>
        <p class="note">${fmtDate(new Date().toISOString())}</p>
        <div class="painel-grid">${cards||'<p class="empty">Nenhum funcionário ativo.</p>'}</div>
      </div>
    `);
  }


  // ---- Folha (igual desktop relatorio.py) ----
  const MESES_PT = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
  const DIAS_ABREV = ["Seg","Ter","Qua","Qui","Sex","Sáb","Dom"];

  function horarioEsperadoDia(func, dateObj) {
    const hor = parseHor(func.horarios_semana);
    const keys = ["segunda","terca","quarta","quinta","sexta","sabado","domingo"];
    const d = keys[dateObj.getDay() === 0 ? 6 : dateObj.getDay() - 1];
    return hor[d] || null;
  }
  function statusEscalaDia(func, dateObj) {
    const h = horarioEsperadoDia(func, dateObj);
    if (!h) return "sem_escala";
    if (!h.trabalha) return "folga";
    return "trabalho";
  }
  function segundosEsperados(dateObj, status) {
    if (status === "folga") return 0;
    const wd = dateObj.getDay(); // 0=dom .. 6=sab
    if (wd === 6) return 0; // sábado = HE
    if (wd >= 1 && wd <= 5) return 8 * 3600;
    return 0;
  }
  function resumoHorarioSemana(func) {
    const hor = parseHor(func.horarios_semana);
    const keys = ["segunda","terca","quarta","quinta","sexta","sabado","domingo"];
    return keys.map((k, i) => {
      const h = hor[k];
      const rot = DIAS_ABREV[i];
      if (!h || !h.trabalha) return `${rot} Folga`;
      const e = (h.entrada || "--:--").slice(0,5);
      const s = (h.saida || "--:--").slice(0,5);
      if (i < 5) return `${rot} ${e}-${s} (almoço de 1h; horário variável)`;
      return `${rot} ${e}-${s} ${i===5?"(sem almoço)":""}`;
    }).join("  ·  ");
  }
  function fmtHM(dt) {
    if (!dt) return "";
    return dt.toLocaleTimeString("pt-BR", {hour:"2-digit",minute:"2-digit",second:"2-digit",timeZone:"America/Sao_Paulo"});
  }
  function excelTimeFromSeconds(sec) {
    // SheetJS: Excel time is fraction of day
    if (!sec || sec <= 0) return null;
    return sec / 86400;
  }

  async function viewFolha() {
    if (!cacheFunc.length) await loadFuncs();
    const n = new Date();
    const mesAtual = n.getMonth();
    setView(`
      <div class="card">
        <div class="toolbar"><button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button></div>
        <h2>🧾 Folha de Ponto Individual</h2>
        <p class="note">Gera um relatório interno mensal com as marcações já registradas.<br>
        <span style="color:#E7A93B">ATENÇÃO: esta versão ainda não substitui o Espelho de Ponto Eletrônico regulamentar.</span></p>
        <label>Funcionário</label>
        <select id="folha-f">
          <option value="__ALL__">Todos os funcionários</option>
          ${cacheFunc.map(f => `<option value="${f.id}">${esc(f.nome)} (Matr: ${esc(f.matricula)})</option>`).join("")}
        </select>
        <div class="row">
          <div>
            <label>Mês</label>
            <select id="folha-m">${MESES_PT.map((m,i)=>`<option value="${i+1}" ${i===mesAtual?"selected":""}>${m}</option>`).join("")}</select>
          </div>
          <div>
            <label>Ano</label>
            <input type="number" id="folha-a" value="${n.getFullYear()}" />
          </div>
        </div>
        <label>Nome da empresa</label>
        <input type="text" id="folha-emp" value="${esc(CFG.EMPRESA_NOME||"")}" placeholder="Ex.: Minha Empresa Ltda" />
        <label>CNPJ (opcional)</label>
        <input type="text" id="folha-cnpj" value="${esc(CFG.EMPRESA_CNPJ||"")}" placeholder="00.000.000/0000-00" />
        <button class="btn btn-acento" id="folha-go">📄 Gerar Folha de Ponto</button>
        <p class="status" id="folha-st"></p>
        <div id="folha-out" style="margin-top:12px"></div>
        <p class="note">Arquivo Excel no mesmo modelo do sistema desktop (relatório interno).</p>
      </div>
    `);
    $("#folha-go").onclick = gerarFolhaExcel;
  }

  async function gerarFolhaExcel() {
    const st = $("#folha-st");
    const out = $("#folha-out");
    out.innerHTML = "";
    if (typeof XLSX === "undefined") {
      st.textContent = "Biblioteca Excel não carregou. Verifique a internet e recarregue a página.";
      st.className = "status err";
      return;
    }
    const fid = $("#folha-f").value;
    const mes = +$("#folha-m").value;
    const ano = +$("#folha-a").value;
    const empresa = $("#folha-emp").value.trim();
    const cnpj = $("#folha-cnpj").value.trim();
    st.textContent = "Buscando registros e montando planilha…";
    st.className = "status";

    try {
      const funcs = fid === "__ALL__" ? [...cacheFunc].sort((a,b)=> (a.nome||"").localeCompare(b.nome||""))
        : cacheFunc.filter(f => f.id === fid);
      if (!funcs.length) throw new Error("Nenhum funcionário selecionado.");

      // carregar horarios_semana completo se faltar
      for (const f of funcs) {
        if (f.horarios_semana == null) {
          const rows = await sb(`funcionarios?id=eq.${f.id}&select=id,nome,matricula,horarios_semana&limit=1`);
          if (rows?.[0]) Object.assign(f, rows[0]);
        }
      }

      const ultimo = new Date(ano, mes, 0).getDate();
      const ini = `${ano}-${String(mes).padStart(2,"0")}-01`;
      const fim = `${ano}-${String(mes).padStart(2,"0")}-${String(ultimo).padStart(2,"0")}`;
      const off = CFG.TZ_OFFSET_HOURS * 3600000;
      const [y1,m1,d1] = ini.split("-").map(Number);
      const [y2,m2,d2] = fim.split("-").map(Number);
      // início do mês 00:00 BRT → UTC; fim exclusivo = próximo dia 00:00
      const startISO = new Date(Date.UTC(y1, m1-1, d1, 0, 0, 0) - off).toISOString();
      const endExclusive = new Date(Date.UTC(y2, m2-1, d2+1, 0, 0, 0) - off).toISOString();

      const ids = funcs.map(f => f.id);
      // buscar registros (paginado manualmente se muitos)
      let registros = [];
      // PostgREST: in.(id1,id2,...)
      const inList = ids.join(",");
      // pode precisar de várias páginas
      let from = 0;
      const page = 1000;
      while (true) {
        const chunk = await sb(
          `registros_ponto?funcionario_id=in.(${inList})&data_hora=gte.${startISO}&data_hora=lt.${endExclusive}&order=data_hora.asc&select=id,funcionario_id,tipo,data_hora`,
          { headers: { Range: `${from}-${from+page-1}`, Prefer: "count=exact" } }
        ) || [];
        // sb helper may not pass Range well - fallback single query
        if (from === 0 && !Array.isArray(chunk)) break;
        if (from === 0) {
          // first attempt without range if range fails
          registros = await sb(
            `registros_ponto?funcionario_id=in.(${inList})&data_hora=gte.${startISO}&data_hora=lt.${endExclusive}&order=data_hora.asc&select=id,funcionario_id,tipo,data_hora&limit=5000`
          ) || [];
          break;
        }
      }

      const wb = XLSX.utils.book_new();
      const rotulosTipo = {
        entrada: "entrada",
        "almoço_inicio": "almoco_inicio", almoco_inicio: "almoco_inicio",
        almoco_saida: "almoco_inicio", "saída_almoco": "almoco_inicio",
        "almoço_fim": "almoco_fim", almoco_fim: "almoco_fim",
        almoco_retorno: "almoco_fim", retorno_almoco: "almoco_fim",
        saida: "saida", "saída": "saida",
        retorno_extra: "retorno_extra", saida_extra: "saida_extra",
        intervalo2_inicio: "intervalo2_inicio", intervalo2_fim: "intervalo2_fim",
      };

      for (const func of funcs) {
        const regs = registros.filter(r => r.funcionario_id === func.id);
        const sheet = montarAbaFolha(func, regs, mes, ano, empresa, cnpj, rotulosTipo, ultimo);
        const nomeAba = (func.nome || "Funcionario").replace(/[\\/*?:\\[\\]]/g, " ").slice(0, 28) || "Aba";
        XLSX.utils.book_append_sheet(wb, sheet, nomeAba);
      }

      const nomeArq = funcs.length === 1
        ? `Folha_Ponto_${(funcs[0].nome||"func").replace(/\\s+/g,"_")}_${String(mes).padStart(2,"0")}_${ano}.xlsx`
        : `Folha_Ponto_Todos_${String(mes).padStart(2,"0")}_${ano}.xlsx`;
      XLSX.writeFile(wb, nomeArq);

      // prévia na tela
      out.innerHTML = `<p class="status ok">✓ Arquivo gerado: <strong>${esc(nomeArq)}</strong></p>
        <p class="note">Mesmo layout do desktop: Empresa, funcionário, dias do mês, horas normais/extras e observação de sábado.</p>`;
      st.textContent = "Folha gerada e download iniciado.";
      st.className = "status ok";
    } catch (e) {
      st.textContent = e.message || String(e);
      st.className = "status err";
    }
  }

  function montarAbaFolha(func, registros, mes, ano, empresa, cnpj, rotulosTipo, ultimo) {
    // Monta matriz AOA no formato do desktop
    const rows = [];
    rows.push(["RELATÓRIO INTERNO DE MARCAÇÕES DE PONTO","","","","","","",""]);
    rows.push(["Documento de conferência interna. Não substitui o Espelho de Ponto Eletrônico regulamentar enquanto os requisitos da Portaria MTP nº 671/2021 não forem integralmente atendidos.","","","","","","",""]);
    rows.push(["Empresa:", empresa || "", "", "", "CNPJ/CPF:", cnpj || "", "", ""]);
    rows.push(["Funcionário:", func.nome || "", "", "", "Matrícula:", func.matricula || "", "", ""]);
    rows.push(["Horário de trabalho:", resumoHorarioSemana(func), "", "", "", "", "", ""]);
    rows.push(["Mês/Ano:", `${MESES_PT[mes-1]}/${ano}`, "", "", "", "", "", ""]);
    rows.push(["", "", "", "", "", "", "", ""]);
    rows.push(["Dia", "Entrada", "Saída Almoço", "Retorno Almoço", "Saída", "Horas Normais", "Horas Extras", "Observação"]);

    // agrupar marcações por dia local
    const marcacoesPorDia = {};
    for (const reg of registros) {
      try {
        const dt = new Date(reg.data_hora);
        // dia no fuso BRT
        const ymd = localYMD(dt);
        const [yy, mm, dd] = ymd.split("-").map(Number);
        if (yy !== ano || mm !== mes) continue;
        const tipoOrig = String(reg.tipo || "").trim().toLowerCase();
        const tipo = rotulosTipo[tipoOrig];
        if (!tipo) continue;
        // datetime local components for sorting
        (marcacoesPorDia[dd] = marcacoesPorDia[dd] || []).push({ dt, tipo, tipoOrig });
      } catch (_) {}
    }
    for (const d of Object.keys(marcacoesPorDia)) {
      marcacoesPorDia[d].sort((a, b) => a.dt - b.dt);
    }

    let totalNorm = 0, totalHE = 0;

    for (let dia = 1; dia <= ultimo; dia++) {
      const dataDoDia = new Date(ano, mes - 1, dia, 12, 0, 0); // local noon
      const status = statusEscalaDia(func, dataDoDia);
      const esperados = segundosEsperados(dataDoDia, status);
      const eventos = marcacoesPorDia[dia] || [];
      const porTipo = {};
      for (const ev of eventos) {
        (porTipo[ev.tipo] = porTipo[ev.tipo] || []).push(ev.dt);
      }
      const entrada = porTipo.entrada?.[0] || null;
      const almocoIni = porTipo.almoco_inicio?.[0] || null;
      const almocoFim = porTipo.almoco_fim?.[0] || null;
      const saida = porTipo.saida ? porTipo.saida[porTipo.saida.length - 1] : null;
      const eventosExtras = eventos.filter(e => e.tipo === "retorno_extra" || e.tipo === "saida_extra").map(e => [e.dt, e.tipo]);
      const i2Ini = porTipo.intervalo2_inicio?.[0] || null;
      const i2Fim = porTipo.intervalo2_fim?.[0] || null;

      const hor = horarioEsperadoDia(func, dataDoDia);
      let temAlmoco = !!(hor && (hor.almoco_inicio || hor.almoco_saida) && (hor.almoco_fim || hor.almoco_retorno));
      if (!temAlmoco && dataDoDia.getDay() >= 1 && dataDoDia.getDay() <= 5) temAlmoco = true;
      const temI2 = !!(i2Ini || i2Fim || (hor && hor.intervalo2_inicio && hor.intervalo2_fim));

      // pares E/S
      const marcas = [];
      if (entrada) marcas.push(["E", entrada]);
      if (almocoIni) marcas.push(["S", almocoIni]);
      if (almocoFim) marcas.push(["E", almocoFim]);
      if (i2Ini) marcas.push(["S", i2Ini]);
      if (i2Fim) marcas.push(["E", i2Fim]);
      if (saida) marcas.push(["S", saida]);
      marcas.sort((a, b) => a[1] - b[1]);

      let segundosTrab = 0, pares = 0, aberta = null;
      for (const [flag, dtm] of marcas) {
        if (flag === "E") aberta = dtm;
        else if (flag === "S" && aberta && dtm > aberta) {
          segundosTrab += (dtm - aberta) / 1000;
          pares++;
          aberta = null;
        }
      }
      // fallback seg-sex sem almoço: desconta 1h
      if (temAlmoco && dataDoDia.getDay() >= 1 && dataDoDia.getDay() <= 5
          && entrada && saida && !almocoIni && !almocoFim && pares === 0 && saida > entrada) {
        segundosTrab = Math.max(0, (saida - entrada) / 1000 - 3600);
        pares = 1;
      } else if (!marcas.length && entrada && saida && saida > entrada) {
        segundosTrab = (saida - entrada) / 1000;
        pares = 1;
      }

      let segNorm, segHE;
      if (dataDoDia.getDay() === 6 && segundosTrab > 0) {
        // Sábado: tudo HE (regra v1.0.21)
        segNorm = 0;
        segHE = segundosTrab;
      } else if (esperados > 0) {
        segNorm = Math.min(segundosTrab, esperados);
        segHE = Math.max(0, segundosTrab - esperados);
      } else {
        segNorm = segundosTrab;
        segHE = 0;
      }
      // extras retorno/saida
      let extraAberta = null;
      for (const [dtEx, tipoEx] of eventosExtras) {
        if (tipoEx === "retorno_extra") {
          if (!extraAberta) extraAberta = dtEx;
        } else if (tipoEx === "saida_extra" && extraAberta && dtEx > extraAberta) {
          segHE += (dtEx - extraAberta) / 1000;
          extraAberta = null;
        }
      }

      totalNorm += segNorm;
      totalHE += segHE;

      // observação
      let obs = "";
      const marcados = [entrada, almocoIni, almocoFim, saida].filter(Boolean).length;
      if (segundosTrab <= 0) {
        if (status === "folga") obs = "Folga";
        else if (status === "trabalho") obs = "Sem marcação";
        else obs = "Escala não cadastrada";
      } else if (status === "folga") {
        obs = "Marcação em dia de folga";
      } else if (temAlmoco && marcados < 4) {
        obs = "Ponto incompleto";
      } else if (!temAlmoco && (!entrada || !saida)) {
        obs = "Ponto incompleto";
      } else if (temI2 && (!i2Ini || !i2Fim)) {
        obs = "2º intervalo incompleto";
      }
      if (dataDoDia.getDay() === 6 && segundosTrab > 0) {
        obs = (obs ? obs + " | " : "") + "Sábado: jornada classificada como hora extra";
      }
      if (eventosExtras.length) {
        const resumo = eventosExtras.map(([dt, t]) =>
          `${t === "retorno_extra" ? "Retorno extra" : "Saída extra"} ${fmtHM(dt)}`
        ).join("; ");
        obs = (obs ? obs + " | " : "") + resumo;
      }

      const diaLabel = `${String(dia).padStart(2,"0")}/${String(mes).padStart(2,"0")}`;
      rows.push([
        diaLabel,
        entrada ? fmtHM(entrada) : "",
        almocoIni ? fmtHM(almocoIni) : "",
        almocoFim ? fmtHM(almocoFim) : "",
        saida ? fmtHM(saida) : "",
        segNorm > 0 ? excelTimeFromSeconds(segNorm) : "",
        segHE > 0 ? excelTimeFromSeconds(segHE) : "",
        obs,
      ]);
    }

    rows.push(["", "", "", "", "TOTAL", excelTimeFromSeconds(totalNorm) || 0, excelTimeFromSeconds(totalHE) || 0, ""]);
    rows.push(["", "", "", "", "", "", "", ""]);
    rows.push(["Relatório interno preliminar — SistemaDePonto web", "", "", "", "", "", "", ""]);

    const ws = XLSX.utils.aoa_to_sheet(rows);
    // larguras
    ws["!cols"] = [
      {wch: 8}, {wch: 12}, {wch: 14}, {wch: 14}, {wch: 12}, {wch: 13}, {wch: 13}, {wch: 40}
    ];
    // formato de hora nas colunas F e G (dados + total)
    const range = XLSX.utils.decode_range(ws["!ref"]);
    for (let R = 8; R <= range.e.r; R++) {
      for (const C of [5, 6]) {
        const addr = XLSX.utils.encode_cell({ r: R, c: C });
        if (ws[addr] && typeof ws[addr].v === "number") {
          ws[addr].t = "n";
          ws[addr].z = "[h]:mm";
        }
      }
    }
    return ws;
  }

  // ---- Ranking ----
  async function viewRanking(){
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    await loadFuncs();
    const n=new Date();
    const ini=`${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,"0")}-01`;
    const ymd=localYMD();
    const off=CFG.TZ_OFFSET_HOURS*3600000;
    const [y1,m1,d1]=ini.split("-").map(Number);
    const [y2,m2,d2]=ymd.split("-").map(Number);
    const start=new Date(Date.UTC(y1,m1-1,d1)-off).toISOString();
    const end=new Date(Date.UTC(y2,m2-1,d2,23,59,59,999)-off).toISOString();
    const rows=await sb(`registros_ponto?data_hora=gte.${start}&data_hora=lte.${end}&select=funcionario_id,tipo`)||[];
    const cnt={};
    rows.forEach(r=>{ cnt[r.funcionario_id]=(cnt[r.funcionario_id]||0)+1; });
    const ranked=cacheFunc.filter(f=>f.ativo).map(f=>({...f, bats:cnt[f.id]||0})).sort((a,b)=>b.bats-a.bats);
    setView(`
      <div class="card">
        <div class="toolbar"><button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button></div>
        <h2>🏆 Ranking de Funcionários</h2>
        <p class="note">Batidas no mês corrente</p>
        <div class="table-wrap"><table class="data">
          <thead><tr><th>#</th><th>Nome</th><th>Mat.</th><th>Batidas</th></tr></thead>
          <tbody>
          ${ranked.map((f,i)=>`<tr><td>${i+1}</td><td>${esc(f.nome)}</td><td>${esc(f.matricula)}</td><td>${f.bats}</td></tr>`).join("")}
          </tbody>
        </table></div>
      </div>
    `);
  }

  // ---- Auditoria ----
  async function viewAuditoria(){
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    const rows=await sb("logs_admin?order=criado_em.desc&limit=100&select=*")||[];
    setView(`
      <div class="card">
        <div class="toolbar">
          <button class="btn btn-sec btn-sm" data-nav="auditoria">🔄 Atualizar</button>
          <button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button>
        </div>
        <h2>📜 HISTÓRICO DE ALTERAÇÕES</h2>
        ${rows.length?rows.map(r=>`
          <div class="log-item">
            <div class="when">${fmtDT(r.criado_em)} · ${esc(r.admin_nome||"—")}${r.admin_matricula?" · mat. "+esc(r.admin_matricula):""}${r.computador?" · "+esc(r.computador):""}</div>
            <div class="acao">${esc(r.acao||"")}</div>
            <div class="det">${esc(r.detalhes||"")}${r.funcionario_nome?"\nFuncionário: "+esc(r.funcionario_nome):""}</div>
          </div>`).join(""):`<p class="empty">Nenhuma alteração registrada ainda.</p>`}
      </div>
    `);
  }

  // ---- nav ----
  function nav(route, id){
    if(route==="sair-admin"||route==="logout"){ clearSess(); showLogin(); return; }
    if(!session){ showLogin(); return; }
    const run=async()=>{
      try{
        switch(route){
          case "admin": viewAdminMenu(); break;
          case "ponto": await viewPonto(); break;
          case "funcionarios": await viewFuncs(); break;
          case "func-novo": await viewFuncForm(null); break;
          case "func-edit": await viewFuncForm(id); break;
          case "func-toggle": await toggleFunc(id); break;
          case "registros": await viewRegistros(); break;
          case "painel-dia": await viewPainelDia(); break;
          case "folha": await viewFolha(); break;
          case "ranking": await viewRanking(); break;
          case "auditoria": await viewAuditoria(); break;
          default: session.is_admin?viewAdminMenu():await viewPonto();
        }
      }catch(e){
        setView(`<div class="card"><p class="status err">${esc(e.message)}</p>
          <button class="btn btn-sec" data-nav="admin">Voltar</button></div>`);
      }
    };
    run();
  }

  // ---- boot ----
  function bind(){
    $("#form-login").onsubmit=async(ev)=>{
      ev.preventDefault();
      const btn=$("#btn-login"); btn.disabled=true;
      const st=$("#login-status"); st.textContent="Entrando…"; st.className="status";
      try{
        await doLogin($("#login-matricula").value.trim(), $("#login-senha").value);
        $("#login-senha").value="";
        showApp();
        nav(session.is_admin?"admin":"ponto");
      }catch(e){ st.textContent=e.message; st.className="status err"; }
      finally{ btn.disabled=false; }
    };
    $("#btn-logout").onclick=()=>{ clearSess(); showLogin(); };
  }

  async function boot(){
    $("#login-ver").textContent=`v${CFG.VERSAO} · ${CFG.DATA_VERSAO}`;
    bind();
    session=loadSess();
    if(session?.id){
      try{
        const c=await sb(`funcionarios?id=eq.${session.id}&select=ativo,nome,matricula,is_admin,tipo_usuario&limit=1`);
        if(!c?.[0]?.ativo){ clearSess(); showLogin(); return; }
        saveSess({...session,...c[0]});
        showApp();
        nav(session.is_admin?"admin":"ponto");
      }catch{ showLogin(); }
    } else showLogin();
  }
  document.addEventListener("DOMContentLoaded", boot);
})();
