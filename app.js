// RPControl 2 · Exército de Solano
// Front-end estático (GitHub Pages) + Supabase (banco, login). Regras de acesso ficam no banco (supabase/schema.sql).
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm";

const VERSAO = "18";
const DOMINIO_USUARIO = "rc2-solano.com"; // login só com usuário (ex.: ADM) vira usuario@rc2-solano.com por baixo
const slug = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, ".").replace(/[^a-z0-9._-]/g, "");
const emailLogin = s => s.includes("@") ? s.toLowerCase() : slug(s) + "@" + DOMINIO_USUARIO;
const SETORES = ["Sul", "Norte", "Leste", "Centro"];
const HORAS = [11, 13, 15, 17, 19];
const PAT = ["Recruta", "Soldado", "Sargento", "1º Sargento", "Sargento Mor", "Tenente", "Capitão", "Major", "Coronel", "Major General", "Tenente General", "Coronel General", "General Adjunto", "Federal"];
const CARGO_NOME = { pendente: "Aguardando liberação", adm: "Administrador", defm: "DEFM", cmd: "Comando", tengen: "Tenente General", celgen: "Coronel General", adjunto: "General Adjunto", federal: "Federal" };
const ABAS_CARGO = { adm: ["defm", "setores", "mov", "sol", "geral"], defm: ["defm"], cmd: ["setores", "sol"], tengen: ["defm", "setores", "mov", "sol", "geral"], celgen: ["sol", "geral"], adjunto: ["sol", "geral"], federal: ["defm", "setores", "mov", "sol", "geral"] };
const NIV = { ini: "Iniciante", ava: "Avançado", set: "Setorizar", off: "OFF" };
const diasOff = d => d.off_desde ? dias(d.off_desde) : 0;
const TIPO = { farda: ["Subida de farda", "🎖️"], punicao: ["Punição", "⚠️"], ferias: ["Férias", "🏖️"] };
const FLUXO = { farda: ["ten", "adj"], punicao: ["ten", "cel"], ferias: ["ten", "cel", "adj"] };
const ETAPA = { ten: ["Tenente", "Com o Tenente", "tengen"], cel: ["Coronel", "Com o Coronel", "celgen"], adj: ["Adjunto", "Com o Adjunto", "adjunto"] };

/* ===== utilidades ===== */
const iso = d => { d = new Date(d); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const hoje = () => iso(new Date());
const add = (s, n) => { const [y, m, d] = s.split("-").map(Number); return iso(new Date(y, m - 1, d + n)); };
const fmt = s => { s = String(s).slice(0, 10); return s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4); };
const fmt5 = s => fmt(s).slice(0, 5);
const dias = s => { const p = x => { const [y, m, d] = String(x).slice(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d); }; return Math.max(0, Math.round((p(hoje()) - p(s)) / 864e5)); };
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const iniciais = q => String(q || "?").trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase();
const imgOk = s => typeof s === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
const avatar = (nome, foto, extra = "") => `<div class="av ${extra}">${imgOk(foto) ? `<img src="${foto}" alt="">` : esc(iniciais(nome))}</div>`;
const nomeLink = (alvo, nome) => `<button class="nm" data-pv="${esc(alvo)}">${esc(nome)}</button>`;

/* ===== Supabase ===== */
const CFG = window.RC_CONFIG || {};
const url = (String(CFG.SUPABASE_URL || "").trim().match(/^https?:\/\/[^\/\s]+/) || [""])[0];
const sb = url && CFG.SUPABASE_ANON_KEY ? createClient(url, String(CFG.SUPABASE_ANON_KEY).trim()) : null;

