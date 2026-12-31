/**
 * SistemaDePonto Web — v1.0.35-web
 * Correções: responsável em branco, HE por retorno antecipado do almoço + soma com HE da saída,
 * auditoria após PATCH, fuso horário, pendências e exportação Excel (SUM + valor calculado)
 */
(function () {
  "use strict";
  const CFG = window.PONTO_CONFIG || {};
  const TZ = "America/Sao_Paulo";
  const SK = "ponto_sessao_v24";
  const PK = "ponto_pendencias_v24";
  const DIAS = ["segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo"];
  const DIAS_L = {
    segunda: "Segunda", terca: "Terça", quarta: "Quarta", quinta: "Quinta",
    sexta: "Sexta", sabado: "Sábado", domingo: "Domingo"
  };
  const TIPO_L = {
    entrada: "Entrada", "almoço_inicio": "Saída almoço", "almoço_fim": "Retorno almoço",
    saida: "Saída", retorno_extra: "Retorno extra", saida_extra: "Saída extra",
    intervalo2_inicio: "Saída 2º intervalo", intervalo2_fim: "Retorno 2º intervalo"
  };
  const TIPOS = Object.keys(TIPO_L);
  const MESES_PT = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
  ];
  const DIAS_ABREV = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

  let session = null, cacheFunc = [], clockTimer = null, topClockTimer = null, currentRoute = "ponto";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

  function loadPend() {
    try { return JSON.parse(localStorage.getItem(PK) || "[]"); } catch { return []; }
  }
  function savePend(list) {
    localStorage.setItem(PK, JSON.stringify(list));
    updatePendBadge();
  }
  function updatePendBadge() {
    const el = $("#pend-count");
    if (el) el.textContent = `Pendências: ${loadPend().length}`;
  }

  function isNetworkError(err) {
    return err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(String(err?.message || ""));
  }

  async function sb(path, opt = {}) {
    if (!CFG.SUPABASE_URL || !CFG.SUPABASE_KEY) {
      throw new Error("Configuração do Supabase em falta (PONTO_CONFIG).");
    }
    const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/${path}`, {
      ...opt,
      headers: {
        apikey: CFG.SUPABASE_KEY,
        Authorization: `Bearer ${CFG.SUPABASE_KEY}`,
        "Content-Type": "application/json",
        Prefer: opt.prefer || "return=representation",
        ...(opt.headers || {})
      }
    });
    const t = await res.text();
    let d = null;
    try { d = t ? JSON.parse(t) : null; } catch { d = t; }
    if (!res.ok) {
      const err = new Error((d && (d.message || d.hint || d.details)) || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return d;
  }

  function hexToBytes(h) {
    const a = new Uint8Array(h.length / 2);
    for (let i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16);
    return a;
  }
  function bytesToHex(b) {
    return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
  }
  async function pbkdf2(pwd, salt) {
    const km = await crypto.subtle.importKey("raw", new TextEncoder().encode(pwd), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, km, 256);
    return bytesToHex(new Uint8Array(bits));
  }
  async function verifyPwd(plain, stored) {
    if (!stored || !stored.includes(":")) return false;
    const [s, h] = stored.split(":");
    const calc = await pbkdf2(plain, hexToBytes(s));
    if (calc.length !== h.length) return false;
    let diff = 0;
    for (let i = 0; i < calc.length; i++) diff |= calc.charCodeAt(i) ^ h.toLowerCase().charCodeAt(i);
    return diff === 0;
  }
  async function hashPwd(plain) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return bytesToHex(salt) + ":" + (await pbkdf2(plain, salt));
  }

  function saveSess(u) {
    session = {
      id: u.id, nome: u.nome, matricula: u.matricula,
      is_admin: !!u.is_admin || u.tipo_usuario === "administrador",
      tipo_usuario: u.tipo_usuario, ativo: u.ativo
    };
    localStorage.setItem(SK, JSON.stringify(session));
  }
  function loadSess() {
    try { return JSON.parse(localStorage.getItem(SK) || "null"); } catch { return null; }
  }
  function clearSess() { localStorage.removeItem(SK); session = null; }

  function fmtTime(iso) { return iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: TZ }) : "—"; }
  function fmtDate(iso) { return iso ? new Date(iso).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", timeZone: TZ }) : "—"; }
  function fmtDT(iso) { return iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: TZ }) : "—"; }
  function localYMD(d = new Date()) { return d.toLocaleDateString("en-CA", { timeZone: TZ }); }

  function tzOffsetMs() {
    if (typeof CFG.TZ_OFFSET_HOURS === "number" && !Number.isNaN(CFG.TZ_OFFSET_HOURS)) {
      return CFG.TZ_OFFSET_HOURS * 3600000;
    }
    return -3 * 3600000;
  }
  function rangeDay(ymd) {
    const [y, m, d] = ymd.split("-").map(Number);
    const off = tzOffsetMs();
    return {
      start: new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - off).toISOString(),
      end: new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - off).toISOString()
    };
  }
  function labelTipo(t) { return TIPO_L[t] || t; }
  function fmtHM(dt) { return dt ? dt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: TZ }) : ""; }
  function excelTimeFromSeconds(sec) {
    return (sec === null || sec === undefined || Number.isNaN(sec) || sec < 0) ? null : sec / 86400;
  }

  function diaDef(t) {
    return {
      trabalha: !!t, tem_almoco: !!t,
      entrada: t ? "08:00" : null, almoco_saida: t ? "12:00" : null, almoco_retorno: t ? "13:00" : null,
      almoco_inicio: t ? "12:00" : null, almoco_fim: t ? "13:00" : null, saida: t ? "18:00" : null,
      intervalo2_inicio: null, intervalo2_fim: null
    };
  }
  function escala5x2() {
    const h = {};
    DIAS.forEach((d) => {
      if (d === "domingo") h[d] = diaDef(false);
      else if (d === "sabado") h[d] = {
        trabalha: true, tem_almoco: false, entrada: "08:00",
        almoco_saida: null, almoco_retorno: null, almoco_inicio: null, almoco_fim: null,
        saida: "13:00", intervalo2_inicio: null, intervalo2_fim: null
      };
      else h[d] = diaDef(true);
    });
    return h;
  }
  function escala6x1() {
    const h = {};
    DIAS.forEach((d) => { h[d] = d === "domingo" ? diaDef(false) : diaDef(true); });
    return h;
  }
  function parseHor(raw) {
    try {
      const o = typeof raw === "string" ? JSON.parse(raw) : (raw || {});
      DIAS.forEach((d) => { if (!o[d]) o[d] = diaDef(d !== "domingo"); });
      return o;
    } catch { return escala5x2(); }
  }
  function parseHMToSec(hm) {
    if (!hm || typeof hm !== "string") return null;
    const p = hm.split(":").map(Number);
    if (p.length < 2 || p.some(Number.isNaN)) return null;
    return (p[0] * 3600) + (p[1] * 60) + (p[2] || 0);
  }
  function horarioEsperadoDia(func, dateObj) {
    const hor = parseHor(func.horarios_semana);
    const keys = ["segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo"];
    return hor[keys[dateObj.getDay() === 0 ? 6 : dateObj.getDay() - 1]] || null;
  }
  function statusEscalaDia(func, dateObj) {
    const h = horarioEsperadoDia(func, dateObj);
    return !h ? "sem_escala" : (!h.trabalha ? "folga" : "trabalho");
  }
  function segundosEsperados(func, dateObj, status) {
    if (status === "folga") return 0;
    const wd = dateObj.getDay();
    if (wd === 6) return 0;
    const h = horarioEsperadoDia(func, dateObj);
    const e = parseHMToSec(h?.entrada), s = parseHMToSec(h?.saida);
    if (e !== null && s !== null && s > e) {
      let span = s - e;
      const ai = parseHMToSec(h?.almoco_saida || h?.almoco_inicio);
      const af = parseHMToSec(h?.almoco_retorno || h?.almoco_fim);
      if (ai !== null && af !== null && af > ai) span -= (af - ai);
      else if (wd >= 1 && wd <= 5 && span >= 8 * 3600) span -= 3600;
      return Math.max(0, span);
    }
    return (wd >= 1 && wd <= 5) ? 8 * 3600 : 0;
  }
  function resumoHorarioSemana(func) {
    const hor = parseHor(func.horarios_semana);
    const keys = ["segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo"];
    return keys.map((k, i) => {
      const h = hor[k];
      if (!h || !h.trabalha) return `${DIAS_ABREV[i]} Folga`;
      return `${DIAS_ABREV[i]} ${(h.entrada || "--:--").slice(0, 5)}-${(h.saida || "--:--").slice(0, 5)}`;
    }).join("  ·  ");
  }

  function tickTopClock() {
    const now = new Date();
    if ($("#top-relogio")) $("#top-relogio").textContent = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: TZ });
    if ($("#top-data")) $("#top-data").textContent = now.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", timeZone: TZ });
  }
  function updateNetStatus() {
    const el = $("#st-net");
    if (!el) return;
    const online = navigator.onLine !== false;
    el.textContent = online ? "Internet: Online" : "Internet: Offline";
    el.classList.toggle("offline", !online);
  }
  function setSbStatus(online) {
    const el = $("#st-sb");
    if (!el) return;
    el.textContent = online ? "Supabase: Online" : "Supabase: Offline";
    el.classList.toggle("offline", !online);
  }
  function showLogin() {
    $("#screen-login")?.classList.remove("hidden");
    $("#screen-app")?.classList.add("hidden");
    if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
    if (topClockTimer) { clearInterval(topClockTimer); topClockTimer = null; }
  }
  function showApp() {
    $("#screen-login")?.classList.add("hidden");
    $("#screen-app")?.classList.remove("hidden");
    if ($("#app-ver")) $("#app-ver").textContent = `v${CFG.VERSAO}`;
    if ($("#app-title")) $("#app-title").textContent = "De Ponto";
    if ($("#btn-sobre")) $("#btn-sobre").textContent = `Versão ${CFG.VERSAO} · Sobre`;
    updateNetStatus();
    updatePendBadge();
    tickTopClock();
    if (topClockTimer) clearInterval(topClockTimer);
    topClockTimer = setInterval(tickTopClock, 1000);
  }
  function setView(html) {
    const v = $("#view");
    if (!v) return;
    v.innerHTML = html;
    $$("[data-nav]", v).forEach((b) => b.addEventListener("click", () => nav(b.dataset.nav, b.dataset.id)));
  }

  async function logAdmin(acao, detalhes, func) {
    if (!session) return;
    try {
      await sb("logs_admin", {
        method: "POST",
        body: JSON.stringify({
          admin_id: session.id, admin_nome: session.nome, admin_matricula: session.matricula,
          admin_tipo_usuario: session.tipo_usuario, acao, detalhes,
          funcionario_id: func?.id || null, funcionario_nome: func?.nome || null,
          funcionario_matricula: func?.matricula || null, computador: "WEB"
        })
      });
    } catch (_) {}
  }

  async function loadFuncs() {
    cacheFunc = await sb("funcionarios?select=id,nome,matricula,ativo,is_admin,tipo_usuario,email,horarios_semana&order=nome.asc") || [];
    setSbStatus(true);
    return cacheFunc;
  }

  async function syncPendencias() {
    const st = $("#sync-status");
    const pend = loadPend();
    if (st) st.textContent = "Sincronizando…";
    try {
      await sb("funcionarios?select=id&limit=1");
      setSbStatus(true);
      const restantes = [];
      for (const item of pend) {
        try {
          await sb("registros_ponto", {
            method: "POST",
            body: JSON.stringify({ funcionario_id: item.funcionario_id, tipo: item.tipo, data_hora: item.data_hora })
          });
        } catch (err) {
          if (isNetworkError(err) || (err.status && err.status >= 500)) restantes.push(item);
        }
      }
      savePend(restantes);
      if (st) st.textContent = restantes.length ? `Sincronização: ${restantes.length} pendência(s)` : "Sincronização: sem pendências";
      nav(currentRoute);
    } catch (e) {
      setSbStatus(false);
      if (st) st.textContent = `Falha ao sincronizar: ${e.message}`;
    }
  }

  function viewAdminMenu() {
    setView(`
      <div class="grid-desktop">
        <div class="card card-accent">
          <div class="eyebrow">Área restrita</div>
          <div class="user-line"><div><div class="nm">${esc(session.nome)}</div><div class="mt">Administrador · mat. ${esc(session.matricula)}</div></div></div>
          <p class="hero-sub">Painel do Administrador · ${esc(CFG.DATA_VERSAO)}</p>
          <button class="btn-registrar-hero" data-nav="ponto">Registrar meu ponto</button>
          <div class="hero-foot">Controle de jornada · Versão ${esc(CFG.VERSAO)}</div>
        </div>
        <div class="card menu-admin">
          <h2>Painel do Administrador</h2>
          <button class="btn btn-card" data-nav="registros">📋 Visualizar / Editar Registros</button>
          <button class="btn btn-card" data-nav="painel-dia">📅 Painel do Dia — Monitorar Funcionários</button>
          <button class="btn btn-card" data-nav="folha">🧾 Folha de Ponto Individual</button>
          <button class="btn btn-card" data-nav="ranking">🏆 Ranking de Funcionários</button>
          <button class="btn btn-card" data-nav="auditoria">📜 Log de Auditoria (quem mudou, o quê e quando)</button>
          <button class="btn btn-card" data-nav="funcionarios">👤 Gerenciar / Editar Funcionários</button>
          <button class="btn btn-card" data-nav="sair-admin" style="border-color:rgba(240,68,82,.35)">🚪 Sair da Área Admin</button>
        </div>
      </div>
    `);
  }

  async function viewPonto() {
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    const hoje = localYMD();
    const { start, end } = rangeDay(hoje);
    const bats = await sb(`registros_ponto?funcionario_id=eq.${session.id}&data_hora=gte.${encodeURIComponent(start)}&data_hora=lte.${encodeURIComponent(end)}&order=data_hora.asc&select=id,tipo,data_hora`) || [];
    setSbStatus(true);
    const pendHoje = loadPend().filter((p) => p.funcionario_id === session.id && localYMD(new Date(p.data_hora)) === hoje);
    const todas = [
      ...bats.map((b) => ({ tipo: b.tipo, data_hora: b.data_hora, pend: false })),
      ...pendHoje.map((p) => ({ tipo: p.tipo, data_hora: p.data_hora, pend: true }))
    ].sort((a, b) => new Date(a.data_hora) - new Date(b.data_hora));
    const set = new Set(todas.map((b) => b.tipo));
    let prox = null;
    for (const t of ["entrada", "almoço_inicio", "almoço_fim", "saida", "retorno_extra", "saida_extra"]) {
      if (!set.has(t)) { prox = t; break; }
    }
    setView(`
      <div class="grid-desktop">
        <div class="card card-accent">
          <div class="eyebrow">Ponto eletrônico</div>
          <h2 class="hero-title">Sua jornada.<br>Registrada com<br>segurança.</h2>
          <p class="hero-sub">${prox ? `Próxima batida: <strong>${labelTipo(prox)}</strong>` : "Jornada completa"}</p>
          <button class="btn-registrar-hero" id="btn-bater" ${prox ? "" : "disabled"} data-tipo="${prox || ""}">${prox ? `Registrar: ${labelTipo(prox)}` : "Jornada completa"}</button>
          <p class="status" id="ponto-status"></p>
          <div class="hero-foot">Registro seguro · ${esc(session.nome)} (mat. ${esc(session.matricula)})</div>
        </div>
        <div class="card">
          <div class="user-line">
            <div><div class="nm">${esc(session.nome)}</div><div class="mt">Matrícula ${esc(session.matricula)}</div></div>
            ${session.is_admin ? `<button class="btn btn-sec btn-sm" data-nav="admin">Painel</button>` : ""}
          </div>
          <h2>Batidas de hoje</h2>
          <ul class="lista">${todas.length ? todas.map((b) => `<li><span>${labelTipo(b.tipo)}${b.pend ? ' <span class="badge badge-off">Pendente</span>' : ""}</span><span class="hora">${fmtTime(b.data_hora)}</span></li>`).join("") : `<li class="empty">Nenhuma batida hoje.</li>`}</ul>
          <div class="mlabel">Ou escolha o tipo:</div>
          <div class="grid-btns" id="manuais"></div>
          <div class="toolbar" style="margin-top:12px">
            <button class="btn btn-sec btn-sm" data-nav="ponto">🔄 Atualizar</button>
          </div>
          ${session.is_admin ? `<div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--linha)"><div class="eyebrow" style="margin-bottom:6px">Área restrita</div><button class="btn-admin-outline" data-nav="admin">Acessar administração</button></div>` : ""}
        </div>
      </div>
    `);
    const man = $("#manuais");
    TIPOS.forEach((t) => {
      const b = document.createElement("button");
      b.className = "btn btn-sec btn-sm";
      b.textContent = labelTipo(t);
      b.onclick = () => registrar(t);
      man.appendChild(b);
    });
    $("#btn-bater")?.addEventListener("click", () => {
      const t = $("#btn-bater").dataset.tipo;
      if (t) registrar(t);
    });
  }

  async function registrar(tipo) {
    const st = $("#ponto-status");
    const iso = new Date().toISOString();
    try {
      const check = await sb(`funcionarios?id=eq.${session.id}&select=ativo&limit=1`);
      if (check && check.length && !check[0].ativo) { clearSess(); showLogin(); return; }
      await sb("registros_ponto", { method: "POST", body: JSON.stringify({ funcionario_id: session.id, tipo, data_hora: iso }) });
      setSbStatus(true);
      if (st) { st.textContent = `✓ ${labelTipo(tipo)} registrada`; st.className = "status ok"; }
      setTimeout(() => viewPonto(), 400);
    } catch (err) {
      if (isNetworkError(err) || (err.status && err.status >= 500)) {
        setSbStatus(false);
        const pend = loadPend();
        pend.push({ funcionario_id: session.id, tipo, data_hora: iso });
        savePend(pend);
        if ($("#sync-status")) $("#sync-status").textContent = `Sincronização: ${pend.length} pendência(s)`;
        if (st) { st.textContent = `Salvo localmente (pendente): ${labelTipo(tipo)}`; st.className = "status ok"; }
        setTimeout(() => viewPonto(), 400);
      } else if (st) {
        st.textContent = err.message || "Falha ao registrar batida.";
        st.className = "status err";
      }
    }
  }

  async function viewFuncs() {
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
          <table class="data"><thead><tr><th>Nome</th><th>Mat.</th><th>Status</th><th></th></tr></thead><tbody>
            ${cacheFunc.map((f) => `
              <tr>
                <td>${esc(f.nome)}${(f.is_admin || f.tipo_usuario === "administrador") ? ' <span class="badge badge-admin">Admin</span>' : ""}</td>
                <td>${esc(f.matricula)}</td>
                <td>${f.ativo ? '<span class="badge badge-ok">Ativo</span>' : '<span class="badge badge-off">Bloqueado</span>'}</td>
                <td class="actions">
                  <button class="btn btn-sec btn-sm" data-nav="func-edit" data-id="${f.id}">✏️ Editar</button>
                  <button class="btn btn-sm ${f.ativo ? "btn-danger" : "btn-ok"}" data-nav="func-toggle" data-id="${f.id}">${f.ativo ? "🚫 Bloquear" : "✅ Reativar"}</button>
                </td>
              </tr>`).join("")}
          </tbody></table>
        </div>
        <p class="note">${cacheFunc.length} funcionário(s) · Facial: use o app desktop</p>
      </div>
    `);
  }

  async function toggleFunc(id) {
    const f = cacheFunc.find((x) => x.id === id);
    if (!f || !confirm(`${f.ativo ? "Bloquear" : "Reativar"} ${f.nome}?`)) return;
    await sb(`funcionarios?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ ativo: !f.ativo }) });
    await logAdmin(f.ativo ? "Bloqueou funcionário" : "Reativou funcionário", `${f.nome} (mat. ${f.matricula})`, f);
    viewFuncs();
  }

  async function viewFuncForm(id) {
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    let f = null, hor = escala5x2();
    if (id) {
      const r = await sb(`funcionarios?id=eq.${id}&select=*&limit=1`);
      f = r?.[0];
      if (!f) { alert("Não encontrado"); return viewFuncs(); }
      hor = parseHor(f.horarios_semana);
    }
    if (!cacheFunc.length) await loadFuncs();
    setView(`
      <div class="card">
        <h2>${id ? "✏️ Editar" : "➕ Novo"} Funcionário</h2>
        <form id="form-func">
          <input type="hidden" id="f-id" value="${id || ""}" />
          <h3>Informações Gerais</h3>
          <label>Nome Completo</label><input id="f-nome" required value="${esc(f?.nome || "")}" />
          <div class="row">
            <div><label>Matrícula</label><input id="f-mat" required value="${esc(f?.matricula || "")}" /></div>
            <div><label>Senha ${id ? "(deixe em branco para manter)" : ""}</label><input id="f-senha" type="password" ${id ? "" : "required"} /></div>
          </div>
          <label>E-mail (comprovantes de batida)</label><input id="f-email" type="email" value="${esc(f?.email || "")}" />
          <label class="chk" style="margin-top:12px"><input type="checkbox" id="f-admin" ${f && (f.is_admin || f.tipo_usuario === "administrador") ? "checked" : ""} /> Este usuário é Administrador?</label>
          <label class="chk"><input type="checkbox" id="f-ativo" ${!f || f.ativo ? "checked" : ""} /> Funcionário ativo (desmarque para bloquear)</label>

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
              ${cacheFunc.filter((x) => x.id !== id).map((x) => `<option value="${x.id}">${esc(x.nome)} (${esc(x.matricula)})</option>`).join("")}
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
    $("#qf-5x2").onclick = () => { if (confirm("Aplicar 5x2 (substitui horários)?")) renderHorEditor(escala5x2()); };
    $("#qf-6x1").onclick = () => { if (confirm("Aplicar 6x1?")) renderHorEditor(escala6x1()); };
    $("#qf-copy-day").onclick = () => {
      const h = collectHor(), src = h.segunda;
      if (!src?.trabalha) return alert("Preencha a segunda primeiro.");
      if (!confirm("Copiar segunda para terça–sexta?")) return;
      ["terca", "quarta", "quinta", "sexta"].forEach((d) => { h[d] = { ...src }; });
      renderHorEditor(h);
    };
    $("#qf-copy-func").onclick = () => $("#copy-func-box").classList.toggle("hidden");
    $("#qf-copy-func-ok").onclick = async () => {
      const sid = $("#copy-func-sel").value;
      if (!sid) return;
      if (!confirm("Substituir horários pelos do funcionário selecionado?")) return;
      const rows = await sb(`funcionarios?id=eq.${sid}&select=horarios_semana&limit=1`);
      renderHorEditor(parseHor(rows?.[0]?.horarios_semana));
      $("#copy-func-box").classList.add("hidden");
    };
    $("#form-func").onsubmit = saveFunc;
  }

  function renderHorEditor(hor) {
    const box = $("#hor-box");
    if (!box) return;
    box.innerHTML = "";
    DIAS.forEach((d) => {
      const dia = hor[d] || diaDef(false);
      const div = document.createElement("div");
      div.className = "dia-card";
      div.dataset.dia = d;
      div.innerHTML = `
        <div class="head"><span class="name">${DIAS_L[d]}</span><label class="chk"><input type="checkbox" class="c-trab" ${dia.trabalha ? "checked" : ""} /> Trabalha</label></div>
        <div class="times">
          <div><label>Entrada</label><input type="time" class="h-ent" value="${dia.entrada || ""}" /></div>
          <div><label>Saída Alm.</label><input type="time" class="h-as" value="${dia.almoco_saida || dia.almoco_inicio || ""}" /></div>
          <div><label>Volta Alm.</label><input type="time" class="h-ar" value="${dia.almoco_retorno || dia.almoco_fim || ""}" /></div>
          <div><label>Saída</label><input type="time" class="h-sai" value="${dia.saida || ""}" /></div>
          <div><label>Saída 2º</label><input type="time" class="h-i2s" value="${dia.intervalo2_inicio || ""}" /></div>
          <div><label>Volta 2º</label><input type="time" class="h-i2r" value="${dia.intervalo2_fim || ""}" /></div>
        </div>`;
      box.appendChild(div);
    });
  }

  function collectHor() {
    const h = {};
    $$("#hor-box .dia-card").forEach((c) => {
      const d = c.dataset.dia;
      const as = c.querySelector(".h-as").value || null, ar = c.querySelector(".h-ar").value || null;
      h[d] = {
        trabalha: c.querySelector(".c-trab").checked,
        tem_almoco: !!(as && ar),
        entrada: c.querySelector(".h-ent").value || null,
        saida: c.querySelector(".h-sai").value || null,
        almoco_saida: as, almoco_retorno: ar, almoco_inicio: as, almoco_fim: ar,
        intervalo2_inicio: c.querySelector(".h-i2s").value || null,
        intervalo2_fim: c.querySelector(".h-i2r").value || null
      };
    });
    return h;
  }

  async function saveFunc(ev) {
    ev.preventDefault();
    const st = $("#f-status"), id = $("#f-id").value;
    const nome = $("#f-nome").value.trim(), matricula = $("#f-mat").value.trim(), senha = $("#f-senha").value;
    const email = $("#f-email").value.trim() || null, isAdmin = $("#f-admin").checked, ativo = $("#f-ativo").checked;
    const horarios = collectHor();
    if (!nome || !matricula) { st.textContent = "Nome e matrícula obrigatórios."; st.className = "status err"; return; }
    if (!id && !senha) { st.textContent = "Senha obrigatória no cadastro."; st.className = "status err"; return; }
    if (senha && senha.length < 6) { st.textContent = "A senha deve ter pelo menos 6 caracteres."; st.className = "status err"; return; }
    const ref = horarios.segunda || {};
    const payload = {
      nome, matricula, email, ativo,
      is_admin: isAdmin,
      tipo_usuario: isAdmin ? "administrador" : "funcionario",
      horarios_semana: JSON.stringify(horarios),
      horario_entrada: ref.entrada ? (ref.entrada.length === 5 ? ref.entrada + ":00" : ref.entrada) : null,
      horario_saida: ref.saida ? (ref.saida.length === 5 ? ref.saida + ":00" : ref.saida) : null
    };
    if (senha) payload.senha = await hashPwd(senha);
    try {
      if (id) {
        await sb(`funcionarios?id=eq.${id}`, { method: "PATCH", body: JSON.stringify(payload) });
        await logAdmin("Editou funcionário (web)", `${nome} (mat. ${matricula})`, { id, nome, matricula });
      } else {
        const ins = await sb("funcionarios", { method: "POST", body: JSON.stringify(payload) });
        const novo = Array.isArray(ins) ? ins[0] : ins;
        await logAdmin("Cadastrou funcionário (web)", `${nome} (mat. ${matricula})`, novo || { nome, matricula });
      }
      st.textContent = "Salvo com sucesso.";
      st.className = "status ok";
      setTimeout(() => viewFuncs(), 500);
    } catch (e) {
      st.textContent = e.message;
      st.className = "status err";
    }
  }

  function corTipoClass(tipo) {
    const t = String(tipo || "").toLowerCase();
    if (t === "entrada") return "tipo-entrada";
    if (t.includes("almoço_inicio") || t.includes("almoco_inicio")) return "tipo-saida-almoco";
    if (t.includes("almoço_fim") || t.includes("almoco_fim")) return "tipo-retorno-almoco";
    if (t === "saida" || t === "saída") return "tipo-saida";
    if (t.includes("extra")) return "tipo-extra";
    if (t.includes("intervalo2")) return "tipo-i2";
    return "tipo-outro";
  }

  async function viewRegistros() {
    if (!cacheFunc.length) await loadFuncs();
    const ymd = localYMD();
    setView(`
      <div class="card">
        <div class="toolbar"><button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button></div>
        <h2>Registros de ponto</h2>
        <p class="note" style="margin-top:0">Por padrão mostra só o dia de hoje. Use o calendário para outro dia ou limpe a data para ver todos.</p>
        <div class="filtros-reg">
          <div class="field"><label>Funcionário</label><select id="r-func"><option value="">Todos os funcionários</option>${cacheFunc.map((f) => `<option value="${f.id}">${esc(f.nome)} (Matr. ${esc(f.matricula)})</option>`).join("")}</select></div>
          <div class="field"><label>Data (AAAA-MM-DD)</label><div class="data-row"><input type="date" id="r-data" value="${ymd}" /><button type="button" class="btn btn-sec btn-sm" id="r-cal">Cal</button><button type="button" class="btn btn-danger btn-sm" id="r-limpar">Limpar</button></div></div>
          <div class="field"><label>Tipo</label><select id="r-tipo"><option value="">Todos</option>${TIPOS.map((t) => `<option value="${t}">${labelTipo(t)}</option>`).join("")}</select></div>
          <div class="field field-btn"><label>&nbsp;</label><button type="button" class="btn btn-acento" id="r-filtrar" style="margin-top:0;width:auto;min-width:100px">Filtrar</button></div>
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

  async function loadRegistros() {
    const st = $("#r-st"), lista = $("#r-lista"), resumo = $("#r-resumo");
    st.textContent = "";
    lista.innerHTML = `<p class="empty">Carregando…</p>`;
    try {
      const ymd = $("#r-data").value, fid = $("#r-func").value, tipoFiltro = $("#r-tipo").value;
      const params = ["order=data_hora.desc", "select=id,tipo,data_hora,funcionario_id,motivo", "limit=2000"];
      if (fid) params.push(`funcionario_id=eq.${encodeURIComponent(fid)}`);
      if (ymd) {
        const { start, end } = rangeDay(ymd);
        params.push(`data_hora=gte.${encodeURIComponent(start)}`, `data_hora=lte.${encodeURIComponent(end)}`);
      }
      let rows = await sb(`registros_ponto?${params.join("&")}`) || [];
      if (tipoFiltro) rows = rows.filter((r) => r.tipo === tipoFiltro);
      const map = Object.fromEntries(cacheFunc.map((f) => [f.id, f]));
      const funcsSet = new Set(rows.map((r) => r.funcionario_id));
      const contagem = {};
      rows.forEach((r) => { contagem[r.tipo] = (contagem[r.tipo] || 0) + 1; });
      const partesTipo = Object.keys(contagem).sort().map((t) => `${labelTipo(t)}: ${contagem[t]}`).join(" · ");
      resumo.innerHTML = `<strong>${rows.length} registro(s)</strong> · ${funcsSet.size} funcionário(s)${partesTipo ? " · " + partesTipo : ""}`;
      if (!rows.length) { lista.innerHTML = `<p class="empty">Nenhuma batida encontrada.</p>`; return; }
      const porFunc = {};
      rows.forEach((r) => { (porFunc[r.funcionario_id] = porFunc[r.funcionario_id] || []).push(r); });
      const ordemIds = Object.keys(porFunc).sort((a, b) => (map[a]?.nome || "").toLowerCase().localeCompare((map[b]?.nome || "").toLowerCase()));
      lista.innerHTML = ordemIds.map((id) => {
        const f = map[id], regs = porFunc[id].slice().sort((a, b) => new Date(a.data_hora) - new Date(b.data_hora));
        return `<div class="grupo-func"><div class="grupo-head">${esc(f?.nome || "Desconhecido")} · Matr. ${esc(f?.matricula || "—")} · ${regs.length} registro(s)</div>
          ${regs.map((r) => {
            const d = new Date(r.data_hora);
            return `<div class="reg-linha"><div class="reg-info"><span class="reg-data">${d.toLocaleDateString("pt-BR", { timeZone: TZ })}</span><span class="reg-hora">${fmtTime(r.data_hora)}</span><span class="reg-tipo ${corTipoClass(r.tipo)}">${labelTipo(r.tipo).toUpperCase()}</span></div><div class="reg-acoes"><button type="button" class="btn btn-danger btn-sm" data-corr="${r.id}">Corrigir</button><button type="button" class="btn btn-danger btn-sm" data-del="${r.id}">Excluir</button></div></div>`;
          }).join("")}
        </div>`;
      }).join("");
      $$("[data-del]", lista).forEach((b) => {
        b.onclick = async () => {
          if (!confirm("Excluir esta batida?")) return;
          try {
            await sb(`registros_ponto?id=eq.${b.dataset.del}`, { method: "DELETE", prefer: "return=minimal" });
            await logAdmin("Excluiu registro de ponto (web)", `id ${b.dataset.del}`);
            loadRegistros();
          } catch (e) { alert(e.message); }
        };
      });
      $$("[data-corr]", lista).forEach((b) => {
        const row = rows.find((x) => x.id === b.dataset.corr);
        b.onclick = () => corrigirBatida(b.dataset.corr, row);
      });
    } catch (e) {
      lista.innerHTML = "";
      resumo.textContent = "";
      st.textContent = e.message;
      st.className = "status err";
    }
  }

  function corrigirBatida(id, row) {
    if (!row) return alert("Registro não encontrado.");
    document.querySelectorAll(".modal-bg").forEach((el) => el.remove());
    const bg = document.createElement("div");
    bg.className = "modal-bg";
    const dt = new Date(row.data_hora);
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
    }).formatToParts(dt);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
    let hourPart = `${get("hour")}:${get("minute")}:${get("second")}`;
    if (hourPart.startsWith("24:")) hourPart = "00" + hourPart.slice(2);
    bg.innerHTML = `
      <div class="modal">
        <h2>CORREÇÃO DE BATIDA</h2>
        <p class="note">Motivo é obrigatório (auditoria).</p>
        <label>DATA (Brasília)</label><input type="date" id="c-data" value="${get("year")}-${get("month")}-${get("day")}" />
        <label>HORÁRIO (Brasília) HH:MM:SS</label><input type="time" id="c-hora" step="1" value="${hourPart}" />
        <label>TIPO DA BATIDA</label><select id="c-tipo">${TIPOS.map((t) => `<option value="${t}" ${t === row.tipo ? "selected" : ""}>${labelTipo(t)}</option>`).join("")}</select>
        <label>MOTIVO DA CORREÇÃO (OBRIGATÓRIO)</label><textarea id="c-motivo" rows="3"></textarea>
        <button type="button" class="btn btn-acento" id="c-salvar">Salvar correção</button>
        <button type="button" class="btn btn-sec" style="width:100%;margin-top:8px" id="c-cancel">Cancelar</button>
        <p class="status" id="c-st"></p>
      </div>`;
    document.body.appendChild(bg);
    bg.addEventListener("click", (ev) => { if (ev.target === bg) bg.remove(); });
    bg.querySelector("#c-cancel").onclick = () => bg.remove();
    bg.querySelector("#c-salvar").onclick = async () => {
      const st = bg.querySelector("#c-st"), motivo = bg.querySelector("#c-motivo").value.trim(), data = bg.querySelector("#c-data").value;
      let hora = bg.querySelector("#c-hora").value;
      if (!motivo) { st.textContent = "Motivo obrigatório."; st.className = "status err"; return; }
      if (!data || !hora) { st.textContent = "Informe data e horário."; st.className = "status err"; return; }
      if (hora.length === 5) hora += ":00";
      const tipoNovo = bg.querySelector("#c-tipo").value;
      const iso = new Date(`${data}T${hora}-03:00`).toISOString();
      try {
        await sb(`registros_ponto?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ tipo: tipoNovo, data_hora: iso, motivo }) });
        const func = cacheFunc.find((f) => f.id === row.funcionario_id);
        await logAdmin("Corrigiu registro de ponto (web)", `de '${row.tipo}' ${row.data_hora} → '${tipoNovo}' ${iso} · motivo: ${motivo}`, func);
        bg.remove();
        loadRegistros();
      } catch (e) {
        st.textContent = e.message;
        st.className = "status err";
      }
    };
  }

  async function viewPainelDia() {
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    await loadFuncs();
    const ativos = cacheFunc.filter((f) => f.ativo && !(f.is_admin && f.matricula === "admin"));
    const ymd = localYMD();
    const { start, end } = rangeDay(ymd);
    const bats = await sb(`registros_ponto?data_hora=gte.${encodeURIComponent(start)}&data_hora=lte.${encodeURIComponent(end)}&order=data_hora.asc&select=tipo,data_hora,funcionario_id`) || [];
    const byF = {};
    bats.forEach((b) => { (byF[b.funcionario_id] = byF[b.funcionario_id] || []).push(b); });
    const [yy, mm, dd] = ymd.split("-").map(Number);
    const isSab = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0)).getUTCDay() === 6;
    const cards = ativos.map((f) => {
      const fb = byF[f.id] || [], tipos = new Set(fb.map((x) => x.tipo));
      let st = "Aguardando entrada", cls = "st-warn";
      if (tipos.has("saida")) { st = "Jornada encerrada"; cls = "st-ok"; }
      else if (tipos.has("almoço_fim")) { st = "Trabalhando (pós-almoço)"; cls = "st-ok"; }
      else if (tipos.has("almoço_inicio")) { st = "No almoço"; cls = "st-warn"; }
      else if (tipos.has("entrada")) { st = "Trabalhando"; cls = "st-ok"; }
      else { st = "Sem batida"; cls = "st-err"; }
      return `<div class="painel-item"><div class="pn">${esc(f.nome)}</div><div class="pm">mat. ${esc(f.matricula)}${isSab ? " · Sábado=HE" : ""}</div><div class="pb">${fb.map((b) => `${labelTipo(b.tipo)} ${fmtTime(b.data_hora)}`).join("<br>") || "—"}</div><div class="st ${cls}">${st}</div></div>`;
    }).join("");
    setView(`<div class="card"><div class="toolbar"><button class="btn btn-sec btn-sm" data-nav="painel-dia">🔄 Atualizar</button><button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button></div><h2>📅 Painel do Dia</h2><p class="note">${fmtDate(new Date().toISOString())}</p><div class="painel-grid">${cards || '<p class="empty">Nenhum funcionário ativo.</p>'}</div></div>`);
  }

  async function viewFolha() {
    if (!cacheFunc.length) await loadFuncs();
    const n = new Date();
    setView(`
      <div class="card">
        <div class="toolbar"><button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button></div>
        <h2>🧾 Folha de Ponto Individual</h2>
        <p class="note">Relatório interno mensal com as marcações registradas.</p>
        <label>Funcionário</label><select id="folha-f"><option value="__ALL__">Todos os funcionários</option>${cacheFunc.map((f) => `<option value="${f.id}">${esc(f.nome)} (Matr: ${esc(f.matricula)})</option>`).join("")}</select>
        <div class="row">
          <div><label>Mês</label><select id="folha-m">${MESES_PT.map((m, i) => `<option value="${i + 1}" ${i === n.getMonth() ? "selected" : ""}>${m}</option>`).join("")}</select></div>
          <div><label>Ano</label><input type="number" id="folha-a" value="${n.getFullYear()}" /></div>
        </div>
        <label>Nome da empresa</label><input type="text" id="folha-emp" value="${esc(CFG.EMPRESA_NOME || "")}" />
        <label>CNPJ (opcional)</label><input type="text" id="folha-cnpj" value="${esc(CFG.EMPRESA_CNPJ || "")}" />
        <button class="btn btn-acento" id="folha-go">📄 Gerar Folha de Ponto</button>
        <p class="status" id="folha-st"></p>
        <div id="folha-out"></div>
      </div>
    `);
    $("#folha-go").onclick = gerarFolhaExcel;
  }

  function setSheetNumberFormat(ws, rowIndex, colIndex, fmt) {
    const addr = XLSX.utils.encode_cell({ r: rowIndex, c: colIndex });
    const cell = ws[addr];
    if (!cell || typeof cell.v !== "number") return;
    cell.t = "n";
    cell.z = fmt;
  }

  async function gerarFolhaExcel() {
    const st = $("#folha-st"), out = $("#folha-out");
    if (typeof XLSX === "undefined") {
      st.textContent = "Biblioteca Excel não carregou.";
      st.className = "status err";
      return;
    }
    const fid = $("#folha-f").value;
    const mes = +$("#folha-m").value;
    const ano = +$("#folha-a").value;
    const empresa = $("#folha-emp").value.trim();
    const cnpj = $("#folha-cnpj").value.trim();

    const funcs = fid === "__ALL__" ? [...cacheFunc] : cacheFunc.filter((f) => f.id === fid);
    if (!funcs.length) {
      st.textContent = "Nenhum funcionário selecionado.";
      st.className = "status err";
      return;
    }

    st.textContent = "Gerando planilha…";
    st.className = "status";

    try {
      const ultimo = new Date(ano, mes, 0).getDate();
      const off = tzOffsetMs();
      const startISO = new Date(Date.UTC(ano, mes - 1, 1, 0, 0, 0) - off).toISOString();
      const endExclusive = new Date(Date.UTC(ano, mes, 1, 0, 0, 0) - off).toISOString();

      const inList = funcs.map((f) => `"${String(f.id).replace(/"/g, "")}"`).join(",");
      const registros = await sb(
        `registros_ponto?funcionario_id=in.(${encodeURIComponent(inList)})&data_hora=gte.${encodeURIComponent(startISO)}&data_hora=lt.${encodeURIComponent(endExclusive)}&order=data_hora.asc&select=id,funcionario_id,tipo,data_hora&limit=5000`
      ) || [];

      const wb = XLSX.utils.book_new();
      const rotulosTipo = {
        entrada: "entrada", "almoço_inicio": "almoco_inicio", almoco_inicio: "almoco_inicio",
        "almoço_fim": "almoco_fim", almoco_fim: "almoco_fim", saida: "saida",
        retorno_extra: "retorno_extra", saida_extra: "saida_extra",
        intervalo2_inicio: "intervalo2_inicio", intervalo2_fim: "intervalo2_fim"
      };
      const emitidoEm = fmtDT(new Date().toISOString());

      for (const func of funcs) {
        const regs = registros.filter((r) => r.funcionario_id === func.id);
        const rows = [
          ["RELATÓRIO INTERNO DE MARCAÇÕES DE PONTO", "", "", "", "", "", "", "", ""],
          ["Empresa:", empresa, "", "", "CNPJ/CPF:", cnpj, "", "", ""],
          ["Funcionário:", func.nome || "", "", "", "Matrícula:", func.matricula || "", "", "", ""],
          ["Horário de trabalho:", resumoHorarioSemana(func), "", "", "", "", "", "", ""],
          ["Mês/Ano:", `${MESES_PT[mes - 1]}/${ano}`, "", "", "", "", "", "", ""],
          ["Dia", "Entrada", "Saída Almoço", "Retorno Almoço", "Saída", "Horas Normais", "Horas Extras", "Atraso Descontado", "Observação"]
        ];

        const porDia = {};
        for (const reg of regs) {
          const dt = new Date(reg.data_hora);
          const [yy, mm, dd] = localYMD(dt).split("-").map(Number);
          if (yy !== ano || mm !== mes) continue;
          const tipo = rotulosTipo[String(reg.tipo || "").trim().toLowerCase()];
          if (tipo) (porDia[dd] = porDia[dd] || []).push({ dt, tipo });
        }

        const firstDataRowIndex = rows.length;
        const timeFmtRows = [];
        let totalNormSec = 0, totalExtraSec = 0, totalAtrasoSec = 0;

        for (let dia = 1; dia <= ultimo; dia++) {
          const dataDoDia = new Date(ano, mes - 1, dia, 12, 0, 0);
          const status = statusEscalaDia(func, dataDoDia);
          const esperados = segundosEsperados(func, dataDoDia, status);
          const evs = (porDia[dia] || []).sort((a, b) => a.dt - b.dt);
          const porTipo = {};
          evs.forEach((e) => { (porTipo[e.tipo] = porTipo[e.tipo] || []).push(e.dt); });

          const isSabado = dataDoDia.getDay() === 6;
          let entrada = porTipo.entrada?.[0] || null;
          let ai = isSabado ? null : (porTipo.almoco_inicio?.[0] || null);
          let af = isSabado ? null : (porTipo.almoco_fim?.[0] || null);
          let saida = porTipo.saida ? porTipo.saida[porTipo.saida.length - 1] : null;

          if (isSabado) {
            if (!entrada && evs.length >= 1) entrada = evs[0].dt;
            if (!saida && evs.length >= 2) saida = evs[evs.length - 1].dt;
          }

          const hasAny = isSabado ? evs.length > 0 : !!(entrada || ai || af || saida);
          const isFolga = status === "folga" && !hasAny;

          let isComplete = false, trab = 0;
          const punchList = [entrada, ai, af, saida].filter(Boolean).map((d) => d.getTime());
          const allSamePunch = punchList.length >= 3 && new Set(punchList).size === 1;
          const lunchEqualsExit = ai && saida && ai.getTime() === saida.getTime();
          const hasInvalidSeq = allSamePunch || lunchEqualsExit;

          if (hasAny && !hasInvalidSeq) {
            if (isSabado) {
              if (entrada && saida && saida > entrada) { trab = (saida - entrada) / 1000; isComplete = true; }
            } else if (entrada && ai && af && saida && ai > entrada && af >= ai && saida > af) {
              trab = ((ai - entrada) + (saida - af)) / 1000;
              isComplete = true;
            }
          }

          let normVal = "", extraVal = "", atrasoVal = "", atrasoDescSec = 0;
          let obs = isFolga ? "Folga" : "";

          if (hasAny && !isComplete) {
            obs = "Incompleto";
          } else if (isComplete) {
            if (isSabado) {
              normVal = 0;
              extraVal = excelTimeFromSeconds(trab) ?? 0;
              atrasoVal = 0;
              totalExtraSec += trab;
            } else {
              const toSecSP = (dt) => dt
                ? dt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: TZ })
                    .split(":").map(Number).reduce((a, v, i) => a + v * [3600, 60, 1][i], 0)
                : null;
              const hDia = horarioEsperadoDia(func, dataDoDia);
              const entEspSec = parseHMToSec(hDia?.entrada);
              const saiEspSec = parseHMToSec(hDia?.saida);
              const entRealSec = toSecSP(entrada), saiRealSec = toSecSP(saida);

              // Intervalo de almoço esperado (padrão 1h = 3600s se não houver intervalo cadastrado)
              const aiEspSec = parseHMToSec(hDia?.almoco_saida || hDia?.almoco_inicio);
              const afEspSec = parseHMToSec(hDia?.almoco_retorno || hDia?.almoco_fim);
              const almocoEsperadoSec = (aiEspSec !== null && afEspSec !== null && afEspSec > aiEspSec)
                ? (afEspSec - aiEspSec)
                : 3600;
              const almocoRealSec = Math.max(0, (af - ai) / 1000);

              // Retorno antecipado do almoço: o tempo que faltou para completar o intervalo vira HE de almoço
              const heAlmoco = Math.max(0, almocoEsperadoSec - almocoRealSec);

              // Entrada: tolerância 5 min (300s) para atraso
              let atrasoEntSec = 0;
              if (entEspSec !== null && entRealSec !== null) {
                const dEnt = entRealSec - entEspSec;
                if (dEnt > 300) atrasoEntSec = dEnt;
              }

              // Saída: tolerância de 5 min (300s) para computar hora extra na saída
              const extraBruta = Math.max(0, trab - esperados);
              let heSaida = 0;
              if (saiEspSec !== null && saiRealSec !== null) {
                if (saiRealSec - saiEspSec > 300) heSaida = extraBruta;
              } else if (extraBruta > 300) {
                heSaida = extraBruta;
              }

              // Soma HE do almoço + HE da saída
              const segE = heAlmoco + heSaida;
              atrasoDescSec = atrasoEntSec;

              const esperadosAjustados = Math.max(0, esperados - atrasoDescSec);
              const segN = Math.max(0, Math.min(trab - segE, esperadosAjustados));

              normVal = excelTimeFromSeconds(segN) ?? 0;
              extraVal = excelTimeFromSeconds(segE) ?? 0;
              atrasoVal = excelTimeFromSeconds(atrasoDescSec) ?? 0;
              totalNormSec += segN;
              totalExtraSec += segE;
              totalAtrasoSec += atrasoDescSec;

              const notes = [];
              const heAlmocoMin = Math.round(heAlmoco / 60);
              const atrasoMin = Math.round(atrasoDescSec / 60);
              if (heAlmocoMin > 0) notes.push(`HE almoço +${heAlmocoMin}m`);
              if (atrasoMin > 0) notes.push(`Atraso -${atrasoMin}m`);
              if (notes.length) obs = obs ? `${obs} · ${notes.join(" · ")}` : notes.join(" · ");
            }
          }

          const rowIdx = rows.length;
          rows.push([
            `${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")} ${DIAS_ABREV[dataDoDia.getDay() === 0 ? 6 : dataDoDia.getDay() - 1]}`,
            entrada ? fmtHM(entrada) : "", ai ? fmtHM(ai) : "", af ? fmtHM(af) : "", saida ? fmtHM(saida) : "",
            normVal, extraVal, atrasoVal, obs
          ]);
          if (typeof normVal === "number" || typeof extraVal === "number" || typeof atrasoVal === "number") {
            timeFmtRows.push(rowIdx);
          }
          if (isFolga) rows.push(["", "", "", "", "", "", "", "", ""]);
        }

        const totalRowIdx = rows.length;
        const excelStart = firstDataRowIndex + 1;
        const excelEnd = totalRowIdx;
        rows.push([
          "", "", "", "", "TOTAL",
          { t: "n", f: `SUM(F${excelStart}:F${excelEnd})`, v: totalNormSec / 86400, z: "[h]:mm:ss" },
          { t: "n", f: `SUM(G${excelStart}:G${excelEnd})`, v: totalExtraSec / 86400, z: "[h]:mm:ss" },
          { t: "n", f: `SUM(H${excelStart}:H${excelEnd})`, v: totalAtrasoSec / 86400, z: "[h]:mm:ss" },
          ""
        ]);

        // Bloco de assinatura geral (Responsável em branco)
        const nomeFunc = func.nome || "Funcionário";
        const matFunc = func.matricula || "—";
        rows.push(["", "", "", "", "", "", "", "", ""]);
        const sigHeaderRow = rows.length;
        rows.push([
          "ASSINATURA GERAL DO PERÍODO", "", "", "",
          "Competência:", `${MESES_PT[mes - 1]}/${ano}`, "",
          "Emitido em:", emitidoEm
        ]);
        rows.push([
          "Responsável:", "", "", "",
          "Assinatura RH:", "___________________________", "",
          "Data:", "____/____/______"
        ]);
        rows.push([
          "Colaborador:", `${nomeFunc} (Mat. ${matFunc})`, "", "",
          "Assinatura:", "___________________________", "",
          "Data:", "____/____/______"
        ]);

        const ws = XLSX.utils.aoa_to_sheet(rows);
        timeFmtRows.forEach((r) => {
          setSheetNumberFormat(ws, r, 5, "[h]:mm:ss");
          setSheetNumberFormat(ws, r, 6, "[h]:mm:ss");
          setSheetNumberFormat(ws, r, 7, "[h]:mm:ss");
        });
        setSheetNumberFormat(ws, totalRowIdx, 5, "[h]:mm:ss");
        setSheetNumberFormat(ws, totalRowIdx, 6, "[h]:mm:ss");
        setSheetNumberFormat(ws, totalRowIdx, 7, "[h]:mm:ss");
        ws["!merges"] = ws["!merges"] || [];
        ws["!merges"].push({ s: { r: sigHeaderRow, c: 0 }, e: { r: sigHeaderRow, c: 3 } });
        ws["!cols"] = [
          { wch: 13 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 12 },
          { wch: 15 }, { wch: 15 }, { wch: 18 }, { wch: 28 }
        ];
        XLSX.utils.book_append_sheet(wb, ws, (func.nome || "Func").replace(/[/*?:\[\]]/g, " ").slice(0, 28) || "Aba");
      }

      const nomeArq = `Folha_Ponto_${String(mes).padStart(2, "0")}_${ano}.xlsx`;
      XLSX.writeFile(wb, nomeArq);
      out.innerHTML = `<p class="status ok">✓ Arquivo gerado: <strong>${esc(nomeArq)}</strong></p>`;
      st.textContent = "Download iniciado.";
      st.className = "status ok";
    } catch (e) {
      st.textContent = e.message;
      st.className = "status err";
    }
  }

  async function viewRanking() {
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    await loadFuncs();
    const n = new Date();
    const ano = n.getFullYear(), mes = n.getMonth() + 1;
    const off = tzOffsetMs();
    const startISO = new Date(Date.UTC(ano, mes - 1, 1, 0, 0, 0) - off).toISOString();
    const endISO = new Date(Date.UTC(ano, mes, 1, 0, 0, 0) - off).toISOString();
    const rows = await sb(`registros_ponto?data_hora=gte.${encodeURIComponent(startISO)}&data_hora=lt.${encodeURIComponent(endISO)}&select=funcionario_id`) || [];
    const cnt = {};
    rows.forEach((r) => { cnt[r.funcionario_id] = (cnt[r.funcionario_id] || 0) + 1; });
    const ranked = cacheFunc.filter((f) => f.ativo).map((f) => ({ ...f, bats: cnt[f.id] || 0 })).sort((a, b) => b.bats - a.bats);
    setView(`<div class="card"><div class="toolbar"><button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button></div><h2>🏆 Ranking de Funcionários</h2><div class="table-wrap"><table class="data"><thead><tr><th>#</th><th>Nome</th><th>Mat.</th><th>Batidas</th></tr></thead><tbody>${ranked.map((f, i) => `<tr><td>${i + 1}</td><td>${esc(f.nome)}</td><td>${esc(f.matricula)}</td><td>${f.bats}</td></tr>`).join("")}</tbody></table></div></div>`);
  }

  async function viewAuditoria() {
    setView(`<div class="card"><p class="status">Carregando…</p></div>`);
    const rows = await sb("logs_admin?order=criado_em.desc&limit=100&select=*") || [];
    setSbStatus(true);
    const html = rows.length
      ? rows.map((r) => {
          const meta = `${fmtDT(r.criado_em)} · ${esc(r.admin_nome || "-")} (${esc(r.admin_matricula || "")}) · ${esc(r.computador || "")}`;
          const func = r.funcionario_nome ? `\nFuncionário: ${esc(r.funcionario_nome)}` : "";
          return `<div class="log-item"><div class="when">${meta}</div><div class="acao">${esc(r.acao || "")}</div><div class="det">${esc(r.detalhes || "")}${func}</div></div>`;
        }).join("")
      : `<p class="empty">Nenhuma alteração registrada ainda.</p>`;
    setView(`<div class="card"><div class="toolbar"><button class="btn btn-sec btn-sm" data-nav="admin">Voltar ao Painel</button><button class="btn btn-sec btn-sm" data-nav="auditoria">Atualizar</button></div><h2>HISTÓRICO DE ALTERAÇÕES</h2>${html}</div>`);
  }

  function nav(route, id) {
    if (route === "sair-admin" || route === "logout") { clearSess(); showLogin(); return; }
    if (!session) { showLogin(); return; }
    currentRoute = route;
    const run = async () => {
      try {
        switch (route) {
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
          default: session.is_admin ? viewAdminMenu() : await viewPonto();
        }
      } catch (e) {
        setView(`<div class="card"><p class="status err">${esc(e.message)}</p><button class="btn btn-sec" data-nav="admin">Voltar</button></div>`);
      }
    };
    run();
  }

  function bind() {
    $("#form-login").onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = $("#btn-login"), st = $("#login-status");
      btn.disabled = true;
      st.textContent = "Entrando…";
      st.className = "status";
      try {
        const rows = await sb(`funcionarios?matricula=eq.${encodeURIComponent($("#login-matricula").value.trim())}&select=id,nome,matricula,senha,ativo,is_admin,tipo_usuario&limit=1`);
        const u = rows?.[0];
        if (!u) throw new Error("Matrícula não encontrada.");
        if (!u.ativo) throw new Error("Funcionário bloqueado / desligado.");
        if (!(await verifyPwd($("#login-senha").value, u.senha))) throw new Error("Senha incorreta.");
        delete u.senha;
        saveSess(u);
        $("#login-senha").value = "";
        try {
          await sb("logs_admin", {
            method: "POST",
            body: JSON.stringify({
              admin_id: u.id, admin_nome: u.nome, admin_matricula: u.matricula,
              admin_tipo_usuario: u.tipo_usuario,
              acao: session.is_admin ? "Login administrativo (web)" : "Login (web)",
              detalhes: "Sessão iniciada na versão web.", computador: "WEB"
            })
          });
        } catch (_) {}
        showApp();
        nav(session.is_admin ? "admin" : "ponto");
      } catch (e) {
        st.textContent = e.message;
        st.className = "status err";
      } finally {
        btn.disabled = false;
      }
    };
    $("#btn-logout").onclick = () => { clearSess(); showLogin(); };
    $("#btn-sobre")?.addEventListener("click", () => alert(`SistemaDePonto\nVersão: ${CFG.VERSAO}\nData: ${CFG.DATA_VERSAO}`));
    $("#btn-sync")?.addEventListener("click", syncPendencias);
    window.addEventListener("online", () => { updateNetStatus(); syncPendencias(); });
    window.addEventListener("offline", updateNetStatus);
  }

  async function boot() {
    $("#login-ver").textContent = `v${CFG.VERSAO} · ${CFG.DATA_VERSAO}`;
    bind();
    session = loadSess();
    if (session?.id) {
      try {
        const c = await sb(`funcionarios?id=eq.${session.id}&select=ativo,nome,matricula,is_admin,tipo_usuario&limit=1`);
        if (!c?.[0]?.ativo) { clearSess(); showLogin(); return; }
        saveSess({ ...session, ...c[0] });
        showApp();
        nav(session.is_admin ? "admin" : "ponto");
      } catch {
        showApp();
        setSbStatus(false);
        setView(`<div class="card"><p class="status err">Sem conexão com o Supabase.</p><button class="btn btn-sec" id="btn-retry">Tentar novamente</button></div>`);
        $("#btn-retry")?.addEventListener("click", boot);
      }
    } else showLogin();
  }
  document.addEventListener("DOMContentLoaded", boot);
})();