async function todos(q) { // busca em páginas de 1000
  const out = [];
  for (let de = 0; ; de += 1000) { const { data, error } = await q().range(de, de + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; }
  return out;
}

/* ===== estado ===== */
let EU = null;
let EU_REAL = null; // modo "Ver como" do ADM: EU vira o cargo simulado e EU_REAL guarda o ADM
const simular = (base, v) => ({ ...base, cargo: v.cargo, funcao: v.cargo === "cmd" ? v.funcao : null, setor: v.cargo === "cmd" ? v.setor : null, adm: false, bloqueado: false, qra: v.qra || base.qra, dc: v.qra ? (v.dc || "") : base.dc });
const rotuloVC = v => (v.qra ? v.qra + " · " : "") + (v.cargo === "cmd" ? `${v.funcao === "1CMD" ? "1º" : "2º"} Comando · Setor ${v.setor}` : CARGO_NOME[v.cargo]);
const D = { efetivos: [], defm: [], pres: [], sol: [], mov: [], contas: [], acessos: [], log: [], eu: {} };
const ui = { fase: "carregando", modo: "entrar", erroLogin: "", tab: "", setSub: "efetivos", setor: "Sul", hora: 19, data: hoje(), sel: {}, chave: "", sujo: false, defmF: "", movSel: {}, solF: "pend", solTipo: "", fDias: 1 };
const ehAdm = () => !!EU && (EU.adm || EU.cargo === "adm") && !EU.bloqueado;
const pode = k => { if (!EU || EU.bloqueado) return false; if (ehAdm()) return true; const a = D.acessos.find(x => x.cargo === EU.cargo); return !!(a && a.perms && a.perms[k]); };
const abas = () => EU ? ["defm", "setores", "mov", "sol", "geral"].filter(pode) : [];
const alto = () => pode("todos_setores");
const podeTirar = ef => !!ef && (pode("editar_efetivos") || (EU.cargo === "cmd" && EU.setor === ef.setor && !EU.bloqueado && pode("tirar_proprio")));
const marcaSetor = s => pode("presenca_todos") || (EU && EU.cargo === "cmd" && EU.setor === s && !EU.bloqueado);
const minhaEtapa = () => EU ? Object.keys(ETAPA).filter(k => ETAPA[k][2] === EU.cargo || EU.cargo === "federal" || ehAdm()) : [];
const cargoLinha = () => EU.cargo === "adm" ? "ADMINISTRADOR" : EU.cargo === "cmd" ? `${EU.funcao === "1CMD" ? "1º" : "2º"} COMANDO · SETOR ${String(EU.setor).toUpperCase()}` : (CARGO_NOME[EU.cargo] || "").toUpperCase() + (EU.adm ? " · ADM" : "");

async function carregar() {
  const { data: eu, error } = await sb.from("rc_contas").select("*").eq("user_id", (await sb.auth.getUser()).data.user.id).maybeSingle();
  if (error) throw error;
  EU = eu;
  if (ui.verComo && eu && (eu.adm || eu.cargo === "adm") && !eu.bloqueado) { EU_REAL = eu; EU = simular(eu, ui.verComo); } else { EU_REAL = null; ui.verComo = null; }
  if (!EU || EU.cargo === "pendente" || EU.bloqueado) return;
  const { data: ac } = await sb.from("rc_acessos").select("*"); D.acessos = ac || [];
  const { data: pf } = await sb.from("rc_perfis").select("foto,banner").eq("user_id", EU.user_id).maybeSingle(); D.eu = pf || {};
  const desde = add(hoje(), -14), ger = ui.ger || 0; // se algo for salvo durante a carga, não sobrescreve
  const poe = (k, r) => { if ((ui.ger || 0) === ger) D[k] = r; };
  const jobs = [
    todos(() => sb.from("rc_efetivos").select("*").eq("ativo", true).order("qra")).then(r => D.efetivos = r),
    todos(() => sb.from("rc_presencas").select("data,hora,setor,efetivo_id,status").gte("data", desde)).then(r => poe("pres", r)),
    todos(() => sb.from("rc_solicitacoes").select("*").order("criado_em", { ascending: false })).then(r => D.sol = r)
  ];
  if (pode("defm") || pode("mov")) jobs.push(todos(() => sb.from("rc_defm").select("*").order("qra")).then(r => poe("defm", r))); else D.defm = [];
  if (pode("mov") || pode("geral")) jobs.push(todos(() => sb.from("rc_movimentacoes").select("*").order("criado_em", { ascending: false })).then(r => D.mov = r));
  if (ehAdm()) jobs.push(todos(() => sb.from("rc_contas").select("*").order("criado_em")).then(r => D.contas = r));
  await Promise.all(jobs);
}
async function carregarDia() { // presenças de um dia fora da janela carregada
  if (ui.data >= add(hoje(), -14)) return;
  const { data } = await sb.from("rc_presencas").select("data,hora,setor,efetivo_id,status").eq("data", ui.data);
  D.pres = D.pres.filter(p => p.data !== ui.data).concat(data || []);
}

/* ===== cálculos ===== */
function status(id) { const de = add(hoje(), -6), t = hoje(); const n = D.pres.filter(p => p.efetivo_id === id && p.status === "p" && p.data >= de && p.data <= t).length; return n >= 3 ? ["ativo", "Ativo", n] : n >= 1 ? ["meio", "Meio ativo", n] : ["inativo", "Inativo", n]; }
function ferias(e) { const t = hoje(); return D.sol.find(s => s.tipo === "ferias" && s.status === "ok" && s.efetivo_id === e.id && t >= iso(s.criado_em) && t <= add(iso(s.criado_em), (s.dias || 1) - 1)); }
const fimFerias = s => add(iso(s.criado_em), (s.dias || 1) - 1);
const doSetor = s => D.efetivos.filter(e => e.setor === s);
function carregarSel() { const k = ui.data + "|" + ui.hora + "|" + ui.setor; if (ui.chave === k && ui.sujo) return; ui.chave = k; ui.sel = {}; D.pres.filter(p => p.data === ui.data && p.hora === ui.hora && p.setor === ui.setor).forEach(p => ui.sel[p.efetivo_id] = p.status); ui.sujo = false; }

/* ===== ícones ===== */
const I = { olho: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', editar: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', planilha: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16M10 3v18"/>',
  defm: '<path d="M12 3 3 7.5l9 4.5 9-4.5z"/><path d="M6 9.5V15c0 1.7 2.7 3 6 3s6-1.3 6-3V9.5"/><path d="M21 7.5V13"/>',
  setores: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/>',
  mov: '<path d="M4 8h13M13 4l4 4-4 4"/><path d="M20 16H7M11 12l-4 4 4 4"/>',
  sol: '<path d="M9 4h6l1 2h3v15H5V6h3z"/><path d="M9 12h6M9 16h4"/>',
  geral: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  sair: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>',
  rel: '<path d="M8 7h8M8 11h8M8 15h5"/><rect x="4" y="3" width="16" height="18" rx="2"/>',
  mais: '<path d="M12 5v14M5 12h14"/>'
};
const svg = n => `<svg viewBox="0 0 24 24">${I[n]}</svg>`;
const BRASAO = '<div class="brasao"><svg viewBox="0 0 24 24"><path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5z"/><path d="m12 7 1.5 3 3.3.5-2.4 2.3.6 3.2L12 14.5 9 16l.6-3.2-2.4-2.3 3.3-.5z"/></svg></div>';
const X = `<button class="x" data-fechar aria-label="Fechar"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;

/* ===== telas de acesso ===== */
function vLogin() {
  const c = ui.modo === "criar";
  return `<div class="login">${BRASAO}<h1>RPCONTROL</h1><div class="s">EXÉRCITO DE SOLANO</div>
  <div class="seg"><button class="${!c ? "on" : ""}" data-modo="entrar">Entrar</button><button class="${c ? "on" : ""}" data-modo="criar">Criar conta</button></div>
  <form class="card" id="fLogin">
  ${c ? `<label>E-mail</label><input id="lEmail" type="email" autocomplete="email" autocapitalize="none" placeholder="seu@email.com" required>` : `<label>Usuário ou e-mail</label><input id="lEmail" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Ex.: ADM ou seu@email.com" required>`}
  ${c ? `<label>QRA (nome no jogo)</label><input id="lQra" maxlength="40" placeholder="Ex.: SR ZEZO" required>
  <label>DC (Discord)</label><input id="lDc" autocapitalize="none" autocorrect="off" placeholder="Ex.: srzezo">` : ""}
  <label>Senha</label><input id="lSenha" type="password" autocomplete="${c ? "new-password" : "current-password"}" placeholder="${c ? "Mínimo 6 caracteres" : ""}" required>
  <button class="btn" type="submit">${c ? "Criar conta" : "Entrar"}</button><div class="err" id="lErr">${esc(ui.erroLogin)}</div>
  ${c ? `<div class="sub">Depois de criar, o ADM libera o seu acesso e define o seu cargo.</div>` : ""}</form></div>`;
}
const vPendente = () => `<div class="login">${BRASAO}<div class="card"><h2>Aguardando liberação</h2><p>Olá, <b>${esc(EU.qra)}</b>. Sua conta foi criada. O ADM precisa liberar o seu acesso e definir o seu cargo.</p><button class="btn" data-recarregar>Já fui liberado</button><button class="btn sec" data-sair>Sair</button></div></div>`;
const vBloqueado = () => `<div class="login">${BRASAO}<div class="card"><h2>Conta bloqueada</h2><p>A conta <b>${esc(EU ? EU.qra : "")}</b> foi bloqueada. Fale com o Administrador.</p><button class="btn sec" data-sair>Sair</button></div></div>`;
const vErro = () => `<div class="login">${BRASAO}<div class="card"><h2>Erro ao carregar</h2><p class="sub">${esc(ui.erro)}</p><p class="sub">Confira se o <b>supabase/schema.sql</b> foi rodado no Supabase.</p><button class="btn" data-recarregar>Tentar de novo</button><button class="btn sec" data-sair>Sair</button></div></div>`;
const vConfig = () => `<div class="login"><div class="card"><h2>Configuração</h2><p>Preencha o <b>config.js</b> com a URL e a chave publishable do Supabase.</p></div></div>`;

/* ===== estrutura ===== */
function header() {
  const pend = ehAdm() ? D.contas.filter(c => c.cargo === "pendente").length : 0;
  return `<header><div class="wrap top"><button class="me" data-perfil>${avatar(EU.qra, D.eu.foto)}<div style="min-width:0"><h1>${esc(EU.qra)}</h1><div class="c">${esc(cargoLinha())}</div><div class="u">Exército de Solano</div></div></button>
  ${ehAdm() ? `<button class="ico adm ${ui.tab === "admin" ? "on" : ""}" data-admin title="Administração"><svg viewBox="0 0 24 24"><path d="M12 3 4 6v6c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V6z"/><path d="M9.5 12.5 11 14l3.5-3.5"/></svg><span class="lbl">Administração</span>${pend ? `<span class="nb">${pend}</span>` : ""}</button>` : ""}
  <button class="ico sair" data-sair title="Sair">${svg("sair")}<span class="lbl">Sair</span></button></div></header>`;
}
function nav() {
  const A = abas(); if (A.length < 2) return `<nav class="vazio"></nav>`;
  const N = { defm: "DEFM", setores: EU.cargo === "cmd" ? "Meu setor" : "Setores", mov: "Movimentação", sol: "Solicitações", geral: "Geral" };
  const pend = D.sol.filter(s => s.status === "pend" && minhaEtapa().includes(s.etapa)).length;
  const C = { mov: "Movim.", sol: "Pedidos" };
  return `<nav><div class="in">${A.map(k => `<button class="${ui.tab === k ? "on" : ""}" data-tab="${k}">${svg(k)}<span class="nl${C[k] ? " longo" : ""}">${N[k]}</span>${C[k] ? `<span class="nc">${C[k]}</span>` : ""}${k === "sol" && pend && EU.cargo !== "cmd" ? `<span class="nb">${pend}</span>` : ""}</button>`).join("")}</div></nav>`;
}

/* ===== DEFM ===== */
function vDefm() {
  const auxs = D.defm.filter(d => !d.setorizado && d.auxiliar).sort((a, b) => a.qra.localeCompare(b.qra));
  const ativos = D.defm.filter(d => !d.setorizado && !d.auxiliar); const c = n => ativos.filter(d => d.nivel === n).length;
  const lista = ativos.filter(d => !ui.defmF || d.nivel === ui.defmF).sort((a, b) => "setavainioff".indexOf(a.nivel) - "setavainioff".indexOf(b.nivel) || (a.nivel === "off" ? diasOff(b) - diasOff(a) : 0) || a.qra.localeCompare(b.qra));
  let h = `<div class="lay"><div class="lay-a"><div class="card"><div class="hrow"><h2>DEFM · Efetivos em formação</h2><button class="btn sm" data-novodefm>${svg("mais")}Cadastrar</button></div>
  <div class="grid5">${[["", "Todos", ativos.length], ["ini", "Iniciante", c("ini")], ["ava", "Avançado", c("ava")], ["set", "Setorizar", c("set")], ["off", "OFF", c("off")]].map(([k, n, v]) => `<button class="chip ${k === "off" ? "chip-off" : ""} ${ui.defmF === k ? "on" : ""}" data-defmf="${k}"><b style="font-size:17px">${v}</b><small>${n}</small></button>`).join("")}</div></div>
  <div class="card"><div class="hrow"><h2>🎖️ Auxiliares da DEFM (${auxs.length})</h2></div>
  ${auxs.length ? auxs.map(d => `<div class="row clic" data-editdefmaux="${d.id}"><div class="who"><b>${esc(d.qra)}</b><span>Auxiliar${d.dc ? " · DC: " + esc(d.dc) : ""}${d.obs ? " · " + esc(d.obs) : ""}</span></div><span class="tag t-aux">AUX</span></div>`).join("") : `<div class="sub">Nenhum auxiliar. Marque "Auxiliar da DEFM" ao cadastrar ou editar alguém.</div>`}</div>
  <button class="btn sec" style="margin:0 0 12px" data-impdefm>${svg("planilha")}Importar planilha do Excel</button>
  ${ativos.length ? `<button class="btn dc" style="margin:0 0 12px" data-reldefm>${svg("rel")}Relatório do dia para o Discord</button>` : ""}</div><div class="lay-b"><div class="card"><h2 class="so-pc">${{ "": "Todos", ini: "Iniciante", ava: "Avançado", set: "Setorizar", off: "OFF" }[ui.defmF || ""]} (${lista.length})</h2><div class="grade">`;
  if (!lista.length) h += `<div class="sub vazia">${ativos.length ? "Nenhum efetivo neste filtro." : "Nenhum efetivo cadastrado. Toque em Cadastrar."}</div>`;
  lista.forEach(d => {
    h += `<div class="efc${d.nivel === "off" ? " efc-off" : ""}"><button class="efbtn" data-editdefm="${d.id}"><div class="who"><b>${esc(d.qra)}</b><span>${d.dc ? "DC: " + esc(d.dc) + " · " : ""}${dias(d.entrada)} dia${dias(d.entrada) === 1 ? "" : "s"} na DEFM${d.recrutado_por ? " · recrutado por " + esc(d.recrutado_por) : ""}</span>${d.obs ? `<span>${esc(d.obs)}</span>` : ""}</div></button>
    <div class="niv niv4">${["ini", "ava", "set", "off"].map(n => `<button class="${n} ${d.nivel === n ? "on" : ""}" data-niv="${d.id}|${n}">${NIV[n]}</button>`).join("")}</div>
    ${d.nivel === "set" ? `<div class="aviso">Pronto para setorizar · aguardando o Tenente</div>` : ""}${d.nivel === "off" ? `<div class="aviso aviso-off">OFF ${diasOff(d) ? `há ${diasOff(d)} dia${diasOff(d) > 1 ? "s" : ""}` : "desde hoje"} · sem entrar no RP</div>` : ""}</div>`;
  });
  return h + `</div></div></div></div>`;
}
/* ===== Importar planilha (Excel .xlsx ou .csv) — leitura feita aqui no navegador ===== */
async function lerZip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf); let e = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("Arquivo não é um Excel (.xlsx) válido");
  const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true); const arqs = {}; const td = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const met = v.getUint16(p + 10, true), tam = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    arqs[td.decode(u8.subarray(p + 46, p + 46 + nl))] = { met, tam, off }; p += 46 + nl + xl + cl;
  }
  return async nome => {
    const a = arqs[nome]; if (!a) return null;
    const ini = a.off + 30 + v.getUint16(a.off + 26, true) + v.getUint16(a.off + 28, true), dados = u8.subarray(ini, ini + a.tam);
    if (a.met === 0) return td.decode(dados);
    if (a.met !== 8) throw new Error("Compressão não suportada");
    return await new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
  };
}
async function lerXlsx(buf) {
  const ler = await lerZip(buf), xml = s => new DOMParser().parseFromString(s, "application/xml");
  const txt = (el, tag) => [...el.getElementsByTagName(tag)].map(t => t.textContent).join("");
  let caminho = "xl/worksheets/sheet1.xml";
  try { // primeira aba da pasta de trabalho
    const wb = xml(await ler("xl/workbook.xml")), rels = xml(await ler("xl/_rels/workbook.xml.rels"));
    const s1 = wb.getElementsByTagName("sheet")[0], rid = s1.getAttribute("r:id") || s1.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    const alvo = [...rels.getElementsByTagName("Relationship")].find(r => r.getAttribute("Id") === rid).getAttribute("Target");
    caminho = alvo.startsWith("/") ? alvo.slice(1) : "xl/" + alvo.replace(/^\.\//, "");
  } catch (er) { }
  const ss = await ler("xl/sharedStrings.xml"); const comp = ss ? [...xml(ss).getElementsByTagName("si")].map(si => txt(si, "t")) : [];
  const folha = await ler(caminho); if (!folha) throw new Error("Não achei a primeira aba da planilha");
  const col = r => { let n = 0; for (const ch of r.replace(/\d+/g, "")) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  return [...xml(folha).getElementsByTagName("row")].map(row => {
    const lin = [];
    [...row.getElementsByTagName("c")].forEach((c, i) => {
      const t = c.getAttribute("t"), vEl = c.getElementsByTagName("v")[0]; let val = vEl ? vEl.textContent : "";
      if (t === "s") val = comp[+val] ?? ""; else if (t === "inlineStr") val = txt(c, "t"); else if (t === "b") val = val === "1" ? "Sim" : "Não";
      else if (!t || t === "n") val = val === "" ? "" : Number(val);
      lin[c.getAttribute("r") ? col(c.getAttribute("r")) : i] = val;
    });
    return Array.from(lin, x => x ?? "");
  });
}
function lerCsv(texto) {
  texto = texto.replace(/^\uFEFF/, ""); const sep = (texto.split("\n")[0].match(/;/g) || []).length >= (texto.split("\n")[0].match(/,/g) || []).length ? ";" : ",";
  const linhas = []; let lin = [], cel = "", asp = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (asp) { if (ch === '"' && texto[i + 1] === '"') { cel += '"'; i++; } else if (ch === '"') asp = false; else cel += ch; }
    else if (ch === '"') asp = true; else if (ch === sep) { lin.push(cel); cel = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && texto[i + 1] === "\n") i++; lin.push(cel); linhas.push(lin); lin = []; cel = ""; }
    else cel += ch;
  }
  if (cel || lin.length) { lin.push(cel); linhas.push(lin); }
  return linhas;
}
const CAMPOS_PLAN = { qra: ["qra", "nome", "nick", "efetivo", "personagem", "nome do efetivo"], dc: ["dc", "discord", "id discord", "id do discord", "id", "user"], nivel: ["nivel", "fase", "etapa", "status"], entrada: ["entrada", "data", "data de entrada", "admissao", "data entrada"], recrutado_por: ["recrutado por", "recrutador", "recrutou", "instrutor", "responsavel"], obs: ["obs", "observacao", "observacoes", "anotacao", "anotacoes"] };
function dataPlan(v) {
  if (typeof v === "number" && v > 20000 && v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5); return d.toISOString().slice(0, 10); }
  const s = String(v || "").trim(); let m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/);
  if (m) { const a = m[3].length === 2 ? "20" + m[3] : m[3]; return `${a}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[0] : "";
}
function nivelPlan(v) { const s = slug(v); return !s ? "" : /^(set|pront)/.test(s) ? "set" : /^ava/.test(s) ? "ava" : /^ini/.test(s) ? "ini" : /^(off|inativ|ausen|sumid)/.test(s) ? "off" : ""; }
function montarPlan(linhas) {
  linhas = linhas.filter(l => l.some(c => String(c).trim() !== ""));
  if (!linhas.length) throw new Error("A planilha está vazia");
  const cab = linhas[0].map(c => slug(c).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim()); const mapa = {};
  Object.entries(CAMPOS_PLAN).forEach(([k, nomes]) => { const i = cab.findIndex((c, j) => nomes.includes(c) && !Object.values(mapa).includes(j)); if (i >= 0) mapa[k] = i; });
  let dados = linhas.slice(1);
  if (mapa.qra === undefined) { ["qra", "dc", "nivel", "entrada", "recrutado_por", "obs"].forEach((k, i) => mapa[k] = i); dados = linhas; } // sem cabeçalho: ordem do modelo
  const pega = (l, k) => mapa[k] === undefined ? "" : l[mapa[k]] ?? "";
  return { mapa, cabecalho: dados !== linhas, itens: dados.map(l => ({ qra: String(pega(l, "qra")).trim(), dc: String(pega(l, "dc")).trim(), nivel: nivelPlan(pega(l, "nivel")), entrada: dataPlan(pega(l, "entrada")), recrutado_por: String(pega(l, "recrutado_por")).trim(), obs: String(pega(l, "obs")).trim() })) };
}
function previaPlan() {
  const P = ui.plan, ja = new Set(), jaDc = new Set(); D.defm.forEach(d => { ja.add(slug(d.qra)); if (d.dc) jaDc.add(slug(d.dc)); });
  const novos = [], rep = [], sem = [];
  P.itens.forEach(it => { if (!it.qra) return sem.push(it); if (ja.has(slug(it.qra)) || (it.dc && jaDc.has(slug(it.dc)))) return rep.push(it); ja.add(slug(it.qra)); if (it.dc) jaDc.add(slug(it.dc)); novos.push(it); });
  P.novos = novos;
  const nomes = { qra: "QRA", dc: "DC", nivel: "Nível", entrada: "Entrada", recrutado_por: "Recrutado por", obs: "Obs" };
  const achou = Object.keys(nomes).filter(k => P.mapa[k] !== undefined);
  document.getElementById("sheet").innerHTML = `<div class="mh"><h2>Importar planilha</h2>${X}</div><div class="sub">${esc(P.arquivo)}</div>
  <div class="stats" style="margin-top:12px"><div class="stat s-gold"><b>${novos.length}</b><span>Novos</span></div><div class="stat"><b>${rep.length}</b><span>Repetidos</span></div><div class="stat"><b>${sem.length}</b><span>Sem QRA</span></div></div>
  <div class="sub" style="margin-top:10px">${P.cabecalho ? "Colunas reconhecidas: " + achou.map(k => nomes[k]).join(", ") : "Sem cabeçalho: li na ordem QRA, DC, Nível, Entrada, Recrutado por, Obs."}</div>
  ${P.mapa.nivel === undefined || novos.some(n => !n.nivel) ? `<label>Nível de quem não tem nível na planilha</label><div class="niv niv4">${[["ini", "Iniciante"], ["ava", "Avançado"], ["set", "Setorizar"], ["off", "OFF"]].map(([k, n]) => `<button class="${P.padrao === k ? "on" : ""}" data-planniv="${k}">${n}</button>`).join("")}</div>` : ""}
  ${novos.length ? `<label>Prévia</label><div class="plan-prev">${novos.slice(0, 8).map(n => `<div><b>${esc(n.qra)}</b><span>${[n.dc && "DC: " + esc(n.dc), NIV[n.nivel || P.padrao], n.entrada && fmt5(n.entrada), n.recrutado_por && "por " + esc(n.recrutado_por)].filter(Boolean).join(" · ")}</span></div>`).join("")}${novos.length > 8 ? `<div class="sub">+ ${novos.length - 8} efetivos</div>` : ""}</div>` : `<div class="sub" style="margin-top:12px;text-align:center">Nenhum efetivo novo para importar.</div>`}
  ${novos.length ? `<button class="btn" data-planok>Importar ${novos.length} efetivo${novos.length > 1 ? "s" : ""}</button>` : ""}<button class="btn sec" data-planarq>Escolher outro arquivo</button>`;
}
function baixarModeloPlan() {
  const csv = "\uFEFFQRA;DC;Nível;Entrada;Recrutado por;Obs\nJoão Silva;joaosilva;Iniciante;" + fmtBR(hoje()) + ";SR ZEZO;\nMaria Souza;mariasouza;Avançado;" + fmtBR(hoje()) + ";SR ZEZO;Já fez o curso\n";
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); a.download = "modelo-defm.csv"; document.body.appendChild(a); a.click(); a.remove();
}
const fmtBR = d => d.split("-").reverse().join("/");

function formDefm(id) {
  const d = id ? D.defm.find(x => x.id === id) : { qra: "", dc: "", entrada: hoje(), recrutado_por: "", obs: "", auxiliar: false };
  ui.dAux = !!d.auxiliar;
  modal(`<div class="mh"><h2>${id ? "Editar efetivo" : "Cadastrar efetivo"}</h2>${X}</div>
  <label>QRA</label><input id="dQra" value="${esc(d.qra)}" maxlength="60"><label>DC</label><input id="dDc" value="${esc(d.dc)}" autocapitalize="none">
  <label>Data de entrada</label><input id="dEnt" type="date" value="${String(d.entrada).slice(0, 10)}" style="text-align:center">
  <label>Observação</label><input id="dObs" value="${esc(d.obs)}">
  <button class="tgl ${ui.dAux ? "on" : ""}" data-daux style="margin-top:10px"><span class="sw"></span><span><b>Auxiliar da DEFM</b><small>Faz parte da equipe que ajuda na formação. Fica separado dos recrutas.</small></span></button>
  <button class="btn" data-salvardefm="${id || ""}">${id ? "Salvar" : "Cadastrar"}</button>${id ? `<button class="btn sec" data-apagardefm="${id}">Apagar</button>` : ""}`);
}

/* ===== SETORES ===== */
function vSetores() {
  if (EU.cargo === "cmd") ui.setor = EU.setor;
  let h = `<div class="topo-pc"><div class="seg"><button class="${ui.setSub === "efetivos" ? "on" : ""}" data-ssub="efetivos">Efetivos</button><button class="${ui.setSub === "presenca" ? "on" : ""}" data-ssub="presenca">Lista de presença</button></div>`;
  h += EU.cargo === "cmd" ? `<div class="card" style="padding:12px 15px"><div class="sub">Você é responsável pelo</div><b style="color:var(--acc2);letter-spacing:1px">SETOR ${esc(EU.setor).toUpperCase()}</b> <span class="sub">· ${doSetor(EU.setor).length} efetivos</span></div>`
    : `<div class="card" style="padding:10px"><div class="grid4">${SETORES.map(s => `<button class="chip ${ui.setor === s ? "on" : ""}" data-setor="${s}">${s}<small>${doSetor(s).length} efetivos</small></button>`).join("")}</div></div>`;
  h += `</div>`;
  return h + (ui.setSub === "presenca" ? vPresenca() : vEfetivos());
}
function vEfetivos() {
  const l = doSetor(ui.setor); const sem = l.filter(e => !ferias(e)); const st = sem.map(e => status(e.id)[0]); const c = k => st.filter(s => s === k).length; const nf = l.length - sem.length;
  const ord = { "1CMD": 0, "2CMD": 1, "1AUX": 2, "2AUX": 3 };
  let h = `<div class="lay"><div class="lay-a"><div class="card"><h2>Setor ${esc(ui.setor)} · atividade (7 dias)</h2><div class="stats"><div class="stat s-ok"><b>${c("ativo")}</b><span>Ativos</span></div><div class="stat s-warn"><b>${c("meio")}</b><span>Meio ativos</span></div><div class="stat s-bad"><b>${c("inativo")}</b><span>Inativos</span></div></div>
  <div class="leg"><span><i style="background:#5fbf7a"></i>3+ presenças</span><span><i style="background:#d9b44a"></i>1 a 2</span><span><i style="background:#d9705f"></i>nenhuma</span>${nf ? `<span><i style="background:#5b9cf0"></i>${nf} de férias</span>` : ""}</div></div></div><div class="lay-b"><div class="card"><div class="hrow"><h2>Efetivos (${l.length})</h2>${pode("editar_efetivos") ? `<button class="btn sm" data-novoef>${svg("mais")}Efetivo</button>` : ""}</div>${pode("editar_efetivos") && l.length ? `<div class="sub" style="margin:-6px 0 4px"><span class="so-cel">Toque</span><span class="so-pc">Clique</span> em um efetivo para ver o perfil e editar.</div>` : ""}`;
  if (!l.length) h += `<div class="sub" style="text-align:center;padding:14px">Nenhum efetivo neste setor.</div>`;
  const grupoDe = e => ["1CMD", "2CMD"].includes(e.funcao) ? "cmd" : ["1AUX", "2AUX"].includes(e.funcao) ? "aux" : "ef";
  const nG = g => l.filter(e => grupoDe(e) === g).length, tituloG = { cmd: "🎖️ Comandos", aux: "🎖️ Auxiliares", ef: "Efetivos" }; let gAnt = null;
  l.slice().sort((a, b) => (ord[a.funcao] ?? 9) - (ord[b.funcao] ?? 9) || b.patente - a.patente || a.qra.localeCompare(b.qra)).forEach(e => {
    const s = status(e.id), fe = ferias(e), g = grupoDe(e);
    if (g !== gAnt) { h += `<div class="grp">${tituloG[g]} <span>${nG(g)}</span></div>`; gAnt = g; }
    h += `<div class="row clic" data-pvlinha="e:${e.id}">${fe ? `<span class="tag t-ferias">Férias</span>` : `<span class="tag t-${s[0]}">${s[1]}</span>`}<div class="who"><b>${esc(e.qra)}</b><span>${PAT[e.patente] || ""} · ${fe ? `de férias até ${fmt5(fimFerias(fe))}` : `${s[2]} presença${s[2] === 1 ? "" : "s"}`}${e.dc ? " · DC: " + esc(e.dc) : ""}</span></div>${e.funcao ? `<span class="fun">${e.funcao.replace(/(\d)(\w+)/, "$1 $2")}</span>` : ""}</div>`;
  });
  return h + `</div></div></div>`;
}
function vPresenca() {
  carregarSel();
  const ordF = { "1CMD": 0, "2CMD": 1, "1AUX": 2, "2AUX": 3 };
  const l = doSetor(ui.setor).slice().sort((a, b) => (ordF[a.funcao] ?? 9) - (ordF[b.funcao] ?? 9) || b.patente - a.patente || a.qra.localeCompare(b.qra));
  const feitos = new Set(D.pres.filter(p => p.data === ui.data && p.setor === ui.setor).map(p => p.hora));
  const n = v => Object.values(ui.sel).filter(x => x === v).length;
  const rel = cls => `<button class="btn dc ${cls}" style="margin:0 0 12px" data-relpres>${svg("rel")}Relatório de presença para o Discord</button>`;
  let h = `<div class="lay"><div class="lay-a"><div class="card"><h2>Roubo do Arsenal</h2><label style="margin-top:0">Data</label><input type="date" id="pData" value="${ui.data}" max="${hoje()}" style="text-align:center;font-weight:600">
  <label>Evento</label><div class="grid5">${HORAS.map(x => `<button class="chip ${ui.hora === x ? "on" : ""}" data-hora="${x}">${x}h${feitos.has(x) ? '<i class="dot"></i>' : ""}</button>`).join("")}</div>
  <div class="sub" style="margin-top:8px"><span class="dot" style="position:static;display:inline-block;margin-right:5px"></span>evento com lista já salva</div></div>
  ${rel("so-pc")}</div><div class="lay-b"><div class="card"><div class="hrow"><h2>Setor ${esc(ui.setor)} · ${ui.hora}h</h2>${l.length ? `<button class="btn sm sec" data-todos>Todos presentes</button>` : ""}</div>`;
  if (!l.length) h += `<div class="sub" style="text-align:center;padding:14px">Nenhum efetivo neste setor.</div>`;
  let grpAnt = null; const grupo = e => ["1CMD", "2CMD"].includes(e.funcao) ? "🎖️ Comandos" : ["1AUX", "2AUX"].includes(e.funcao) ? "🎖️ Auxiliares" : "Efetivos";
  const funTxt = e => ({ "1CMD": "1° CMD · ", "2CMD": "2° CMD · ", "1AUX": "1° AUX · ", "2AUX": "2° AUX · " }[e.funcao] || "");
  l.forEach(e => {
    const v = ui.sel[e.id] || "", fe = ferias(e), g = grupo(e);
    if (g !== grpAnt) { h += `<div class="grp">${g}</div>`; grpAnt = g; }
    if (fe) { h += `<div class="row"><div class="who"><b>${nomeLink("e:" + e.id, e.qra)}</b><span>${funTxt(e)}De férias até ${fmt5(fimFerias(fe))}</span></div><span class="tag t-ferias" style="width:140px;padding:11px 0">Férias</span></div>`; return; }
    h += `<div class="row"><div class="who"><b>${nomeLink("e:" + e.id, e.qra)}</b><span>${funTxt(e)}${v === "p" ? "Presente" : v === "j" ? "Justificado" : v === "o" ? "Off" : "Não marcado"}</span></div>
    <div class="pres"><button class="p ${v === "p" ? "on" : ""}" data-pr="${e.id}|p">P</button><button class="j ${v === "j" ? "on" : ""}" data-pr="${e.id}|j">J</button><button class="o ${v === "o" ? "on" : ""}" data-pr="${e.id}|o">OFF</button></div></div>`;
  });
  h += `<div class="leg"><span><i style="background:#5fbf7a"></i>P · presente</span><span><i style="background:#d9b44a"></i>J · justificado</span><span><i style="background:#d9705f"></i>OFF · ausente</span></div></div>${rel("so-cel")}</div></div>
  <div class="acao"><div class="in"><div class="info"><small>${fmt5(ui.data)} · ${ui.hora}h · Setor ${esc(ui.setor)}</small><b><span style="color:var(--okt)">${n("p")} P</span> · <span style="color:#f0cf6a">${n("j")} J</span> · <span style="color:#f09a8c">${n("o")} OFF</span></b></div>${marcaSetor(ui.setor) ? `<button class="btn" data-salvarpres ${ui.sujo ? "" : 'style="opacity:.35"'}>Salvar</button>` : `<span class="sub" style="max-width:110px">Só leitura</span>`}</div></div>`;
  return h;
}

/* ===== MOVIMENTAÇÃO ===== */
function vMov() {
  const fila = D.defm.filter(d => d.nivel === "set" && !d.setorizado); const cnt = s => doSetor(s).length; const min = Math.min(...SETORES.map(cnt));
  let h = `<div class="lay"><div class="lay-a"><div class="card"><h2>Prontos para setorizar (${fila.length})</h2>`;
  if (!fila.length) h += `<div class="sub" style="text-align:center;padding:14px">Ninguém aguardando. Quando a DEFM marcar "Setorizar", aparece aqui.</div>`;
  fila.forEach(d => {
    const sel = ui.movSel[d.id] || "";
    h += `<div class="efc"><div class="who"><b>${esc(d.qra)}</b><span>${d.dc ? "DC: " + esc(d.dc) + " · " : ""}${dias(d.entrada)} dia${dias(d.entrada) === 1 ? "" : "s"} na DEFM${d.obs ? " · " + esc(d.obs) : ""}</span></div>
    <label>Enviar para o setor</label><div class="grid4">${SETORES.map(s => `<button class="chip ${sel === s ? "on" : ""}" data-movsel="${d.id}|${s}" style="${cnt(s) === min && sel !== s ? "border-color:#7f9a4f" : ""}">${s}<small style="${cnt(s) === min ? "color:#a9c46a" : ""}">${cnt(s)} efetivos</small></button>`).join("")}</div>
    ${pode("setorizar") ? `<button class="btn" data-setorizar="${d.id}" ${sel ? "" : 'style="opacity:.35"'}>${sel ? "Enviar para o Setor " + sel : "Escolha o setor"}</button>` : ""}</div>`;
  });
  h += `</div><div class="card"><h2>Transferência entre setores</h2><div class="sub">Escolha um efetivo e o novo setor. Fica registrado no histórico.</div>${pode("setorizar") ? `<button class="btn sec" data-transf>Nova transferência</button>` : `<div class="sub" style="margin-top:8px">Seu cargo não pode transferir.</div>`}</div></div>
  <div class="lay-b"><div class="card"><h2>Histórico de movimentações</h2>`;
  if (!D.mov.length) h += `<div class="sub" style="text-align:center;padding:14px">Nenhuma movimentação ainda.</div>`;
  D.mov.slice(0, 60).forEach(m => h += movLinha(m));
  return h + `</div></div></div>`;
}
const movLinha = m => `<div class="mv${m.tipo === "saida" ? " mv-saida" : ""}"><div class="ic">${m.tipo === "setor" ? "🎖️" : m.tipo === "farda" ? "⬆️" : m.tipo === "saida" ? "🚪" : "↔"}</div><div class="who"><b>${nomeLink("n:" + m.efetivo_nome, m.efetivo_nome)}</b><span>${m.tipo === "farda" ? `${PAT[+m.de] || m.de} → ${PAT[+m.para] || m.para}` : m.tipo === "saida" ? `Saiu do Setor ${esc(m.de)}` : `${esc(m.de)} → ${esc(m.para)}`} · ${fmt(m.criado_em)} · por ${nomeLink("n:" + m.por_nome, m.por_nome)}${m.motivo ? " · " + esc(m.motivo) : ""}</span></div></div>`;

function formEf(id) {
  const e = id ? D.efetivos.find(x => x.id === id) : { qra: "", dc: "", patente: 0, funcao: null, setor: ui.setor };
  ui.efFun = e.funcao || "";
  modal(`<div class="mh"><h2>${id ? "Editar efetivo" : "Novo efetivo · Setor " + esc(ui.setor)}</h2>${X}</div>
  <label>QRA</label><input id="eQra" value="${esc(e.qra)}" maxlength="60"><label>DC</label><input id="eDc" value="${esc(e.dc)}" autocapitalize="none">
  <label>Patente</label><select id="ePat">${PAT.map((p, i) => `<option value="${i}" ${i === e.patente ? "selected" : ""}>${p}</option>`).join("")}</select>
  <label>Função no setor</label><div class="chips">${[["", "Nenhuma"], ["1CMD", "1º Comando"], ["2CMD", "2º Comando"], ["1AUX", "1º Auxiliar"], ["2AUX", "2º Auxiliar"]].map(([k, n]) => `<button class="chip ${ui.efFun === k ? "on" : ""}" data-efun="${k}">${n}</button>`).join("")}</div>
  ${id ? `<div class="sub" style="margin-top:10px">Para mudar de setor, use Movimentação › Nova transferência.</div>` : ""}
  <button class="btn" data-salvaref="${id || ""}">${id ? "Salvar" : "Cadastrar"}</button>${id ? `<button class="btn sec perigo" data-tirar="${id}">Tirar do setor</button>` : ""}`);
}

/* ===== SOLICITAÇÕES ===== */
function solCard(s) {
  const [tn, ic] = TIPO[s.tipo];
  const stt = s.status === "pend" ? ["pend", ETAPA[s.etapa][1]] : s.status === "ok" ? ["ok", "Aprovada"] : ["rec", "Recusada"];
  const passos = [["Comando", s.pedido_nome, "pediu"], ...(s.trilha || [])];
  const prox = FLUXO[s.tipo][FLUXO[s.tipo].indexOf(s.etapa) + 1];
  const minha = s.status === "pend" && minhaEtapa().includes(s.etapa) && EU.cargo !== "cmd";
  return `<div class="sol"><div class="t"><span style="font-size:16px">${ic}</span><span class="tp">${tn}</span><span class="st st-${stt[0]}">${stt[1]}</span></div>
  <div class="d"><b>${nomeLink(s.efetivo_id ? "e:" + s.efetivo_id : "n:" + s.efetivo_nome, s.efetivo_nome)}</b> · Setor ${esc(s.setor)}${s.tipo === "farda" ? ` · ${PAT[s.de_patente]} → <b style="color:var(--acc2)">${PAT[s.para_patente]}</b>` : ""}${s.tipo === "ferias" ? ` · <b style="color:var(--acc2)">${s.dias} dia${s.dias > 1 ? "s" : ""}</b> <span class="m">(${fmt5(iso(s.criado_em))} a ${fmt5(fimFerias(s))})</span>` : ""}</div>
  ${s.motivo ? `<div class="m">Motivo: ${esc(s.motivo)}</div>` : ""}<div class="m">Pedido por ${nomeLink("n:" + s.pedido_nome, s.pedido_nome)} · ${fmt(s.criado_em)}</div>
  <div class="trilha">${passos.map(p => `<span class="pas ${p[2] === "recusou" ? "no" : p[2] === "aprovou" ? "ok" : ""}"><b>${esc(p[0])}</b> ${esc(p[2])}</span>`).join("<i>›</i>")}${s.status === "pend" ? `<i>›</i><span class="pas agora"><b>${ETAPA[s.etapa][0]}</b> analisando</span>` : ""}</div>
  ${minha ? `<div class="duo"><button class="btn no" data-resp="${s.id}|rec">Recusar</button><button class="btn ok" data-resp="${s.id}|${prox ? "fwd" : "ok"}">${prox ? "Repassar ao " + ETAPA[prox][0] : "Aprovar"}</button></div>` : ""}</div>`;
}
function vSol() {
  if (EU.cargo === "cmd") {
    const minhas = D.sol.filter(s => s.setor === EU.setor);
    let h = `<div class="lay"><div class="lay-a"><div class="card"><h2>Nova solicitação</h2><div class="sub">Cada tipo segue o seu caminho até a decisão final.</div>
    ${Object.entries(TIPO).map(([k, [n, ic]]) => `<button class="opt" data-novasol="${k}"><span class="oi">${ic}</span><span><b>${n}</b><span>${k === "farda" ? "Efetivo e nova patente · Tenente › Adjunto" : k === "punicao" ? "Efetivo e motivo · Tenente › Coronel" : "Efetivo, período e motivo · Tenente › Coronel › Adjunto"}</span></span></button>`).join("")}</div>
    </div><div class="lay-b"><div class="card"><h2>Solicitações do setor (${minhas.length})</h2>`;
    if (!minhas.length) h += `<div class="sub vazia">Nenhuma solicitação ainda.</div>`;
    minhas.forEach(s => h += solCard(s));
    return h + `</div></div></div>`;
  }
  const comigo = s => s.status === "pend" && minhaEtapa().includes(s.etapa);
  const lista = D.sol.filter(s => (ui.solF === "pend" ? comigo(s) : !comigo(s)) && (!ui.solTipo || s.tipo === ui.solTipo));
  let h = `<div class="topo-pc"><div class="seg"><button class="${ui.solF === "pend" ? "on" : ""}" data-solf="pend">Comigo (${D.sol.filter(comigo).length})</button><button class="${ui.solF === "todas" ? "on" : ""}" data-solf="todas">Acompanhar</button></div>
  <div class="card" style="padding:10px"><div class="grid4">${[["", "Todas"], ["farda", "Farda"], ["punicao", "Punição"], ["ferias", "Férias"]].map(([k, n]) => `<button class="chip ${ui.solTipo === k ? "on" : ""}" data-soltipo="${k}">${n}</button>`).join("")}</div></div></div><div class="card"><div class="grade">`;
  if (!lista.length) h += `<div class="sub vazia">Nenhuma solicitação aqui.</div>`;
  lista.forEach(s => h += solCard(s));
  return h + `</div></div>`;
}
function formSol(tipo) {
  const [tn, ic] = TIPO[tipo]; const l = doSetor(EU.setor).slice().sort((a, b) => a.qra.localeCompare(b.qra));
  if (!l.length) return toast("Nenhum efetivo no seu setor");
  ui.fDias = 1;
  modal(`<div class="mh"><h2>${ic} ${tn}</h2>${X}</div>
  <label>Efetivo</label><select id="fEf">${l.map(e => `<option value="${e.id}">${esc(e.qra)} · ${PAT[e.patente]}</option>`).join("")}</select>
  ${tipo === "farda" ? `<label>Nova patente</label><select id="fPat"></select>` : ""}
  ${tipo === "ferias" ? `<label>Período</label><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">${[1, 3, 7].map(n => `<button class="chip ${n === 1 ? "on" : ""}" data-fdias="${n}" style="min-height:46px">${n} dia${n > 1 ? "s" : ""}</button>`).join("")}</div>` : ""}
  <label>${tipo === "farda" ? "Justificativa (opcional)" : tipo === "punicao" ? "Motivo da punição" : "Motivo das férias"}</label><textarea id="fMot" style="min-height:90px" maxlength="400"></textarea>
  <button class="btn" data-enviarsol="${tipo}">Enviar solicitação</button>`);
  if (tipo === "farda") { const upd = () => { const e = D.efetivos.find(x => x.id === document.getElementById("fEf").value); document.getElementById("fPat").innerHTML = PAT.map((p, i) => i > e.patente && i <= 9 ? `<option value="${i}">${p}</option>` : "").join(""); }; document.getElementById("fEf").onchange = upd; upd(); }
}

/* ===== GERAL ===== */
function vGeral() {
  const sem = D.efetivos.filter(e => !ferias(e)); const st = sem.map(e => status(e.id)[0]); const c = k => st.filter(s => s === k).length;
  const emDefm = D.defm.filter(d => !d.setorizado && !d.auxiliar), auxDefm = D.defm.filter(d => !d.setorizado && d.auxiliar).length;
  const eCmd = e => ["1CMD", "2CMD"].includes(e.funcao), eAux = e => ["1AUX", "2AUX"].includes(e.funcao);
  const nCmd = D.efetivos.filter(eCmd).length, nAux = D.efetivos.filter(eAux).length, nEf = D.efetivos.length - nCmd - nAux;
  let h = `<div class="lay"><div class="lay-a"><div class="card"><h2>Exército de Solano · visão geral</h2><div class="stats"><div class="stat s-gold"><b>${nEf}</b><span>Efetivos nos setores</span></div><div class="stat s-gold"><b>${emDefm.length}</b><span>Na DEFM</span></div><div class="stat s-warn"><b>${emDefm.filter(d => d.nivel === "set").length}</b><span>Aguardando setor</span></div></div>
  <div class="stats" style="margin-top:6px"><div class="stat s-ok"><b>${c("ativo")}</b><span>Ativos</span></div><div class="stat s-warn"><b>${c("meio")}</b><span>Meio ativos</span></div><div class="stat s-bad"><b>${c("inativo")}</b><span>Inativos</span></div></div></div>
  <div class="card"><h2>Comando e auxiliares</h2><div class="stats"><div class="stat s-gold"><b>${nCmd}</b><span>Comandos</span></div><div class="stat s-gold"><b>${nAux}</b><span>Auxiliares dos setores</span></div><div class="stat s-gold"><b>${auxDefm}</b><span>Auxiliares da DEFM</span></div></div>
  <div class="tab-ca"><div class="th"><span>Setor</span><span>CMD</span><span>AUX</span><span>Efetivos</span></div>${SETORES.map(s => { const l = doSetor(s), a = l.filter(eCmd).length, x = l.filter(eAux).length; return `<div class="clic" data-versetor="${s}"><span class="setlink">${s} ›</span><b>${a}</b><b>${x}</b><b>${l.length - a - x}</b></div>`; }).join("")}
  <div class="clic" data-versetor="DEFM"><span class="setlink">DEFM ›</span><b>—</b><b>${auxDefm}</b><b>${emDefm.length}</b></div></div></div></div><div class="lay-b"><div class="card"><h2>Setores</h2>`;
  SETORES.forEach(s => { const l = doSetor(s); const a = l.filter(e => !ferias(e) && status(e.id)[0] === "ativo").length; const pct = l.length ? Math.round(a / l.length * 100) : 0;
    h += `<div class="row clic" data-versetor="${s}" style="display:block"><div style="display:flex;justify-content:space-between"><b class="setlink">Setor ${s} ›</b><span class="sub">${l.filter(eCmd).length} CMD · ${l.filter(eAux).length} AUX · ${l.length - l.filter(eCmd).length - l.filter(eAux).length} efetivos · <span style="color:var(--okt)">${pct}% ativos</span></span></div><div class="bar"><i style="width:${pct}%"></i></div></div>`; });
  h += `</div>`;
  if (D.mov.length) { h += `<div class="card"><h2>Últimas movimentações</h2>`; D.mov.slice(0, 4).forEach(m => h += movLinha(m)); h += `</div>`; }
  return h + `</div></div>`;
}

/* ===== PERFIL / CONTAS (ADM) ===== */
function vPerfil() {
  const bn = imgOk(D.eu.banner) ? `style="background-image:url('${D.eu.banner}')"` : "";
  return `<div class="card pf">
    <div class="pf-ban ${bn ? "tem" : ""}" ${bn}><button class="pf-cam" data-imgacao="banner" title="Trocar fundo">${svg("camera")}<span>Fundo</span></button></div>
    <div class="pf-topo"><button class="pf-av" data-imgacao="foto" title="Trocar foto">${avatar(EU.qra, D.eu.foto, "grande")}<span class="pf-mini">${svg("camera")}</span></button></div>
    <div class="pf-info"><h2 class="pf-nome">${esc(EU.qra)}</h2><div class="pf-cargo">${esc(cargoLinha())}</div>
    <div class="sub">${EU.dc ? "DC: " + esc(EU.dc) + " · " : ""}no painel desde ${fmt(EU.criado_em)}</div>
    ${EU.email && !EU.email.endsWith("@" + DOMINIO_USUARIO) ? `<div class="sub">${esc(EU.email)}</div>` : ""}
    <button class="btn sec" data-editnome>${svg("editar")}Mudar nome e DC</button></div></div>
  <div class="card"><h2>Segurança</h2><button class="btn sec" data-senha>Trocar minha senha</button></div>
  ${ehAdm() ? `<button class="btn sec" data-admin style="margin:0 0 12px">Abrir Administração</button>` : ""}
  <div class="card"><div class="sub" style="text-align:center">RPControl 2 · versão ${VERSAO}</div><button class="btn sec" data-sair>Sair da conta</button></div>`;
}

/* ===== imagens do perfil: a pessoa posiciona e dá zoom antes de enviar ===== */
const TAM_IMG = { foto: [320, 320, 240000], banner: [1200, 400, 580000] };
function abrirImg(arq) {
  return new Promise((ok, falha) => { const url = URL.createObjectURL(arq), i = new Image(); i.onload = () => ok(i); i.onerror = () => { URL.revokeObjectURL(url); falha(new Error("Não consegui abrir essa imagem")); }; i.src = url; });
}
function editorImg(img, tipo) {
  const C = ui.crop = { img, tipo, zoom: 1, x: 0, y: 0 };
  modal(`<div class="mh"><h2>${tipo === "foto" ? "Posicionar foto" : "Posicionar fundo"}</h2>${X}</div>
    <div class="sub">Arraste para posicionar. Use a barra${matchMedia("(hover:hover)").matches ? " ou a rodinha do mouse" : " ou dois dedos"} para aproximar.</div>
    <div class="crop crop-${tipo}" id="cropArea"><img id="cropImg" src="${img.src}" alt="" draggable="false"><div class="crop-mask"></div></div>
    <div class="crop-zoom"><span>−</span><input type="range" id="cropZoom" min="1" max="4" step="0.01" value="1"><span>+</span></div>
    <div class="duo"><button class="btn sec" data-fechar>Cancelar</button><button class="btn" data-cropsalvar>Salvar</button></div>`);
  const area = document.getElementById("cropArea"), el = document.getElementById("cropImg"), zr = document.getElementById("cropZoom");
  const medida = () => { const r = area.getBoundingClientRect(); const base = Math.max(r.width / img.naturalWidth, r.height / img.naturalHeight); return { fw: r.width, fh: r.height, w: img.naturalWidth * base * C.zoom, h: img.naturalHeight * base * C.zoom }; };
  const limita = () => { const m = medida(); const mx = Math.max(0, (m.w - m.fw) / 2), my = Math.max(0, (m.h - m.fh) / 2); C.x = Math.min(mx, Math.max(-mx, C.x)); C.y = Math.min(my, Math.max(-my, C.y)); return m; };
  const desenha = () => { const m = limita(); el.style.width = m.w + "px"; el.style.height = m.h + "px"; el.style.transform = `translate(${(m.fw - m.w) / 2 + C.x}px, ${(m.fh - m.h) / 2 + C.y}px)`; };
  const zoomPara = (z, cx, cy) => { // aproxima mantendo o ponto (cx, cy) do quadro no lugar
    z = Math.min(4, Math.max(1, z)); const r = area.getBoundingClientRect(); const px = (cx ?? r.width / 2) - r.width / 2, py = (cy ?? r.height / 2) - r.height / 2;
    const f = z / C.zoom; C.x = px - (px - C.x) * f; C.y = py - (py - C.y) * f; C.zoom = z; zr.value = z; desenha();
  };
  C.medida = medida; desenha(); requestAnimationFrame(desenha);
  zr.addEventListener("input", () => zoomPara(+zr.value));
  area.addEventListener("wheel", ev => { ev.preventDefault(); const r = area.getBoundingClientRect(); zoomPara(C.zoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1), ev.clientX - r.left, ev.clientY - r.top); }, { passive: false });
  const pts = new Map(); let ini = null;
  area.addEventListener("pointerdown", ev => { area.setPointerCapture(ev.pointerId); pts.set(ev.pointerId, [ev.clientX, ev.clientY]); ini = null; });
  area.addEventListener("pointermove", ev => {
    if (!pts.has(ev.pointerId)) return; const ant = pts.get(ev.pointerId); pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
    if (pts.size === 1) { C.x += ev.clientX - ant[0]; C.y += ev.clientY - ant[1]; desenha(); return; }
    const [a, b] = [...pts.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]), r = area.getBoundingClientRect();
    if (!ini) { ini = { dist, zoom: C.zoom }; return; }
    zoomPara(ini.zoom * dist / ini.dist, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
  });
  const solta = ev => { pts.delete(ev.pointerId); ini = null; };
  area.addEventListener("pointerup", solta); area.addEventListener("pointercancel", solta);
}
function recorteImg() {
  const C = ui.crop, [W, H, max] = TAM_IMG[C.tipo], m = C.medida(), k = W / m.fw;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const cx = cv.getContext("2d");
  cx.fillStyle = "#121813"; cx.fillRect(0, 0, W, H); cx.imageSmoothingQuality = "high";
  cx.drawImage(C.img, ((m.fw - m.w) / 2 + C.x) * k, ((m.fh - m.h) / 2 + C.y) * k, m.w * k, m.h * k);
  for (const q of [0.86, 0.76, 0.64, 0.52, 0.4]) { const d = cv.toDataURL("image/jpeg", q); if (d.length <= max) return d; }
  throw new Error("Imagem grande demais");
}

/* ===== lista de quem faz parte do setor (ao tocar no nome do setor) ===== */
function abrirSetor(s) {
  const linha = (nome, alvo, info, tag) => `<div class="row">${tag}<div class="who"><b>${nomeLink(alvo, nome)}</b><span>${info}</span></div></div>`;
  let corpo = "", titulo, resumo;
  if (s === "DEFM") {
    const ax = D.defm.filter(d => !d.setorizado && d.auxiliar).sort((a, b) => a.qra.localeCompare(b.qra));
    const rc = D.defm.filter(d => !d.setorizado && !d.auxiliar).sort((a, b) => "setavainioff".indexOf(a.nivel) - "setavainioff".indexOf(b.nivel) || a.qra.localeCompare(b.qra));
    titulo = "DEFM"; resumo = `${ax.length} auxiliar${ax.length === 1 ? "" : "es"} · ${rc.length} em formação`;
    const corN = { ini: "meio", ava: "ativo", set: "meio", off: "inativo" };
    if (ax.length) corpo += `<div class="grp">🎖️ Auxiliares da DEFM <span>${ax.length}</span></div>` + ax.map(d => linha(d.qra, "n:" + d.qra, `Auxiliar${d.dc ? " · DC: " + esc(d.dc) : ""}`, `<span class="tag t-aux">AUX</span>`)).join("");
    corpo += `<div class="grp">Em formação <span>${rc.length}</span></div>` + (rc.length ? rc.map(d => linha(d.qra, "n:" + d.qra, `${dias(d.entrada)} dia${dias(d.entrada) === 1 ? "" : "s"} na DEFM${d.dc ? " · DC: " + esc(d.dc) : ""}`, `<span class="tag t-${d.nivel === "off" ? "inativo" : corN[d.nivel]}">${NIV[d.nivel]}</span>`)).join("") : `<div class="sub vazia">Ninguém em formação.</div>`);
  } else {
    const l = doSetor(s), ord = { "1CMD": 0, "2CMD": 1, "1AUX": 2, "2AUX": 3 };
    const g = e => ["1CMD", "2CMD"].includes(e.funcao) ? "cmd" : ["1AUX", "2AUX"].includes(e.funcao) ? "aux" : "ef", nG = k => l.filter(e => g(e) === k).length;
    titulo = "Setor " + s; resumo = `${nG("cmd")} CMD · ${nG("aux")} AUX · ${nG("ef")} efetivos`;
    const FUN = { "1CMD": "1° CMD", "2CMD": "2° CMD", "1AUX": "1° AUX", "2AUX": "2° AUX" }; let ant = null;
    l.slice().sort((a, b) => (ord[a.funcao] ?? 9) - (ord[b.funcao] ?? 9) || b.patente - a.patente || a.qra.localeCompare(b.qra)).forEach(e => {
      const k = g(e); if (k !== ant) { corpo += `<div class="grp">${{ cmd: "🎖️ Comandos", aux: "🎖️ Auxiliares", ef: "Efetivos" }[k]} <span>${nG(k)}</span></div>`; ant = k; }
      const st = status(e.id), fe = ferias(e);
      corpo += linha(e.qra, "e:" + e.id, `${FUN[e.funcao] ? FUN[e.funcao] + " · " : ""}${PAT[e.patente] || ""}${e.dc ? " · DC: " + esc(e.dc) : ""}`, fe ? `<span class="tag t-ferias">Férias</span>` : `<span class="tag t-${st[0]}">${st[1]}</span>`);
    });
    if (!l.length) corpo = `<div class="sub vazia">Ninguém neste setor.</div>`;
  }
  const ir = s === "DEFM" ? (pode("defm") ? `<button class="btn sec" data-irsetor="DEFM">Abrir a DEFM</button>` : "") : (pode("setores") ? `<button class="btn sec" data-irsetor="${s}">Abrir o Setor ${s}</button>` : "");
  modal(`<div class="mh"><div><h2>${esc(titulo)}</h2><div class="sub">${resumo}</div></div>${X}</div><div class="lista-setor">${corpo}</div>${ir}`);
}

/* ===== cartão de perfil (ao tocar no nome) ===== */
const cargoDe = c => c.cargo === "adm" ? "Administrador" : c.cargo === "cmd" ? `${c.funcao === "1CMD" ? "1º" : "2º"} Comando · Setor ${c.setor}` : (CARGO_NOME[c.cargo] || "");
const FUN_NOME = { "1CMD": "1º Comando", "2CMD": "2º Comando", "1AUX": "1º Auxiliar", "2AUX": "2º Auxiliar" };
async function abrirPerfil(alvo) {
  const [tipo, ...resto] = alvo.split(":"); const val = resto.join(":");
  let ef = null, user = null, nome = val, dc = "";
  if (tipo === "e") { ef = D.efetivos.find(x => x.id === val); if (ef) { nome = ef.qra; dc = ef.dc; } }
  if (tipo === "u") { user = val; const c = D.contas.find(x => x.user_id === val); if (c) nome = c.qra; }
  if (tipo === "n" && !ef) ef = D.efetivos.find(x => x.qra.toLowerCase() === val.toLowerCase()) || null;
  if (ef) dc = ef.dc;
  modal(`<div class="pf-carta"><div class="pf-ban"></div><div class="pf-topo">${avatar(nome, null, "grande")}</div><div class="pf-info"><h2 class="pf-nome">${esc(nome)}</h2><div class="sub">Carregando…</div></div></div>`);
  const { data: c, error } = await sb.rpc("rc_ver_perfil", { p_user: user, p_qra: nome, p_dc: dc || "" });
  if (!document.getElementById("modal").classList.contains("show")) return;
  if (error) { fechar(); return toast("Erro: " + error.message); }
  if (c && !ef) ef = D.efetivos.find(x => (c.dc && x.dc && x.dc.toLowerCase() === c.dc.toLowerCase()) || x.qra.toLowerCase() === c.qra.toLowerCase()) || null;
  const titulo = ef ? ef.qra : c ? c.qra : nome;
  const bn = c && imgOk(c.banner) ? `style="background-image:url('${c.banner}')"` : "";
  let corpo = "";
  if (ef) {
    const fe = ferias(ef), st = status(ef.id);
    corpo += `<div class="pf-dados"><div><small>Patente</small><b>${PAT[ef.patente] || "-"}</b></div><div><small>Setor</small><b>${esc(ef.setor)}</b></div><div><small>Função</small><b>${FUN_NOME[ef.funcao] || "Efetivo"}</b></div>
    <div><small>Atividade (7 dias)</small><b>${fe ? `<span class="tag t-ferias">Férias até ${fmt5(fimFerias(fe))}</span>` : `<span class="tag t-${st[0]}">${st[1]}</span> <span class="sub">${st[2]} presença${st[2] === 1 ? "" : "s"}</span>`}</b></div></div>`;
  }
  const dcV = (ef && ef.dc) || (c && c.dc) || "";
  corpo += `<div class="sub pf-rodape">${dcV ? "DC: " + esc(dcV) : "Sem DC"}${c ? ` · conta desde ${fmt(c.criado_em)}` : ef ? " · sem conta no painel" : ""}</div>`;
  if (!c && !ef) corpo = `<div class="sub pf-rodape">Essa pessoa não tem conta no painel nem está nos setores.</div>`;
  document.getElementById("sheet").innerHTML = `<div class="pf-carta"><button class="x pf-x" data-fechar>${svg("x")}</button>
    <div class="pf-ban ${bn ? "tem" : ""}" ${bn}></div><div class="pf-topo">${avatar(titulo, c && c.foto, "grande")}</div>
    <div class="pf-info"><h2 class="pf-nome">${esc(titulo)}</h2>${c ? `<div class="pf-cargo">${esc(cargoDe(c))}${c.bloqueado && ehAdm() ? " · BLOQUEADA" : ""}</div>` : ""}</div>
    ${corpo}${ef && pode("editar_efetivos") ? `<button class="btn sec" data-pfeditef="${ef.id}">Editar efetivo</button>` : ""}${ef && ef.ativo !== false && pode("setorizar") ? `<button class="btn sec" data-transf="${ef.id}">Transferir de setor</button>` : ""}${ef && ef.ativo !== false && podeTirar(ef) ? `<button class="btn sec perigo" data-tirar="${ef.id}">Tirar do setor</button>` : ""}
    ${c && ehAdm() && c.user_id !== EU.user_id ? `<button class="btn sec" data-pfconta="${c.user_id}">Gerenciar conta</button>` : ""}</div>`;
}

/* ===== ADMINISTRAÇÃO ===== */
const PERM_ABAS = [["defm", "DEFM"], ["setores", "Setores"], ["mov", "Movimentação"], ["sol", "Solicitações"], ["geral", "Geral"]];
const PERM_CMD = [["tirar_proprio", "Tirar efetivo do próprio setor", "Com motivo, fica registrado em Movimentação"]];
const PERM_CAP = [["todos_setores", "Ver todos os setores", "Efetivos, atividade e listas de todos os setores"], ["presenca_todos", "Marcar presença em todos os setores", "O Comando sempre marca no próprio setor"], ["setorizar", "Setorizar e transferir", "Enviar da DEFM e mudar efetivos de setor"], ["editar_efetivos", "Editar efetivos", "Cadastrar, editar patente/função e tirar do setor"]];
const cargoConta = c => c.cargo === "cmd" ? `${c.funcao === "1CMD" ? "1º" : "2º"} Comando · Setor ${esc(c.setor)}` : CARGO_NOME[c.cargo];
function vAdmin() {
  const sub = ui.admSub || "contas";
  const pend = D.contas.filter(c => c.cargo === "pendente").length;
  let h = `<div class="card adm-topo"><div class="hrow" style="margin:0"><div><h2 style="margin:0">Administração</h2><div class="sub">Contas, acessos de cada cargo, registro de atividades e dados.</div></div><button class="btn sm sec" data-vercomo>${svg("olho")}Ver como…</button></div></div>
  <div class="seg seg4">${[["contas", "Contas" + (pend ? ` <span class="cnt">${pend}</span>` : "")], ["acessos", "Acessos"], ["registro", "Registro"], ["dados", "Dados"]].map(([k, n]) => `<button class="${sub === k ? "on" : ""}" data-admsub="${k}">${n}</button>`).join("")}</div>`;
  return h + ({ contas: vAdmContas, acessos: vAdmAcessos, registro: vAdmRegistro, dados: vAdmDados }[sub])();
}
function vAdmContas() {
  const f = ui.admF || "ativas", q = slug(ui.admQ || "");
  const grupo = c => c.cargo === "pendente" ? "aguardando" : c.bloqueado ? "bloqueadas" : "ativas";
  const n = g => D.contas.filter(c => grupo(c) === g).length;
  const lista = D.contas.filter(c => grupo(c) === f && (!q || slug(c.qra).includes(q) || slug(c.dc).includes(q) || (c.email || "").toLowerCase().includes(q)));
  let h = `<div class="card" style="padding:12px"><div class="busca-pc"><input id="admBusca" type="search" placeholder="Buscar por QRA, DC ou e-mail" value="${esc(ui.admQ || "")}" autocapitalize="none" autocorrect="off">
  <div class="grid4" style="grid-template-columns:repeat(3,1fr);margin-top:10px">${[["aguardando", "Aguardando"], ["ativas", "Ativas"], ["bloqueadas", "Bloqueadas"]].map(([k, t]) => `<button class="chip ${f === k ? "on" : ""}" data-admf="${k}"><b style="font-size:17px">${n(k)}</b><small>${t}</small></button>`).join("")}</div></div></div><div class="card"><div class="grade">`;
  if (!lista.length) h += `<div class="sub vazia">Nenhuma conta aqui.</div>`;
  lista.forEach(c => {
    const eu = c.user_id === EU.user_id, interno = (c.email || "").endsWith("@" + DOMINIO_USUARIO);
    h += `<div class="conta${c.bloqueado ? " bloq" : ""}"><div class="who"><b>${nomeLink("u:" + c.user_id, c.qra)}${eu ? ' <span class="sub">(você)</span>' : ""}</b>
    <span>${c.cargo === "pendente" ? "Aguardando liberação" : cargoConta(c)}${c.adm && c.cargo !== "adm" ? " · ADM" : ""}${c.bloqueado ? ' · <b style="color:#e48a7e">BLOQUEADA</b>' : ""}</span>
    <span>${interno ? "login: " + esc(c.email.split("@")[0].toUpperCase()) : esc(c.email)}${c.dc ? " · DC: " + esc(c.dc) : ""} · desde ${fmt(c.criado_em)}</span></div>
    ${c.cargo === "pendente" ? `<div class="duo"><button class="btn no" data-remconta="${c.user_id}">Recusar</button><button class="btn ok" data-editconta="${c.user_id}">Liberar</button></div>`
      : `<div class="acoes"><button class="btn sm sec" data-editconta="${c.user_id}">Cargo</button>${eu || c.adm || c.cargo === "adm" || c.bloqueado ? "" : `<button class="btn sm sec" data-vcconta="${c.user_id}" title="Ver o painel como essa conta">${svg("olho")}</button>`}${eu ? "" : `<button class="btn sm sec" data-senhaconta="${c.user_id}">Senha</button><button class="btn sm ${c.bloqueado ? "ok" : "no"}" data-bloq="${c.user_id}|${c.bloqueado ? 0 : 1}">${c.bloqueado ? "Desbloquear" : "Bloquear"}</button>`}</div>`}</div>`;
  });
  return h + `</div></div>`;
}
function vAdmAcessos() {
  const ed = ui.acEd || {};
  let h = `<div class="card"><div class="sub">Escolha o que cada cargo vê e pode fazer. As regras valem no banco, não só na tela. O <b>Administrador</b> sempre pode tudo, e o caminho das solicitações continua o mesmo.</div></div><div class="grade-ac">`;
  ["defm", "cmd", "tengen", "celgen", "adjunto", "federal"].forEach(cg => {
    const base = (D.acessos.find(a => a.cargo === cg) || { perms: {} }).perms; const pm = ed[cg] || base; const mud = !!ed[cg];
    h += `<div class="card"><div class="hrow"><h2>${CARGO_NOME[cg]}</h2>${mud ? `<button class="btn sm" data-salvarac="${cg}">Salvar</button>` : ""}</div>
    <div class="sub" style="margin:-4px 0 6px">Abas</div><div class="chips">${PERM_ABAS.map(([k, n]) => `<button class="chip ${pm[k] ? "on" : ""}" data-perm="${cg}|${k}">${pm[k] ? "✓ " : ""}${n}</button>`).join("")}</div>
    <div class="sub" style="margin:12px 0 2px">Pode fazer</div>${(cg === "cmd" ? PERM_CMD.concat(PERM_CAP) : PERM_CAP).map(([k, n, ds]) => `<button class="tgl ${pm[k] ? "on" : ""}" data-perm="${cg}|${k}"><span class="sw"></span><span><b>${n}</b><small>${ds}</small></span></button>`).join("")}
    ${cg === "cmd" ? `<div class="sub" style="margin-top:8px">O Comando sempre vê e marca presença no próprio setor.</div>` : ""}</div>`;
  });
  return h + `</div>`;
}
function vAdmRegistro() {
  if (!ui.logCarregado) { ui.logCarregado = true; sb.from("rc_log").select("*").order("quando", { ascending: false }).range(0, 299).then(({ data }) => { D.log = data || []; render(); }); }
  const q = slug(ui.logQ || ""); const lista = D.log.filter(l => !q || slug(l.acao + " " + l.detalhe + " " + l.quem).includes(q));
  let h = `<div class="card" style="padding:12px"><input id="logBusca" type="search" placeholder="Buscar no registro (nome, ação…)" value="${esc(ui.logQ || "")}" autocapitalize="none" autocorrect="off"></div><div class="card"><div class="hrow"><h2>Últimas atividades</h2><button class="btn sm sec" data-logrec>Atualizar</button></div>`;
  if (!lista.length) h += `<div class="sub" style="text-align:center;padding:14px">${D.log.length ? "Nada encontrado." : "Carregando…"}</div>`;
  lista.forEach(l => { const d = new Date(l.quando); h += `<div class="mv"><div class="ic" style="font-size:11px;width:44px;flex-direction:column;line-height:1.1">${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}<br><span class="sub" style="font-size:10px">${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span></div><div class="who"><b>${esc(l.acao)}</b><span>${esc(l.detalhe)}${l.detalhe ? " · " : ""}por ${nomeLink("n:" + l.quem, l.quem)}</span></div></div>`; });
  return h + `</div>`;
}
function vAdmDados() {
  return `<div class="grade-ac"><div class="card"><h2>Dados dos painéis antigos</h2><div class="sub">Copia para o sistema novo os efetivos do rpcontrol (Sul, Norte, Leste e Centro), os recrutas do NPM e as presenças do Arsenal. Pode usar mais de uma vez: o que já foi copiado não duplica.</div><button class="btn sec" data-importar>Importar dados antigos</button></div>
  <div class="card"><h2>Backup</h2><div class="sub">Baixa um arquivo com contas, efetivos, DEFM, presenças, solicitações, movimentações e acessos. Guarde de tempos em tempos.</div><button class="btn sec" data-backup>Baixar backup</button></div>
  <div class="card"><h2>Resumo</h2><div class="stats"><div class="stat s-gold"><b>${D.contas.filter(c => c.cargo !== "pendente" && !c.bloqueado).length}</b><span>Contas ativas</span></div><div class="stat s-gold"><b>${D.efetivos.length}</b><span>Efetivos</span></div><div class="stat s-gold"><b>${D.sol.filter(s => s.status === "pend").length}</b><span>Solicitações abertas</span></div></div></div></div>`;
}
function formConta(id) {
  const c = D.contas.find(x => x.user_id === id); ui.conta = { cargo: c.cargo === "pendente" ? "cmd" : c.cargo, funcao: c.funcao || "1CMD", setor: c.setor || "Sul", adm: c.adm };
  const desenha = () => {
    const k = ui.conta;
    document.getElementById("sheet").innerHTML = `<div class="mh"><h2>${esc(c.qra)}</h2>${X}</div><div class="sub">${esc(c.email)}${c.dc ? " · DC: " + esc(c.dc) : ""}</div>
    <label>Cargo</label><div class="chips">${["adm", "defm", "cmd", "tengen", "celgen", "adjunto", "federal"].map(x => `<button class="chip ${k.cargo === x ? "on" : ""}" data-ccargo="${x}">${CARGO_NOME[x]}</button>`).join("")}</div>
    ${k.cargo === "cmd" ? `<label>Função</label><div class="grid4" style="grid-template-columns:1fr 1fr">${["1CMD", "2CMD"].map(f => `<button class="chip ${k.funcao === f ? "on" : ""}" data-cfun="${f}">${f === "1CMD" ? "1º Comando" : "2º Comando"}</button>`).join("")}</div>
    <label>Setor</label><div class="grid4">${SETORES.map(s => `<button class="chip ${k.setor === s ? "on" : ""}" data-cset="${s}">${s}</button>`).join("")}</div>` : ""}
    ${k.cargo === "adm" ? `<div class="sub" style="margin-top:10px">O Administrador não tem patente: vê e edita tudo e gerencia as contas.</div>` : `<label>Também é administrador?</label><div class="grid4" style="grid-template-columns:1fr 1fr"><button class="chip ${!k.adm ? "on" : ""}" data-cadm="0">Não</button><button class="chip ${k.adm ? "on" : ""}" data-cadm="1">Sim · gerencia contas</button></div>`}
    <button class="btn" data-salvarconta="${id}">${c.cargo === "pendente" ? "Liberar acesso" : "Salvar"}</button>${id !== EU.user_id && c.cargo !== "pendente" ? `<button class="btn sec" data-remconta="${id}">Remover conta</button>` : ""}`;
  };
  ui.contaDesenha = desenha; modal(""); desenha();
}

/* ===== render ===== */
function render() {
  const r = document.getElementById("root");
  const telas = { config: vConfig, login: vLogin, pendente: vPendente, erro: vErro, bloqueado: vBloqueado };
  if (telas[ui.fase]) { r.innerHTML = telas[ui.fase](); return; }
  if (ui.fase !== "pronto") { r.innerHTML = `<div class="loading">Carregando…</div>`; return; }
  const A = abas(); if (ui.tab !== "perfil" && !(ui.tab === "admin" && ehAdm()) && !A.includes(ui.tab)) ui.tab = A.includes("geral") ? "geral" : (A[0] || "perfil");
  const y = window.scrollY;
  const faixa = EU_REAL ? `<div class="vc"><span class="vc-t">👁 Vendo como <b>${esc(rotuloVC(ui.verComo))}</b><small>Só visualização: as ações ficam bloqueadas</small></span><button class="btn sm" data-sairvc>Voltar ao ADM</button></div>` : "";
  r.innerHTML = `${faixa}<aside class="lado">${header()}${nav()}</aside><main class="wrap t-${ui.tab} ${ui.tab === "setores" && ui.setSub === "presenca" ? "barra" : ""}">${{ defm: vDefm, setores: vSetores, mov: vMov, sol: vSol, geral: vGeral, perfil: vPerfil, admin: vAdmin }[ui.tab]()}</main>`;
  window.scrollTo(0, render.ult === ui.tab ? y : 0); render.ult = ui.tab;
}
function toast(t) { const e = document.getElementById("toast"); e.textContent = t; e.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove("show"), 2600); }
function modal(html) {
  document.getElementById("sheet").innerHTML = html; document.getElementById("modal").classList.add("show"); document.body.classList.add("travado");
  if (!ui.modalHist) { try { history.pushState({ janela: 1 }, ""); ui.modalHist = true; } catch (e) { } }
}
function fechar() {
  document.getElementById("modal").classList.remove("show"); document.body.classList.remove("travado");
  if (ui.modalHist) { ui.modalHist = false; try { history.back(); } catch (e) { } }
}
window.addEventListener("popstate", () => { if (ui.modalHist) { ui.modalHist = false; document.getElementById("modal").classList.remove("show"); document.body.classList.remove("travado"); } });
// no celular, o campo com teclado aberto fica visível
document.addEventListener("focusin", e => { if (e.target.matches("input,textarea,select") && matchMedia("(max-width: 999px)").matches) setTimeout(() => e.target.scrollIntoView({ block: "center", behavior: "smooth" }), 300); });
// puxar para baixo para atualizar (celular)
(() => {
  let y0 = null, dist = 0; const ind = document.createElement("div"); ind.className = "puxar"; ind.innerHTML = '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/></svg>'; document.body.appendChild(ind);
  document.addEventListener("touchstart", e => { y0 = window.scrollY <= 0 && ui.fase === "pronto" && !document.getElementById("modal").classList.contains("show") ? e.touches[0].clientY : null; dist = 0; }, { passive: true });
  document.addEventListener("touchmove", e => { if (y0 === null) return; dist = Math.max(0, e.touches[0].clientY - y0); if (window.scrollY > 0) dist = 0; ind.style.transform = `translate(-50%, ${Math.min(dist, 110) * .6}px) rotate(${dist * 3}deg)`; ind.style.opacity = Math.min(1, dist / 80); ind.classList.toggle("pronto", dist > 80); }, { passive: true });
  document.addEventListener("touchend", async () => {
    if (y0 === null) return; const ok = dist > 80; y0 = null;
    if (!ok) { ind.style.opacity = 0; ind.style.transform = "translate(-50%,0)"; return; }
    ind.classList.add("gira"); await recarregarTudo(); toast("✓ Atualizado"); ind.classList.remove("gira", "pronto"); ind.style.opacity = 0; ind.style.transform = "translate(-50%,0)";
  });
})();
document.getElementById("modal").addEventListener("click", e => { if (e.target.id === "modal") fechar(); });
function relModal(t, txt) { modal(`<div class="mh"><h2>${t}</h2>${X}</div><div class="sub" style="margin-bottom:8px">Copie e cole no Discord.</div><textarea class="rel" id="relTxt" readonly>${esc(txt)}</textarea><button class="btn" data-copiar>Copiar</button>`); }
async function rodar(p, ok) { // executa no banco e recarrega
  const { data, error } = await p;
  if (error) { toast("Erro: " + (error.message || error)); try { await carregar(); } catch (e) { } render(); return null; }
  if (ok) toast(typeof ok === "function" ? ok(data) : ok);
  return data === null || data === undefined || data === "" ? true : data;
}
async function recarregarTudo() { try { await carregar(); ui.ultCarga = Date.now(); } catch (e) { console.error("recarregar", e); } render(); }

/* ===== relatórios ===== */
const PAT_SIGLA = ["REC", "SD", "SGT", "1º SGT", "SGT-MOR", "TEN", "CAP", "MAJ", "CEL", "MAJ-GEN", "TEN-GEN", "CEL-GEN", "GEN-ADJ", "FEDERAL"];
const chaveCaixas = () => `rc2-caixas-${ui.setor}-${ui.data}`;
function lerCaixas() { try { return JSON.parse(localStorage.getItem(chaveCaixas()) || "{}"); } catch (e) { return {}; } }
function txtPresenca() {
  const l = doSetor(ui.setor);
  // presenças salvas do dia + o que está marcado agora (ainda não salvo) no evento aberto
  const marc = {}; D.pres.filter(p => p.data === ui.data && p.setor === ui.setor).forEach(p => { (marc[p.efetivo_id] = marc[p.efetivo_id] || {})[p.hora] = p.status; });
  Object.entries(ui.sel || {}).forEach(([id, v]) => { (marc[id] = marc[id] || {})[ui.hora] = v; if (!v) delete marc[id][ui.hora]; });
  const cont = { p: 0, j: 0, o: 0, f: 0, n: 0 };
  const linha = e => {
    if (ferias(e)) { cont.f++; return HORAS.map(() => "🔵").join("   "); }
    return HORAS.map(x => { const v = (marc[e.id] || {})[x]; if (v === "p") { cont.p++; return "🟢"; } if (v === "j") { cont.j++; return "🟡"; } if (v === "o") { cont.o++; return "🔴"; } cont.n++; return "⚪"; }).join("   ");
  };
  const bloco = (e, cmd) => `QRA: ${e.qra}\n${cmd ? "Patente" : "PATENTE"}: ${PAT_SIGLA[e.patente] || ""}\nDC: ${e.dc || "-"}\n${linha(e)}\n${HORAS.map(x => x + "H").join(" | ")}`;
  const ord = (a, b) => b.patente - a.patente || a.qra.localeCompare(b.qra);
  const f = k => l.filter(e => e.funcao === k).sort(ord);
  let s = `📋Lista de presença diária\n📍SETOR: ${ui.setor.toUpperCase()}\n🗓️DATA: ${fmtBR(ui.data)}\n🎖️COMANDOS🎖️\n`;
  [["1CMD", "1° CMD"], ["2CMD", "2° CMD"]].forEach(([k, t]) => f(k).forEach(e => { s += `\n🎖️${t}\n${bloco(e, true)}\n`; }));
  const aux = [...f("1AUX"), ...f("2AUX")];
  if (aux.length) s += `\n🎖️AUXILIARES\n` + aux.map(e => bloco(e)).join("\n\n") + "\n";
  const ef = l.filter(e => !["1CMD", "2CMD", "1AUX", "2AUX"].includes(e.funcao)).sort(ord);
  if (ef.length) s += `\nEFETIVOS\n` + ef.map(e => bloco(e)).join("\n\n") + "\n";
  s += `\n\n🟢 Presença: ${cont.p}\n🟡 Faltas Justificadas: ${cont.j}\n🔴 Faltas sem justificativa: ${cont.o}\n🔵 Férias: ${cont.f}${cont.n ? `\n⚪ Não marcado: ${cont.n}` : ""}\n`;
  const cx = lerCaixas(); const num = x => String(x).split("").map(d => d + "\uFE0F\u20E3").join("");
  s += `\n:box: INFORM : CAIXAS\n` + HORAS.map(x => `${num(x)}🟰 ${(cx[x] || "").trim() || "-"}`).join("\n");
  return s;
}
function relPresModal() {
  const cx = lerCaixas();
  modal(`<div class="mh"><h2>Relatório de presença</h2>${X}</div><div class="sub">Setor ${esc(ui.setor)} · ${fmtBR(ui.data)} · todos os eventos do dia</div>
  <label>Caixas de cada evento</label><div class="grid5 caixas">${HORAS.map(x => `<div><small>${x}h</small><input class="cx" data-cx="${x}" value="${esc(cx[x] || "")}" placeholder="200/200" inputmode="numeric" autocomplete="off"></div>`).join("")}</div>
  <div class="sub" style="margin:8px 0">Copie e cole no Discord.</div><textarea class="rel" id="relTxt" readonly>${esc(txtPresenca())}</textarea><button class="btn" data-copiar>Copiar</button>`);
}
function txtDefm() {
  const a = D.defm.filter(d => !d.setorizado && !d.auxiliar && (!ui.defmF || d.nivel === ui.defmF));
  const ax = D.defm.filter(d => !d.setorizado && d.auxiliar).sort((x, y) => x.qra.localeCompare(y.qra));
  let s = `**📋 RELATÓRIO DEFM · ${fmt(hoje())}**\n**Exército de Solano**\n`;
  if (ax.length) s += `\n🎖️ Auxiliares da DEFM (${ax.length})\n` + ax.map(d => `• ${d.qra} - ${d.dc || "sem DC"}`).join("\n") + "\n";
  s += `\nEfetivos em formação: **${a.length}**\n`;
  [["set", "🟡 Setorizar"], ["ava", "🟢 Avançado"], ["ini", "⚪ Iniciante"], ["off", "🔴 OFF (sem entrar no RP)"]].forEach(([n, t]) => { const l = a.filter(d => d.nivel === n).sort((x, y) => x.qra.localeCompare(y.qra)); if (!l.length) return; s += `\n${t} (${l.length})\n` + l.map(d => `• ${d.qra} - ${d.dc || "sem DC"} - ${n === "off" ? (diasOff(d) ? `OFF há ${diasOff(d)} dia${diasOff(d) === 1 ? "" : "s"}` : "OFF desde hoje") : `${dias(d.entrada)} dia${dias(d.entrada) === 1 ? "" : "s"}`}`).join("\n") + "\n"; });
  return s + `\n— ${EU.qra} · ${cargoLinha()}`;
}

/* ===== ações ===== */
document.addEventListener("click", async e => {
  const linhaAux = e.target.closest("[data-editdefmaux]"); if (linhaAux && !e.target.closest("button")) return formDefm(linhaAux.dataset.editdefmaux);
  const linhaSet = e.target.closest("[data-versetor]"); if (linhaSet && !e.target.closest("button")) return abrirSetor(linhaSet.dataset.versetor);
  const linhaPv = e.target.closest("[data-pvlinha]"); if (linhaPv && !e.target.closest("button")) return abrirPerfil(linhaPv.dataset.pvlinha);
  const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
  if (EU_REAL) {
    const livres = ["irsetor", "tab", "ssub", "setor", "hora", "defmf", "solf", "soltipo", "pv", "fechar", "perfil", "relpres", "reldefm", "copiar", "sairvc", "sair", "modo", "recarregar"];
    const ks = Object.keys(d); if (ks.length && !ks.every(k => livres.includes(k))) { if (b.closest(".sheet")) fechar(); return toast("👁 Modo visualização: ações bloqueadas"); }
  }
  if (d.modo) { ui.modo = d.modo; ui.erroLogin = ""; return render(); }
  if (d.sair !== undefined) { await sb.auth.signOut(); location.reload(); return; }
  if (d.recarregar !== undefined) return entrar();
  if (d.fechar !== undefined) return fechar();
  if (d.tab) { ui.tab = d.tab; render(); window.scrollTo(0, 0); if (!ui.sujo && Date.now() - (ui.ultCarga || 0) > 5000) { ui.ultCarga = Date.now(); await recarregarTudo(); } return; }
  if (d.perfil !== undefined) { ui.tab = "perfil"; render(); return window.scrollTo(0, 0); }
  if (d.vercomo !== undefined) {
    ui.vcCargo = ui.vcCargo || "cmd"; ui.vcSetor = ui.vcSetor || "Sul"; ui.vcFun = ui.vcFun || "1CMD";
    const op = [["defm", "DEFM"], ["cmd", "Comando de setor"], ["tengen", "Tenente General"], ["celgen", "Coronel General"], ["adjunto", "General Adjunto"], ["federal", "Federal"]];
    const corpo = () => `<div class="mh"><h2>Ver o painel como…</h2>${X}</div><div class="sub">Você vê exatamente as abas e botões desse cargo, do jeito que está em Acessos. Nada pode ser alterado nesse modo.</div>
      <label>Cargo</label><div class="vc-op">${op.map(([k, n]) => `<button class="chip ${ui.vcCargo === k ? "on" : ""}" data-vccargo="${k}">${n}</button>`).join("")}</div>
      ${ui.vcCargo === "cmd" ? `<label>Setor</label><div class="grid4">${SETORES.map(s => `<button class="chip ${ui.vcSetor === s ? "on" : ""}" data-vcsetor="${s}">${s}</button>`).join("")}</div>
      <label>Função</label><div class="grid4" style="grid-template-columns:1fr 1fr">${[["1CMD", "1º Comando"], ["2CMD", "2º Comando"]].map(([k, n]) => `<button class="chip ${ui.vcFun === k ? "on" : ""}" data-vcfun="${k}">${n}</button>`).join("")}</div>` : ""}
      <button class="btn" data-vcentrar>${svg("olho")}Ver como ${ui.vcCargo === "cmd" ? `${ui.vcFun === "1CMD" ? "1º" : "2º"} Comando · ${ui.vcSetor}` : CARGO_NOME[ui.vcCargo]}</button>
      <div class="sub" style="margin-top:10px;text-align:center">Também dá para ver como uma conta específica em Administração › Contas.</div>`;
    ui.vcRedesenha = () => { document.getElementById("sheet").innerHTML = corpo(); };
    return modal(corpo());
  }
  if (d.vccargo) { ui.vcCargo = d.vccargo; return ui.vcRedesenha(); }
  if (d.vcsetor) { ui.vcSetor = d.vcsetor; return ui.vcRedesenha(); }
  if (d.vcfun) { ui.vcFun = d.vcfun; return ui.vcRedesenha(); }
  if (d.vcentrar !== undefined || d.vcconta) {
    let v;
    if (d.vcconta) { const c = D.contas.find(x => x.user_id === d.vcconta); if (!c || c.cargo === "pendente") return; v = { cargo: c.cargo, funcao: c.funcao, setor: c.setor, qra: c.qra, dc: c.dc }; if (c.adm || c.cargo === "adm") return toast("Essa conta já é Administrador"); }
    else v = { cargo: ui.vcCargo, funcao: ui.vcFun, setor: ui.vcSetor };
    if (document.getElementById("modal").classList.contains("show")) fechar();
    ui.verComo = v; EU_REAL = EU; EU = simular(EU_REAL, v); ui.tab = ""; render(); window.scrollTo(0, 0);
    return toast("👁 " + rotuloVC(v));
  }
  if (d.sairvc !== undefined) { if (!EU_REAL) return; EU = EU_REAL; EU_REAL = null; ui.verComo = null; ui.tab = "admin"; render(); window.scrollTo(0, 0); await recarregarTudo(); return; }
  if (d.pv) { e.stopPropagation(); return abrirPerfil(d.pv); }
  if (d.irsetor) { fechar(); if (d.irsetor === "DEFM") ui.tab = "defm"; else { ui.tab = "setores"; ui.setor = d.irsetor; ui.setSub = "efetivos"; } return setTimeout(() => { render(); window.scrollTo(0, 0); }, 60); }
  if (d.pfeditef) { fechar(); return setTimeout(() => formEf(d.pfeditef), 60); }
  if (d.pfconta) { fechar(); return setTimeout(() => formConta(d.pfconta), 60); }
  if (d.imgacao) {
    const t = d.imgacao, tem = !!D.eu[t];
    return modal(`<div class="mh"><h2>${t === "foto" ? "Foto do perfil" : "Fundo do perfil"}</h2>${X}</div><div class="sub">${t === "foto" ? "Aparece no seu perfil e no topo do painel. Fica quadrada." : "Imagem larga que aparece atrás da sua foto."}</div>
      <button class="btn" data-escolherimg="${t}">${svg("camera")}Escolher imagem</button>${tem ? `<button class="btn sec" data-removerimg="${t}">Remover ${t === "foto" ? "foto" : "fundo"}</button>` : ""}`);
  }
  if (d.escolherimg) { let f = document.getElementById("arqImg"); if (!f) { f = document.createElement("input"); f.type = "file"; f.id = "arqImg"; f.accept = "image/*"; f.hidden = true; document.body.appendChild(f); } f.dataset.tipo = d.escolherimg; f.value = ""; return f.click(); }
  if (d.cropsalvar !== undefined) {
    const C = ui.crop; if (!C) return; b.disabled = true; b.textContent = "Enviando…";
    try {
      const dados = recorteImg(), t = C.tipo;
      if (await rodar(sb.rpc("rc_minha_imagem", { p_tipo: t, p_dados: dados }), t === "foto" ? "✓ Foto atualizada" : "✓ Fundo atualizado")) { URL.revokeObjectURL(C.img.src); ui.crop = null; fechar(); D.eu[t] = dados; render(); }
      else { b.disabled = false; b.textContent = "Tentar de novo"; }
    } catch (er) { toast(er.message); b.disabled = false; b.textContent = "Salvar"; }
    return;
  }
  if (d.removerimg) { const t = d.removerimg; fechar(); if (await rodar(sb.rpc("rc_minha_imagem", { p_tipo: t, p_dados: null }), t === "foto" ? "✓ Foto removida" : "✓ Fundo removido")) { D.eu[t] = null; render(); } return; }
  if (d.editnome !== undefined) return modal(`<div class="mh"><h2>Mudar nome e DC</h2>${X}</div><label>Nome no painel (QRA)</label><input id="nQra" maxlength="40" value="${esc(EU.qra)}"><label>DC (Discord)</label><input id="nDc" autocapitalize="none" autocorrect="off" value="${esc(EU.dc || "")}">
    <div class="sub" style="margin-top:8px">${EU.email && EU.email.endsWith("@" + DOMINIO_USUARIO) ? `Seu login continua sendo <b>${esc(EU.email.split("@")[0].toUpperCase())}</b>.` : "Você continua entrando com o mesmo e-mail."}</div><button class="btn" data-salvarnome>Salvar</button>`);
  if (d.salvarnome !== undefined) {
    const q = document.getElementById("nQra").value.trim(), dc = document.getElementById("nDc").value.trim();
    if (q.length < 2) return toast("O nome precisa ter pelo menos 2 letras");
    fechar(); if (await rodar(sb.rpc("rc_meu_nome", { p_qra: q, p_dc: dc }), "✓ Nome atualizado")) { EU.qra = q; EU.dc = dc; render(); }
    return;
  }
  if (d.impdefm !== undefined) {
    return modal(`<div class="mh"><h2>Importar do Excel</h2>${X}</div><div class="sub">Envie uma planilha <b>.xlsx</b> (ou .csv) com uma linha por efetivo. A primeira linha pode ter os títulos das colunas:</div>
    <div class="plan-cols"><span><b>QRA</b> obrigatório</span><span>DC</span><span>Nível</span><span>Entrada</span><span>Recrutado por</span><span>Obs</span></div>
    <div class="sub">A ordem das colunas não importa. Quem já está na DEFM ou num setor (mesmo QRA ou DC) é pulado, então pode importar a mesma planilha de novo sem duplicar. Você vê uma prévia antes de confirmar.</div>
    <button class="btn" data-planarq>Escolher arquivo</button><button class="btn sec" data-planmodelo>Baixar planilha modelo</button>`);
  }
  if (d.planarq !== undefined) { let f = document.getElementById("arqPlan"); if (!f) { f = document.createElement("input"); f.type = "file"; f.id = "arqPlan"; f.accept = ".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"; f.hidden = true; document.body.appendChild(f); } f.value = ""; return f.click(); }
  if (d.planmodelo !== undefined) { baixarModeloPlan(); return toast("✓ Modelo baixado: preencha e importe"); }
  if (d.planniv) { ui.plan.padrao = d.planniv; return previaPlan(); }
  if (d.planok !== undefined) {
    const P = ui.plan; b.disabled = true; b.textContent = "Importando…";
    const linhas = P.novos.map(n => ({ ...n, nivel: n.nivel || P.padrao }));
    const r = await rodar(sb.rpc("rc_defm_importar", { p_linhas: linhas }), x => "✓ " + x);
    if (r) { fechar(); ui.plan = null; await recarregarTudo(); } else { b.disabled = false; b.textContent = "Tentar de novo"; }
    return;
  }
  if (d.admin !== undefined) {
    if (!ehAdm()) return; ui.tab = "admin"; if (D.contas.some(c => c.cargo === "pendente")) { ui.admSub = "contas"; ui.admF = "aguardando"; } render(); window.scrollTo(0, 0);
    const { data } = await sb.from("rc_contas").select("*").order("criado_em"); if (data) { D.contas = data; render(); }
    return;
  }
  if (d.admsub) { ui.admSub = d.admsub; if (d.admsub === "registro") ui.logCarregado = false; render(); return window.scrollTo(0, 0); }
  if (d.admf) { ui.admF = d.admf; return render(); }
  if (d.logrec !== undefined) { ui.logCarregado = false; D.log = []; return render(); }
  if (d.bloq) {
    const [id, v] = d.bloq.split("|"); const c = D.contas.find(x => x.user_id === id);
    if (v === "1" && !confirm(`Bloquear ${c.qra}? A pessoa não consegue mais entrar até você desbloquear.`)) return;
    if (await rodar(sb.rpc("rc_bloquear", { p_user: id, p_bloquear: v === "1" }), v === "1" ? `✓ ${c.qra} bloqueado` : `✓ ${c.qra} desbloqueado`)) await recarregarTudo();
    return;
  }
  if (d.senhaconta) { const c = D.contas.find(x => x.user_id === d.senhaconta); return modal(`<div class="mh"><h2>Redefinir senha</h2>${X}</div><div class="sub">Nova senha para <b>${esc(c.qra)}</b>. Passe para a pessoa e peça para ela trocar depois em "Trocar minha senha".</div><label>Nova senha</label><input id="rS" type="text" autocomplete="off" placeholder="Mínimo 6 caracteres"><button class="btn" data-salvarsenhaconta="${c.user_id}">Redefinir</button>`); }
  if (d.salvarsenhaconta) { const s = document.getElementById("rS").value.trim(); if (s.length < 6) return toast("A senha precisa ter pelo menos 6 caracteres"); fechar(); await rodar(sb.rpc("rc_redefinir_senha", { p_user: d.salvarsenhaconta, p_senha: s }), "✓ Senha redefinida"); return; }
  if (d.perm) {
    const [cg, k] = d.perm.split("|"); ui.acEd = ui.acEd || {};
    const atual = ui.acEd[cg] || { ...((D.acessos.find(a => a.cargo === cg) || { perms: {} }).perms) };
    atual[k] = !atual[k]; ui.acEd[cg] = atual; return render();
  }
  if (d.salvarac) {
    const cg = d.salvarac, pm = {}; Object.entries(ui.acEd[cg]).forEach(([k, v]) => { if (v) pm[k] = true; else if (k === "tirar_proprio") pm[k] = false; });
    if (await rodar(sb.rpc("rc_salvar_acessos", { p_cargo: cg, p_perms: pm }), `✓ Acessos de ${CARGO_NOME[cg]} salvos`)) { delete ui.acEd[cg]; await recarregarTudo(); }
    return;
  }
  if (d.backup !== undefined) {
    b.disabled = true; b.textContent = "Preparando…";
    try {
      const tab = ["rc_contas", "rc_acessos", "rc_efetivos", "rc_defm", "rc_presencas", "rc_solicitacoes", "rc_movimentacoes"]; const dados = {};
      for (const t of tab) dados[t] = await todos(() => sb.from(t).select("*"));
      const blob = new Blob([JSON.stringify({ sistema: "RPControl 2", gerado_em: new Date().toISOString(), ...dados }, null, 1)], { type: "application/json" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `rpcontrol2-backup-${hoje()}.json`; document.body.appendChild(a); a.click(); a.remove();
      toast("✓ Backup baixado");
    } catch (er) { toast("Erro: " + er.message); }
    b.disabled = false; b.textContent = "Baixar backup"; return;
  }
  if (d.senha !== undefined) return modal(`<div class="mh"><h2>Trocar senha</h2>${X}</div><label>Nova senha</label><input id="nS1" type="password" autocomplete="new-password" placeholder="Mínimo 6 caracteres"><label>Repita a nova senha</label><input id="nS2" type="password" autocomplete="new-password"><button class="btn" data-salvarsenha>Salvar nova senha</button>`);
  if (d.salvarsenha !== undefined) {
    const s1 = document.getElementById("nS1").value, s2 = document.getElementById("nS2").value;
    if (s1.length < 6) return toast("A senha precisa ter pelo menos 6 caracteres"); if (s1 !== s2) return toast("As senhas não são iguais");
    const { error } = await sb.auth.updateUser({ password: s1 }); if (error) return toast("Erro: " + error.message);
    fechar(); return toast("✓ Senha trocada");
  }
  if (d.copiar !== undefined) { const t = document.getElementById("relTxt"); try { await navigator.clipboard.writeText(t.value); toast("✓ Copiado — é só colar no Discord"); fechar(); } catch (er) { t.focus(); t.select(); toast("Selecione o texto e copie"); } return; }
  // DEFM
  if (d.defmf !== undefined) { ui.defmF = ui.defmF === d.defmf ? "" : d.defmf; return render(); }
  if (d.novodefm !== undefined) return formDefm();
  if (d.editdefm) return formDefm(d.editdefm);
  if (d.reldefm !== undefined) return relModal("Relatório DEFM", txtDefm());
  if (d.niv) { const [id, n] = d.niv.split("|"); const x = D.defm.find(y => y.id === id); if (x.nivel === n) return; x.nivel = n; x.off_desde = n === "off" ? hoje() : null; ui.ger = (ui.ger || 0) + 1; render(); return rodar(sb.from("rc_defm").update({ nivel: n }).eq("id", id), n === "set" ? `✓ ${x.qra} pronto para setorizar` : n === "off" ? `✓ ${x.qra} marcado como OFF` : "✓ Nível atualizado"); }
  if (d.salvardefm !== undefined) {
    const v = id => document.getElementById(id).value.trim(); const dados = { qra: v("dQra"), dc: v("dDc"), entrada: v("dEnt") || hoje(), obs: v("dObs"), auxiliar: !!ui.dAux };
    if (!dados.qra) return toast("Informe o QRA"); fechar();
    if (await rodar(d.salvardefm ? sb.from("rc_defm").update(dados).eq("id", d.salvardefm) : sb.from("rc_defm").insert(dados), d.salvardefm ? "✓ Atualizado" : "✓ Efetivo cadastrado")) await recarregarTudo();
    return;
  }
  if (d.daux !== undefined) { ui.dAux = !ui.dAux; b.classList.toggle("on", ui.dAux); return; }
  if (d.apagardefm) { if (!confirm("Apagar este efetivo da DEFM?")) return; fechar(); if (await rodar(sb.from("rc_defm").delete().eq("id", d.apagardefm), "Efetivo apagado")) await recarregarTudo(); return; }
  // Setores e presença
  if (d.ssub) { ui.setSub = d.ssub; render(); return window.scrollTo(0, 0); }
  if (d.setor) { ui.setor = d.setor; ui.sujo = false; return render(); }
  if (d.hora) { ui.hora = +d.hora; ui.sujo = false; return render(); }
  if (d.pr) { if (!marcaSetor(ui.setor)) return toast("Você não pode marcar presença neste setor"); const [id, v] = d.pr.split("|"); if (ui.sel[id] === v) delete ui.sel[id]; else ui.sel[id] = v; ui.sujo = true; return render(); }
  if (d.todos !== undefined) { doSetor(ui.setor).filter(x => !ferias(x)).forEach(x => ui.sel[x.id] = "p"); ui.sujo = true; return render(); }
  if (d.relpres !== undefined) return relPresModal();
  if (d.salvarpres !== undefined) {
    if (!ui.sujo) return; const { data, hora, setor } = ui;
    const linhas = Object.entries(ui.sel).map(([efetivo_id, status]) => ({ data, hora, setor, efetivo_id, status, marcado_por: EU.qra }));
    const del = await sb.from("rc_presencas").delete().eq("data", data).eq("hora", hora).eq("setor", setor);
    if (del.error) return toast("Erro: " + del.error.message);
    if (linhas.length && !(await rodar(sb.from("rc_presencas").insert(linhas)))) return;
    ui.ger = (ui.ger || 0) + 1; D.pres = D.pres.filter(p => !(p.data === data && p.hora === hora && p.setor === setor)).concat(linhas); ui.sujo = false; render();
    return toast(`✓ Lista salva · ${setor} ${hora}h`);
  }
  // Efetivos (ADM)
  if (d.novoef !== undefined) return formEf();
  if (d.efun !== undefined) { ui.efFun = d.efun; b.parentNode.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === b)); return; }
  if (d.salvaref !== undefined) {
    const dados = { qra: document.getElementById("eQra").value.trim(), dc: document.getElementById("eDc").value.trim(), patente: +document.getElementById("ePat").value, funcao: ui.efFun || null };
    if (!dados.qra) return toast("Informe o QRA");
    if (dados.funcao) { const ocup = doSetor(d.salvaref ? D.efetivos.find(x => x.id === d.salvaref).setor : ui.setor).find(x => x.funcao === dados.funcao && x.id !== d.salvaref); if (ocup && !confirm(`${ocup.qra} já é ${dados.funcao}. Tirar a função dele e passar para ${dados.qra}?`)) return; if (ocup) await sb.from("rc_efetivos").update({ funcao: null }).eq("id", ocup.id); }
    fechar();
    if (await rodar(d.salvaref ? sb.from("rc_efetivos").update(dados).eq("id", d.salvaref) : sb.from("rc_efetivos").insert({ ...dados, setor: ui.setor }), d.salvaref ? "✓ Efetivo atualizado" : "✓ Efetivo cadastrado")) await recarregarTudo();
    return;
  }
  if (d.tirar) {
    const x = D.efetivos.find(y => y.id === d.tirar); if (!x) return; ui.tirMot = "";
    return modal(`<div class="mh"><h2>Tirar do setor</h2>${X}</div><div class="sub"><b>${esc(x.qra)}</b> · ${PAT[x.patente]} · Setor ${esc(x.setor)}<br>Ele sai da lista do setor e da presença. O histórico fica guardado em Movimentação.</div>
      <label>Motivo</label><div class="chips">${["Saiu da base", "Inatividade", "Pediu para sair", "Expulsão"].map(m => `<button class="chip" data-tirmot="${m}">${m}</button>`).join("")}</div>
      <textarea id="tirMot" rows="2" maxlength="200" placeholder="Escreva o motivo"></textarea><button class="btn perigo-cheio" data-tirarok="${x.id}">Tirar ${esc(x.qra)} do setor</button>`);
  }
  if (d.tirmot) { document.getElementById("tirMot").value = d.tirmot; document.querySelectorAll("[data-tirmot]").forEach(c => c.classList.toggle("on", c === b)); return; }
  if (d.tirarok) {
    const mot = document.getElementById("tirMot").value.trim(); if (mot.length < 3) return toast("Escreva o motivo");
    const x = D.efetivos.find(y => y.id === d.tirarok); b.disabled = true;
    if (await rodar(sb.rpc("rc_tirar_efetivo", { p_efetivo: d.tirarok, p_motivo: mot }), `✓ ${x ? x.qra : "Efetivo"} saiu do setor`)) { fechar(); ui.ger = (ui.ger || 0) + 1; D.efetivos = D.efetivos.filter(y => y.id !== d.tirarok); render(); await recarregarTudo(); }
    else b.disabled = false;
    return;
  }
  // Movimentação
  if (d.movsel) { const [id, s] = d.movsel.split("|"); ui.movSel[id] = ui.movSel[id] === s ? "" : s; return render(); }
  if (d.setorizar) { const s = ui.movSel[d.setorizar]; if (!s) return; const x = D.defm.find(y => y.id === d.setorizar); if (await rodar(sb.rpc("rc_setorizar", { p_defm: d.setorizar, p_setor: s }), `✓ ${x.qra} enviado para o Setor ${s}`)) await recarregarTudo(); return; }
  if (d.transf !== undefined) {
    ui.trSetor = ""; const pre = D.efetivos.find(x => x.id === d.transf);
    if (pre) fechar();
    setTimeout(() => {
      modal(`<div class="mh"><h2>Transferir de setor</h2>${X}</div><label>Efetivo</label><select id="tEf">${D.efetivos.slice().sort((a, b) => a.qra.localeCompare(b.qra)).map(x => `<option value="${x.id}" ${pre && pre.id === x.id ? "selected" : ""}>${esc(x.qra)} · Setor ${x.setor}</option>`).join("")}</select>
      <label>Novo setor</label><div class="grid4" id="trSetores">${SETORES.map(s => `<button class="chip" data-trset="${s}">${s}</button>`).join("")}</div><label>Motivo</label><input id="tMot" placeholder="Opcional"><button class="btn" data-transferir>Transferir</button>`);
      const marca = () => { const ef = D.efetivos.find(x => x.id === document.getElementById("tEf").value); document.querySelectorAll("#trSetores .chip").forEach(c => { const atual = ef && c.dataset.trset === ef.setor; c.disabled = atual; c.classList.toggle("atual", atual); if (atual && ui.trSetor === c.dataset.trset) { ui.trSetor = ""; c.classList.remove("on"); } }); };
      document.getElementById("tEf").addEventListener("change", marca); marca();
    }, pre ? 60 : 0);
    return;
  }
  if (d.trset) { ui.trSetor = d.trset; b.parentNode.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === b)); return; }
  if (d.transferir !== undefined) { if (!ui.trSetor) return toast("Escolha o novo setor"); { const ef = D.efetivos.find(x => x.id === document.getElementById("tEf").value); if (ef && ef.setor === ui.trSetor) return toast("Ele já está nesse setor"); } const id = document.getElementById("tEf").value; fechar(); if (await rodar(sb.rpc("rc_transferir", { p_efetivo: id, p_setor: ui.trSetor, p_motivo: document.getElementById("tMot")?.value || "" }), "✓ Transferência registrada")) await recarregarTudo(); return; }
  // Solicitações
  if (d.solf) { ui.solF = d.solf; return render(); }
  if (d.soltipo !== undefined) { ui.solTipo = ui.solTipo === d.soltipo ? "" : d.soltipo; return render(); }
  if (d.novasol) return formSol(d.novasol);
  if (d.fdias) { ui.fDias = +d.fdias; b.parentNode.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === b)); return; }
  if (d.enviarsol) {
    const t = d.enviarsol, ef = document.getElementById("fEf").value, mot = document.getElementById("fMot").value.trim();
    if (t !== "farda" && !mot) return toast("Informe o motivo");
    const para = t === "farda" ? +document.getElementById("fPat").value : null; if (t === "farda" && !para) return toast("Escolha a nova patente");
    fechar(); if (await rodar(sb.rpc("rc_solicitar", { p_tipo: t, p_efetivo: ef, p_para: para, p_dias: t === "ferias" ? ui.fDias : null, p_motivo: mot }), "✓ Solicitação enviada")) await recarregarTudo(); return;
  }
  if (d.resp) { const [id, a] = d.resp.split("|"); if (a === "rec" && !confirm("Recusar esta solicitação?")) return; if (await rodar(sb.rpc("rc_responder", { p_id: id, p_acao: a }), a === "fwd" ? "✓ Repassada" : a === "ok" ? "✓ Aprovada" : "Solicitação recusada")) await recarregarTudo(); return; }
  // Contas (ADM)
  if (d.editconta) return formConta(d.editconta);
  if (d.ccargo) { ui.conta.cargo = d.ccargo; return ui.contaDesenha(); }
  if (d.cfun) { ui.conta.funcao = d.cfun; return ui.contaDesenha(); }
  if (d.cset) { ui.conta.setor = d.cset; return ui.contaDesenha(); }
  if (d.cadm) { ui.conta.adm = d.cadm === "1"; return ui.contaDesenha(); }
  if (d.salvarconta) { const k = ui.conta; fechar(); if (await rodar(sb.rpc("rc_definir_conta", { p_user: d.salvarconta, p_cargo: k.cargo, p_funcao: k.cargo === "cmd" ? k.funcao : null, p_setor: k.cargo === "cmd" ? k.setor : null, p_adm: k.adm }), "✓ Conta atualizada")) await recarregarTudo(); return; }
  if (d.remconta) { if (!confirm("Remover o acesso desta conta?")) return; fechar(); if (await rodar(sb.rpc("rc_remover_conta", { p_user: d.remconta }), "Acesso removido")) await recarregarTudo(); return; }
  if (d.importar !== undefined) { b.disabled = true; b.textContent = "Importando…"; const r = await rodar(sb.rpc("rc_importar"), x => "✓ " + x); if (r) await recarregarTudo(); else { b.disabled = false; b.textContent = "Importar dados antigos"; } return; }
});
document.addEventListener("input", e => {
  if (e.target.classList.contains("cx")) { const cx = lerCaixas(); cx[e.target.dataset.cx] = e.target.value; try { localStorage.setItem(chaveCaixas(), JSON.stringify(cx)); } catch (er) { } const t = document.getElementById("relTxt"); if (t) t.value = txtPresenca(); return; }
  const alvo = { admBusca: "admQ", logBusca: "logQ" }[e.target.id]; if (!alvo) return;
  ui[alvo] = e.target.value; clearTimeout(ui._bt);
  ui._bt = setTimeout(() => { const pos = e.target.selectionStart; render(); const el = document.getElementById(e.target.id); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (er) { } } }, 250);
});
document.addEventListener("change", async e => {
  if (e.target.id === "arqImg") {
    const f = e.target.files[0], t = e.target.dataset.tipo; if (!f) return;
    try { editorImg(await abrirImg(f), t); } catch (er) { toast(er.message); }
    return;
  }
  if (e.target.id === "arqPlan") {
    const f = e.target.files[0]; if (!f) return;
    if (/\.xls$/i.test(f.name)) return toast("Arquivo .xls antigo: no Excel use Salvar como → .xlsx");
    try {
      const linhas = /\.csv$/i.test(f.name) || f.type === "text/csv" ? lerCsv(await f.text()) : await lerXlsx(await f.arrayBuffer());
      ui.plan = { ...montarPlan(linhas), arquivo: f.name, padrao: "ini" };
      if (!document.getElementById("modal").classList.contains("show")) modal("");
      previaPlan();
    } catch (er) { toast("Não consegui ler: " + er.message); }
    return;
  } if (e.target.id === "pData") { ui.data = e.target.value || hoje(); ui.sujo = false; await carregarDia(); render(); } });
document.addEventListener("submit", async e => {
  if (e.target.id !== "fLogin") return; e.preventDefault();
  const v = id => (document.getElementById(id)?.value || "").trim(), err = document.getElementById("lErr"), falha = m => { ui.erroLogin = m; err.textContent = m; };
  const email = ui.modo === "criar" ? v("lEmail").toLowerCase() : emailLogin(v("lEmail")), senha = document.getElementById("lSenha").value;
  if (senha.length < 6) return falha("A senha precisa ter pelo menos 6 caracteres.");
  if (ui.modo === "criar") {
    const qra = v("lQra"), dc = v("lDc"); if (!qra) return falha("Informe o QRA.");
    err.textContent = "Criando conta…";
    const { data, error } = await sb.auth.signUp({ email, password: senha, options: { data: { qra, dc } } });
    if (error) return falha(/registered|exists/i.test(error.message) ? "Já existe uma conta com esse e-mail. Use Entrar." : error.message);
    if (!data.session) { ui.modo = "entrar"; ui.erroLogin = "Conta criada! Confirme pelo link enviado ao seu e-mail e depois entre."; return render(); }
  } else {
    err.textContent = "Entrando…";
    const { error } = await sb.auth.signInWithPassword({ email, password: senha });
    if (error) return falha(/banned/i.test(error.message) ? "Esta conta está bloqueada. Fale com o Administrador." : /invalid login/i.test(error.message) ? "Usuário/e-mail ou senha incorretos." : /confirm/i.test(error.message) ? "Confirme o seu e-mail pelo link enviado antes de entrar." : error.message);
  }
  ui.erroLogin = ""; entrar();
});

/* ===== início ===== */
async function entrar() {
  ui.fase = "carregando"; render();
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { ui.fase = "login"; return render(); }
    await carregar();
    if (!EU) { const m = session.user.user_metadata || {}; const r = await sb.rpc("rc_registrar", { p_qra: m.qra || String(session.user.email).split("@")[0], p_dc: m.dc || "" }); if (r.error) throw r.error; await carregar(); }
    ui.fase = EU.bloqueado ? "bloqueado" : EU.cargo === "pendente" ? "pendente" : "pronto"; render();
  } catch (er) { ui.fase = "erro"; ui.erro = er.message || String(er); render(); }
}
async function boot() {
  if (!sb) { ui.fase = "config"; return render(); }
  const { data: { session } } = await sb.auth.getSession();
  if (session) entrar(); else { ui.fase = "login"; render(); }
}
let saiu = 0;
document.addEventListener("visibilitychange", async () => { if (document.hidden) { saiu = Date.now(); return; } if (ui.fase === "pronto" && Date.now() - saiu > 30000 && !ui.sujo) await recarregarTudo(); });
if ("serviceWorker" in navigator) {
  let rec = false; const tinha = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (tinha && !rec) { rec = true; location.reload(); } });
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(r => r.update()).catch(() => { }));
}
boot();
