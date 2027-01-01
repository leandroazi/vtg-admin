// VTG · portal de administração (admin.vtgmotors.com.br)
// Este arquivo só desenha telas. Quem decide o que cada pessoa pode fazer é a Edge Function `admin-api`
// (confere sessão, segundo fator, nível e grava a auditoria). Nenhuma chave de serviço existe aqui.
// Regras de segurança do código: nada de innerHTML nem de estilo/handler inline (a CSP da página proíbe);
// todo texto vindo do servidor entra no DOM por textContent (função h abaixo).
(async () => {
  "use strict";
  if (self !== top) { document.documentElement.textContent = ""; return; } // nunca dentro de moldura de outro site

  // ---------- endereço não divulgado ----------
  // O formulário de login só aparece depois que este aparelho abre o endereço com a chave:
  //   https://admin.vtgmotors.com.br/#k=<chave>
  // Aqui existe apenas o SHA-256 da chave; a chave em si nunca entra no código nem no repositório.
  // Sem ela a página mostra um aviso neutro e nem inicia o cliente do Supabase.
  // É uma camada de discrição: NÃO substitui senha + segundo fator, e quem ler este arquivo consegue ignorá-la.
  // Para trocar a chave: gerar outra, calcular o SHA-256 e trocar a constante (aparelhos já liberados perdem a liberação).
  const CHAVE_SHA256 = "79043b5990de9d7183a783f281b3b98203c978e01734b729d10f13e712cb6121";
  const LIBERADO = "vtg-admin-liberado"; // localStorage: { t: quando foi liberado, h: início do SHA-256 da chave }
  const LIBERADO_MS = 30 * 24 * 60 * 60 * 1000; // a liberação vale 30 dias neste aparelho
  async function sha256Hex(txt) {
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
  }
  async function portao() {
    try {
      const m = /^#k=([A-Za-z0-9_-]{16,128})$/.exec(location.hash);
      if (m) {
        history.replaceState(null, "", location.pathname + "#/painel"); // tira a chave da barra de endereço
        if ((await sha256Hex(m[1])) === CHAVE_SHA256) {
          localStorage.setItem(LIBERADO, JSON.stringify({ t: Date.now(), h: CHAVE_SHA256.slice(0, 16) }));
          return true;
        }
      }
      const v = JSON.parse(localStorage.getItem(LIBERADO) || "null");
      return !!v && v.h === CHAVE_SHA256.slice(0, 16) && v.t <= Date.now() && Date.now() - v.t < LIBERADO_MS;
    } catch { return false; }
  }
  if (!(await portao())) {
    document.title = "Página não encontrada";
    document.documentElement.classList.add("ok");
    const aviso = document.createElement("p");
    aviso.className = "muted";
    aviso.textContent = "Página não encontrada.";
    const caixa = document.createElement("div");
    caixa.className = "centro";
    caixa.append(aviso);
    document.getElementById("root").replaceChildren(caixa);
    // colar o endereço com a chave na mesma aba só muda o "#": recarrega para valer
    addEventListener("hashchange", () => { if (/^#k=/.test(location.hash)) location.reload(); });
    return;
  }
  document.documentElement.classList.add("ok");

  const BASE = "https://qcvjxcxqnqolsmgrbias.supabase.co";
  const KEY = "sb_publishable_dUZj4gs7kospzW1nrtmAIQ_Y-Y3tflh"; // chave pública do projeto (não é segredo)
  const sb = window.supabase.createClient(BASE, KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "vtg-admin-auth" },
  });

  // ---------- utilidades ----------
  const $ = (s, r = document) => r.querySelector(s);
  const root = $("#root");
  const SVG = "http://www.w3.org/2000/svg";
  function juntar(el, filhos) {
    for (const k of filhos.flat(Infinity)) {
      if (k == null || k === false) continue;
      el.append(k.nodeType ? k : document.createTextNode(String(k)));
    }
  }
  function h(tag, props, ...filhos) {
    const el = tag.startsWith("svg:") ? document.createElementNS(SVG, tag.slice(4)) : document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === "on") { for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn); continue; }
      if (/^on/i.test(k) || k === "style" || k === "srcdoc") continue;
      if (k === "value" || k === "checked" || k === "disabled") { el[k] = v; continue; }
      el.setAttribute(k, v === true ? "" : String(v));
    }
    juntar(el, filhos);
    return el;
  }
  const dt = (iso) => { try { return iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Bahia", dateStyle: "short", timeStyle: "short" }) : "—"; } catch { return "—"; } };
  const brl = (n) => Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
  const num = (n) => Number(n || 0).toLocaleString("pt-BR");
  const NV = { leitura: 1, admin: 2, dono: 3 };
  const cpfFmt = (v) => { const d = String(v || "").replace(/\D/g, "").slice(0, 11); let s = d.slice(0, 3); if (d.length > 3) s += "." + d.slice(3, 6); if (d.length > 6) s += "." + d.slice(6, 9); if (d.length > 9) s += "-" + d.slice(9, 11); return s; };
  const NIVEL_TXT = { dono: "Dono", admin: "Administrador", leitura: "Somente leitura" };

  const ERROS = {
    nao_autorizado: "Sessão expirada. Entre de novo.",
    mfa_necessario: "Confirme o código do segundo fator.",
    proibido: "Esta conta não é administradora.",
    nivel_insuficiente: "Seu nível de acesso não permite esta ação.",
    muitas_chamadas: "Muitas ações em pouco tempo. Aguarde um minuto.",
    origem_nao_permitida: "Este endereço não está autorizado a usar o painel.",
    nao_em_si_mesmo: "Esta ação não pode ser feita na sua própria conta.",
    dias_invalidos: "Informe de 1 a 365 dias.",
    perfil_invalido: "Escolha um perfil da lista.",
    conta_sem_login: "Só dá para conceder dias a uma conta com login.",
    ja_tem_perfil_pago: "Esta conta já tem perfil pago.",
    prazo_longo: "O prazo passaria de dois anos. Conceda menos dias.",
    proibido_para_este_alvo: "Você não pode agir sobre esta conta (nível igual ou maior que o seu).",
    ultimo_dono: "É preciso manter ao menos um dono ativo.",
    auditoria_falhou: "Não foi possível gravar o registro de auditoria, então nada foi feito.",
    conta_inexistente: "Não existe conta com este e-mail. Crie a conta primeiro no Supabase (Authentication > Users).",
    ja_e_administrador: "Esta conta já é administradora.",
    conta_nao_permitida: "Esta conta não pode virar despachante (é anônima ou administradora).",
    so_para_despachante: "O link de acesso só existe para contas de despachante comuns.",
    conta_sem_email: "A conta não tem e-mail.",
    email_invalido: "E-mail inválido.",
    campo_obrigatorio: "Preencha os campos obrigatórios (nome com ao menos 2 letras).",
    campo_longo: "Algum campo passou do tamanho permitido.",
    uf_invalida: "UF inválida: use 2 letras (ex.: BA).",
    id_invalido: "Identificador inválido.",
    nao_encontrado: "Não encontrado (talvez já tenha mudado).",
    ref_ambigua: "Referência ambígua.",
    nao_identificado: "Este despachante ainda não informou nome e CPF.",
    cpf_invalido: "CPF inválido. Confira os números.",
    cpf_em_uso: "Este CPF já pertence a outro despachante.",
    nome_invalido: "Informe o nome completo (nome e sobrenome, só letras).",
    nivel_invalido: "Nível inválido.",
    chave_invalida: "Chave desconhecida.",
    valor_invalido: "Valor inválido.",
    data_invalida: "Data inválida.",
    link_falhou: "Não foi possível gerar o link agora.",
    falha_banco: "Erro no banco de dados.",
    falha_auth: "Erro no serviço de contas.",
    interno: "Erro interno.",
    rede: "Sem conexão com o servidor.",
  };
  class ErroApi extends Error { constructor(codigo, status) { super(codigo); this.codigo = codigo; this.status = status || 0; } }
  const textoErro = (e) => ERROS[e?.codigo] || "Algo deu errado. Tente de novo.";

  async function api(acao, params = {}) {
    const { data } = await sb.auth.getSession();
    if (!data?.session) throw new ErroApi("nao_autorizado", 401);
    let r;
    try {
      r = await fetch(`${BASE}/functions/v1/admin-api`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${data.session.access_token}`, apikey: KEY },
        body: JSON.stringify({ ...params, acao }),
      });
    } catch { throw new ErroApi("rede"); }
    let j = null;
    try { j = await r.json(); } catch { /* sem corpo */ }
    if (!r.ok || !j?.ok) throw new ErroApi(j?.erro || `http_${r.status}`, r.status);
    return j.dados;
  }

  // ---------- peças de interface ----------
  let toastEl = null, toastTimer = 0;
  function aviso(texto, tipo = "okm") {
    toastEl?.remove();
    toastEl = h("div", { class: `toast msg ${tipo}`, role: "status" }, texto);
    document.body.append(toastEl);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl?.remove(), 6000);
  }
  function erro(e) {
    if (e?.codigo === "nao_autorizado") { sb.auth.signOut().finally(() => telaLogin("Sessão expirada. Entre de novo.")); return; }
    if (e?.codigo === "mfa_necessario") { iniciar(); return; }
    aviso(textoErro(e), "err");
  }
  function botao(rotulo, cls, fn) {
    const b = h("button", { class: cls, type: "button" }, rotulo);
    b.addEventListener("click", async () => {
      b.disabled = true;
      try { await fn(); } catch (e) { erro(e); } finally { b.disabled = false; }
    });
    return b;
  }
  // rodapé das listas de 50 em 50; mudar(-1 ou +1) troca de página
  function paginacao(total, nome, pagina, mudar) {
    const paginas = Math.max(1, Math.ceil(total / 50));
    return h("div", { class: "pag" }, `${num(total)} ${nome} · página ${pagina + 1} de ${paginas}`,
      h("button", { class: "sec sm", type: "button", disabled: pagina === 0, on: { click: () => mudar(-1) } }, "Anterior"),
      h("button", { class: "sec sm", type: "button", disabled: pagina + 1 >= paginas, on: { click: () => mudar(1) } }, "Próxima"));
  }
  const pill = (t, cls) => h("span", { class: `pill ${cls || ""}` }, t);
  const kpi = (l, val, s, alerta, para) => h(para ? "a" : "div", { class: `kpi ${alerta ? "alerta" : ""} ${para ? "liga" : ""}`, href: para || null }, h("div", { class: "l" }, l), h("div", { class: "v" }, typeof val === "string" ? val : num(val)), h("div", { class: "s" }, s || "\u00a0"));
  // o assunto escolhido vem no endereço (ex.: #/usuarios?filtro=banidos)
  const param = (nome) => new URLSearchParams(location.hash.split("?")[1] || "").get(nome);
  const quadro = (para, ...filhos) => h(para ? "a" : "div", { class: `cartao ${para ? "liga" : ""}`, href: para || null }, ...filhos);
  const centavos = (n) => Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  const abertas = [];
  const fecharJanelas = () => { for (const fechar of [...abertas]) fechar(); };
  function janela(titulo, corpo, { larga = false, botoes = [] } = {}) {
    const antes = document.activeElement;
    const fundo = h("div", { class: "fundo" });
    const fechar = () => { if (!fundo.isConnected) return; fundo.remove(); abertas.splice(abertas.indexOf(fechar), 1); antes?.focus?.(); };
    const x = h("button", { class: "sec sm", type: "button", "aria-label": "Fechar", on: { click: fechar } }, "Fechar");
    const jan = h("div", { class: `janela ${larga ? "larga" : ""}`, role: "dialog", "aria-modal": "true" },
      h("div", { class: "cab" }, h("h1", {}, titulo), x), corpo, botoes.length ? h("div", { class: "rod" }, botoes) : null);
    fundo.append(jan);
    fundo.addEventListener("mousedown", (ev) => { if (ev.target === fundo) fechar(); });
    // resposta que chega depois de a sessão cair não pode abrir nada por cima do login
    if (!root.querySelector(".shell")) return { fechar, el: jan };
    document.body.append(fundo);
    abertas.push(fechar);
    x.focus();
    return { fechar, el: jan };
  }
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && abertas.length) abertas.at(-1)(); });

  function confirmar(titulo, texto, rotulo = "Confirmar", perigo = false) {
    return new Promise((resolver) => {
      let decidido = false;
      const fim = (v) => { if (!decidido) { decidido = true; resolver(v); } };
      const j = janela(titulo, h("p", {}, texto), {
        botoes: [
          h("button", { class: "sec", type: "button", on: { click: () => { fim(false); j.fechar(); } } }, "Cancelar"),
          h("button", { class: perigo ? "bad" : "", type: "button", on: { click: () => { fim(true); j.fechar(); } } }, rotulo),
        ],
      });
      if (!j.el.isConnected) return fim(false);
      new MutationObserver((_, o) => { if (!j.el.isConnected) { fim(false); o.disconnect(); } }).observe(document.body, { childList: true });
    });
  }

  function tabela(colunas, linhas, aoClicar) {
    if (!linhas.length) return h("div", { class: "tabela" }, h("div", { class: "vazio" }, "Nada por aqui."));
    return h("div", { class: "tabela" }, h("table", {},
      h("thead", {}, h("tr", {}, colunas.map((c) => h("th", {}, c[0])))),
      h("tbody", {}, linhas.map((l) => {
        const tr = h("tr", { class: aoClicar ? "clicavel" : null }, colunas.map((c) => h("td", {}, c[1](l))));
        if (aoClicar) tr.addEventListener("click", () => aoClicar(l));
        return tr;
      }))));
  }
  async function com(c, fn) {
    c.replaceChildren(h("p", { class: "muted" }, "Carregando…"));
    try { await fn(); } catch (e) {
      if (!c.isConnected) return;
      if (e?.codigo === "nao_autorizado" || e?.codigo === "mfa_necessario") return erro(e);
      c.replaceChildren(h("div", { class: "msg err" }, textoErro(e)));
    }
  }
  const campo = (rotulo, input) => h("div", {}, h("label", {}, rotulo), input);

  // ---------- entrada: senha + segundo fator ----------
  let eu = null;
  function caixaCentral(...filhos) {
    fecharJanelas(); // saiu do painel (sessão caiu, inatividade, segundo fator): janela com dado pessoal não fica por cima
    root.replaceChildren(h("div", { class: "centro" }, h("img", { class: "logo", src: "logo.png", alt: "VTG" }), h("div", { class: "caixa" }, filhos),
      h("p", { class: "rodape-pub" }, "Acesso restrito a administradores. Toda ação fica registrada com data, conta e endereço de rede.")));
  }
  function telaLogin(aviso0) {
    eu = null;
    const aviso1 = h("div", {});
    const email = h("input", { type: "email", name: "email", autocomplete: "username", required: true, maxlength: "254" });
    const senha = h("input", { type: "password", name: "senha", autocomplete: "current-password", required: true, maxlength: "200" });
    const entrar = h("button", { type: "submit" }, "Entrar");
    const f = h("form", {}, h("h1", {}, "Administração VTG"), campo("E-mail", email), campo("Senha", senha), h("p", {}), entrar, aviso1,
      // a troca de senha é feita no portal (mesma conta); lá a conta com autenticador também pede o código
      h("p", { class: "small" }, h("a", { href: "https://www.vtgmotors.com.br/despachante/?recuperar" }, "Esqueci minha senha")));
    if (aviso0) aviso1.append(h("div", { class: "msg warn" }, aviso0));
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault(); entrar.disabled = true; aviso1.replaceChildren();
      const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: senha.value });
      senha.value = "";
      if (error) { aviso1.append(h("div", { class: "msg err" }, "E-mail ou senha incorretos.")); entrar.disabled = false; return; }
      iniciar();
    });
    caixaCentral(f);
    email.focus();
  }

  const sairDaConta = async () => { await sb.auth.signOut(); telaLogin(); };
  function pedirCodigo(titulo, intro, extra, aoConfirmar) {
    const aviso1 = h("div", {});
    const cod = h("input", { class: "codigo", name: "codigo", inputmode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]{6}", maxlength: "6", required: true });
    const ok = h("button", { type: "submit" }, "Confirmar");
    const f = h("form", {}, h("h1", {}, titulo), h("p", { class: "muted small" }, intro), extra, campo("Código de 6 dígitos", cod), h("p", {}), ok, " ",
      h("button", { class: "sec", type: "button", on: { click: sairDaConta } }, "Cancelar"), aviso1);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault(); ok.disabled = true; aviso1.replaceChildren();
      const certo = await aoConfirmar(cod.value.trim());
      if (!certo) { aviso1.append(h("div", { class: "msg err" }, "Código incorreto ou vencido. Aguarde o próximo e tente de novo.")); cod.value = ""; ok.disabled = false; cod.focus(); return; }
      iniciar();
    });
    caixaCentral(f);
    cod.focus();
  }

  async function telaDesafio(fatorId) {
    pedirCodigo("Segundo fator", "Abra o aplicativo autenticador no celular e digite o código atual do VTG Admin.", null, async (code) => {
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: fatorId, code });
      return !error;
    });
  }
  async function telaCadastrarFator() {
    const { data: lista } = await sb.auth.mfa.listFactors();
    for (const f of lista?.all ?? []) if (f.status !== "verified") await sb.auth.mfa.unenroll({ factorId: f.id }); // cadastro abandonado
    const { data, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: `VTG Admin ${Date.now()}` });
    if (error || !data?.totp) { caixaCentral(h("h1", {}, "Segundo fator"), h("div", { class: "msg err" }, "Não foi possível iniciar o cadastro. Tente de novo."),
      h("p", {}), h("button", { type: "button", on: { click: () => iniciar() } }, "Tentar de novo")); return; }
    const segredo = (data.totp.secret || "").replace(/(.{4})/g, "$1 ").trim();
    pedirCodigo("Ative o segundo fator",
      "Este painel exige um código do celular além da senha. Leia o QR code com um aplicativo autenticador (Google Authenticator, 1Password, Authy…) e digite o código que ele mostrar.",
      h("div", {}, h("img", { class: "qr", src: data.totp.qr_code, alt: "QR code do segundo fator" }), h("p", { class: "muted small" }, "Se não conseguir ler o QR code, digite esta chave no aplicativo:"), h("code", { class: "segredo mono" }, segredo)),
      async (code) => { const { error: e2 } = await sb.auth.mfa.challengeAndVerify({ factorId: data.id, code }); return !e2; });
  }
  async function garantirAal2() {
    const { data: a } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (a?.currentLevel === "aal2") return true;
    const { data: f } = await sb.auth.mfa.listFactors();
    const totp = (f?.totp ?? []).find((x) => x.status === "verified");
    if (totp) await telaDesafio(totp.id); else await telaCadastrarFator();
    return false;
  }
  async function iniciar() {
    const { data } = await sb.auth.getSession();
    if (!data?.session) return telaLogin();
    if (!(await garantirAal2())) return;
    try { eu = await api("eu"); } catch (e) {
      if (e.codigo === "proibido") {
        return caixaCentral(h("h1", {}, "Conta sem acesso"), h("p", {}, "Entrar deu certo, mas esta conta não está autorizada como administradora do VTG."),
          h("p", { class: "muted small" }, "Se você deveria ter acesso, peça ao dono para liberar este e-mail. O segundo fator já ficou ativo."), h("p", {}),
          h("button", { type: "button", on: { click: sairDaConta } }, "Sair"));
      }
      if (e.codigo === "nao_autorizado") { await sb.auth.signOut(); return telaLogin("Sessão expirada. Entre de novo."); }
      return caixaCentral(h("h1", {}, "Não foi possível entrar"), h("div", { class: "msg err" }, textoErro(e)), h("p", {}),
        h("button", { type: "button", on: { click: () => iniciar() } }, "Tentar de novo"));
    }
    montar();
  }

  // ---------- estrutura e rotas ----------
  const MENU = [
    ["painel", "Painel", 1], ["uso", "Uso e consultas", 1], ["consultas", "Consultas por usuário", 2], ["financeiro", "Assinaturas", 1], ["margem", "Margem de lucro", 3], ["custos", "Custos", 3], ["infra", "Infraestrutura", 3], ["usuarios", "Usuários", 1], ["empresas", "Empresas (histórico)", 3], ["despachantes", "Despachantes", 1], ["vinculos", "Vínculos e pacotes", 1],
    ["wvtg", "W-VTG", 1], ["config", "Configurações", 1], ["admins", "Administradores", 3], ["auditoria", "Auditoria", 3],
  ];
  const TELAS = {};
  function montar() {
    const nav = h("nav", { class: "nav" }, MENU.filter((m) => NV[eu.nivel] >= m[2]).map((m) => h("a", { href: `#/${m[0]}`, "data-r": m[0] }, m[1])));
    const sair = h("button", { class: "sec sm", type: "button", on: { click: sairDaConta } }, "Sair");
    root.replaceChildren(h("div", { class: "shell" },
      h("aside", { class: "side" }, h("img", { class: "logo", src: "logo.png", alt: "VTG" }), h("div", { class: "tag" }, "Administração"), nav,
        h("div", { class: "eu" }, h("b", {}, eu.email), NIVEL_TXT[eu.nivel] || eu.nivel, sair)),
      h("main", { class: "main" }, h("div", { class: "topo" }, h("div", {}, h("h1", { id: "titulo" }), h("p", { id: "sub" })), h("button", { class: "sec sm so-mobile", type: "button", on: { click: sairDaConta } }, "Sair")), h("div", { class: "conteudo", id: "conteudo" }))));
    rotear();
  }
  function rotear() {
    if (!eu) return;
    let r = (location.hash || "#/painel").replace(/^#\/?/, "").split("?")[0];
    const item = MENU.find((m) => m[0] === r && NV[eu.nivel] >= m[2]);
    if (!item) { location.hash = "#/painel"; return; }
    for (const a of document.querySelectorAll(".nav a")) a.classList.toggle("ativo", a.dataset.r === r);
    $("#titulo").textContent = item[1];
    $("#sub").textContent = "";
    const c = $("#conteudo");
    TELAS[r](c);
  }
  window.addEventListener("hashchange", rotear);

  // ---------- painel ----------
  function ultimosDias(n) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      out.push(d.toLocaleDateString("en-CA", { timeZone: "America/Bahia" }));
    }
    return out;
  }
  function graficoConsultas(serie, n = 14) {
    const dias = ultimosDias(n), mapa = new Map((serie || []).map((x) => [String(x.dia).slice(0, 10), x]));
    const dados = dias.map((d) => ({ d, t: Number(mapa.get(d)?.total || 0), c: Number(mapa.get(d)?.cache || 0) }));
    const max = Math.max(1, ...dados.map((x) => x.t));
    const W = 560, H = 170, base = 140, alt = 110, passo = 540 / n, lar = passo * 0.7, pular = Math.ceil(n / 14);
    const svg = h("svg:svg", { class: "grafico", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Consultas de placa nos últimos ${n} dias` });
    dados.forEach((x, i) => {
      const xx = 10 + i * passo, ht = Math.round((x.t / max) * alt), hc = Math.round((x.c / max) * alt);
      svg.append(h("svg:rect", { class: "b1", x: xx, y: base - ht, width: lar, height: ht, rx: 3 }));
      if (hc) svg.append(h("svg:rect", { class: "b2", x: xx, y: base - hc, width: lar, height: hc, rx: 3 }));
      if (n <= 14) svg.append(h("svg:text", { x: xx + lar / 2, y: base - ht - 4, "text-anchor": "middle" }, x.t || ""));
      if (i % pular === 0) svg.append(h("svg:text", { x: xx + lar / 2, y: base + 14, "text-anchor": "middle" }, x.d.slice(8, 10) + "/" + x.d.slice(5, 7)));
    });
    return svg;
  }
  TELAS.painel = (c) => com(c, async () => {
    const r = await api("resumo");
    if (!c.isConnected) return;
    const u = r.usuarios, v = r.vinculos || {}, p = r.pacotes, w = r.wvtg;
    const totalMb = (r.armazenamento || []).reduce((a, b) => a + Number(b.mb || 0), 0), maxMb = Math.max(1, ...(r.armazenamento || []).map((b) => Number(b.mb || 0)));
    const totalConsultas = (r.consultas_14d || []).reduce((a, b) => a + Number(b.total || 0), 0);
    c.replaceChildren(
      h("div", { class: "kpis" },
        kpi("Contas", u.total, `${num(u.com_login)} com login · ${num(u.anonimos)} sem login`, false, u.total > 0 && "#/usuarios"),
        kpi("Ativas em 7 dias", u.ativos_7d, `${num(u.novos_7d)} novas em 7 dias`, false, u.ativos_7d > 0 && "#/uso?dias=7"),
        kpi("Despachantes", r.despachantes.escritorios, `${num(r.despachantes.verificados)} verificados`, false, r.despachantes.escritorios > 0 && "#/despachantes"),
        kpi("Vínculos ativos", v.ativo || 0, `${num(v.pendente || 0)} aguardando aprovação`, false, (v.ativo || v.pendente) && "#/vinculos"),
        kpi("Pacotes", p.total, `${num(p.revogados)} revogados`, false, p.total > 0 && "#/vinculos?aba=pacotes"),
        kpi("Anúncios W-VTG", w.anuncios, `${num(w.publicados)} publicados · ${num(w.lojas)} lojas`, false, w.anuncios > 0 && "#/wvtg?aba=anuncios"),
        kpi("Denúncias", w.denuncias, "no W-VTG", w.denuncias > 0, w.denuncias > 0 && "#/wvtg?aba=denuncias"),
        kpi("Conversas", r.chat.conversas, `${num(r.chat.mensagens_7d)} mensagens em 7 dias`, false, r.chat.conversas > 0 && "#/uso?dias=7"),
        kpi("Laudos", r.laudos.total, `${num(r.laudos.ultimos_7d)} em 7 dias`, false, r.laudos.total > 0 && "#/uso?dias=90"),
        kpi("Contas bloqueadas", u.banidos, "", u.banidos > 0, u.banidos > 0 && "#/usuarios?filtro=banidos")),
      h("div", { class: "grade2" },
        quadro(totalConsultas > 0 && "#/uso", h("h2", {}, `Consultas de placa · 14 dias (${num(totalConsultas)})`), graficoConsultas(r.consultas_14d),
          h("p", { class: "muted small" }, "Azul: total · verde: atendidas pelo cache (sem custo).")),
        h("div", {},
          quadro(p.total > 0 && "#/vinculos?aba=pacotes", h("h2", {}, "Pacotes por situação"),
            Object.keys(p.por_status || {}).length ? Object.entries(p.por_status).map(([k, n]) => pill(`${k}: ${num(n)}`, "azul")) : h("span", { class: "muted" }, "Nenhum ainda.")),
          h("div", { class: "cartao" }, h("h2", {}, `Armazenamento · ${num(Math.round(totalMb))} MB`),
            (r.armazenamento || []).map((b) => h("div", { class: "barra" }, h("span", {}, b.bucket), h("progress", { max: maxMb, value: Number(b.mb || 0) }), h("span", { class: "muted" }, `${num(b.mb)} MB · ${num(b.arquivos)}`)))))));
  });

  // ---------- uso e consultas ----------
  const TIPO_CONSULTA = { basica: "Placa", completa: "Completa", laudo: "Laudo cautelar" };
  TELAS.uso = (c) => {
    let dias = [7, 30, 90].includes(Number(param("dias"))) ? Number(param("dias")) : 30, pagina = 0;
    const corpo = h("div", {}), ultimas = h("div", {});
    const sel = h("select", {}, [7, 30, 90].map((v) => h("option", { value: v, selected: v === dias }, `Últimos ${v} dias`)));
    sel.addEventListener("change", () => { dias = Number(sel.value); carregar(); });
    function carregar() {
      return com(corpo, async () => {
        const r = await api("uso_detalhe", { dias });
        if (!corpo.isConnected || r.dias !== dias) return;
        const k = r.consultas, max = Math.max(1, ...r.funcoes.map((f) => f.total));
        corpo.replaceChildren(
          h("div", { class: "kpis" },
            kpi("Consultas de placa", k.total, `${num(k.basica)} simples · ${num(k.completa)} completas · ${num(k.laudo)} de laudo`),
            kpi("Consultas pagas", k.pagas, "foram ao fornecedor"),
            kpi("Atendidas pelo cache", k.cache, "sem custo"),
            kpi("Contas ativas", r.contas_ativas, "usaram alguma função")),
          h("div", { class: "cartao" }, h("h2", {}, "Funções mais usadas"),
            r.funcoes.length ? r.funcoes.map((f) => h("div", { class: "barra uso" }, h("span", {}, f.funcao), h("progress", { max, value: f.total }),
              h("span", {}, h("b", {}, num(f.total)), h("span", { class: "muted" }, ` · ${num(f.contas)} conta(s) · antes ${num(f.anterior)}`)))) : h("span", { class: "muted" }, "Nada no período."),
            h("p", { class: "muted small" }, "\"Antes\" é o período anterior de mesmo tamanho. Entram só ações que chegam ao servidor; telas apenas abertas não são medidas. Despesas e vendas contam pela data lançada.")),
          h("div", { class: "grade2" },
            h("div", { class: "cartao" }, h("h2", {}, "Consultas por dia"), graficoConsultas(r.por_dia, dias), h("p", { class: "muted small" }, "Azul: total · verde: atendidas pelo cache.")),
            h("div", { class: "cartao" }, h("h2", {}, "Quem mais consulta"),
              tabela([["Conta", (q) => [q.nome, q.master ? pill("Master", "warn") : null]], ["Total", (q) => num(q.total)], ["Pagas", (q) => num(q.pagas)]], r.quem_consulta))));
      });
    }
    function listar() {
      return com(ultimas, async () => {
        const r = await api("consultas_listar", { pagina });
        if (!ultimas.isConnected) return;
        ultimas.replaceChildren(tabela([
          ["Quando", (x) => dt(x.em)], ["Conta", (x) => x.nome], ["Placa", (x) => h("span", { class: "mono" }, x.placa)],
          ["Tipo", (x) => TIPO_CONSULTA[x.tipo] || x.tipo], ["Origem", (x) => x.cache ? pill("cache", "ok") : pill("paga", "azul")],
        ], r.itens), paginacao(r.total, "consulta(s)", pagina, (d) => { pagina += d; listar(); }));
      });
    }
    c.replaceChildren(h("div", { class: "ferramentas" }, sel), corpo, h("h2", {}, "Consultas feitas"), ultimas);
    carregar(); listar();
  };

  // ---------- assinaturas ----------
  TELAS.financeiro = (c) => com(c, async () => {
    const [r, lista] = await Promise.all([api("financeiro_resumo"), api("assinantes_listar")]);
    if (!c.isConnected) return;
    // r.preco só existe antes do SQL 53 (plano único)
    const bruta = r.receita_centavos != null ? r.receita_centavos / 100 : r.assinantes * r.preco, liquida = bruta * (1 - r.taxa_apple), pagas = r.consultas_pagas_30d;
    const maxSemana = Math.max(1, ...r.cadastros_semana.map((s) => s.total));
    const maxPagas = Math.max(1, pagas.basica, pagas.completa, pagas.laudo);
    const agora = Date.now();
    c.replaceChildren(
      h("div", { class: "kpis" },
        kpi("Assinantes ativos", r.assinantes, `${num(r.vencidas)} vencida(s)`),
        kpi("Receita mensal estimada", centavos(bruta), r.por_plano ? r.por_plano.map((p) => `${num(p.assinantes)} ${p.nome}`).join(" · ") : `${centavos(r.preco)} por assinante`),
        r.avulsos_30d_centavos != null ? kpi("Compras avulsas em 30 dias", centavos(r.avulsos_30d_centavos / 100), "laudos, históricos e consultas") : null,
        kpi("Depois da Apple", centavos(liquida), `comissão de ${Math.round(r.taxa_apple * 100)}%, antes de impostos`),
        kpi("Em teste agora", r.em_teste, `teste de ${r.dias_teste} dias`),
        kpi("Teste acaba em 3 dias", r.teste_acaba_3d, "hora de chamar", r.teste_acaba_3d > 0),
        kpi("Teste encerrado sem assinar", r.teste_encerrado, `de ${num(r.contas)} contas com login`),
        kpi("Masters", r.masters, "acesso sem cobrança")),
      h("div", { class: "grade2" },
        h("div", { class: "cartao" }, h("h2", {}, "Cadastros por semana"),
          r.cadastros_semana.length ? r.cadastros_semana.map((s) => h("div", { class: "barra" }, h("span", {}, s.semana.slice(8, 10) + "/" + s.semana.slice(5, 7)), h("progress", { max: maxSemana, value: s.total }), h("span", { class: "muted" }, num(s.total)))) : h("span", { class: "muted" }, "Nenhum nas últimas 8 semanas.")),
        h("div", { class: "cartao" }, h("h2", {}, "Custo: consultas pagas em 30 dias"),
          [["Placa", pagas.basica], ["Completa", pagas.completa], ["Laudo", pagas.laudo]].map(([t, n]) => h("div", { class: "barra" }, h("span", {}, t), h("progress", { max: maxPagas, value: n }), h("span", {}, num(n)))),
          h("p", { class: "muted small" }, "Multiplique pelo preço que o fornecedor cobra por consulta para achar o custo."))),
      h("h2", {}, "Assinaturas registradas"),
      tabela([
        ["Conta", (a) => a.nome], ["Plano", (a) => a.plano || "—"], ["Válida até", (a) => dt(a.validade)],
        ["Situação", (a) => new Date(a.validade).getTime() > agora ? pill("Ativa", "ok") : pill("Vencida", "bad")],
        ["Ambiente", (a) => a.ambiente === "producao" ? "App Store" : pill("teste", "warn")], ["Desde", (a) => dt(a.desde)],
      ], lista),
      h("p", { class: "muted small" }, `A assinatura entra aqui pelo comprovante assinado pela Apple, conferido no servidor. Os valores são estimativas: o que a Apple pagou de fato está no App Store Connect.${r.assinaturas_de_teste ? ` Há ${num(r.assinaturas_de_teste)} assinatura(s) de teste, fora da receita.` : ""}`));
  });

  // ---------- margem de lucro ----------
  // Os custos vêm do servidor (só o dono); aqui fica apenas a conta.
  const TAXAS_APPLE = [[0.26, "26% (padrão: 21% da loja + 5% do pagamento)"], [0.15, "15% (Small Business Program: 10% + 5%)"]];
  const NOME_AVULSO = { laudo: ["laudo", "laudos"], historico: ["histórico", "históricos"], consulta: ["consulta", "consultas"] };
  const contaDaMargem = (preco, custo, taxa) => {
    const apple = preco * taxa, recebe = preco - apple, lucro = recebe - custo;
    return { preco, apple, recebe, custo, lucro, margem: preco ? lucro / preco : 0 };
  };
  TELAS.margem = (c) => com(c, async () => {
    const r = await api("margem_listar");
    if (!c.isConnected) return;
    $("#sub").textContent = "Quanto sobra de cada plano e compra avulsa, depois da Apple e dos fornecedores.";
    let v = { ...r.valores };
    const saida = h("div", {});
    const valor = (cent) => dinheiro(Math.round(cent));
    const sobra = (cent) => (Math.round(cent) < 0 ? pill(valor(cent), "bad") : h("b", {}, valor(cent)));
    const pct = (x) => `${Math.round(x * 100)}%`;
    const plano = (codigo) => r.planos.find((p) => p.codigo === codigo);
    const custoPlano = (p, fracao = 1, consulta = v.consulta_centavos) =>
      ((p.consultas || 0) * consulta + (p.laudos || 0) * v.laudo_centavos + (p.historicos || 0) * v.historico_centavos) * fracao;
    const cotas = (p) => [["consulta", p.consultas], ["laudo", p.laudos], ["historico", p.historicos]].filter(([, n]) => n).map(([k, n]) => `${num(n)} ${NOME_AVULSO[k][n > 1 ? 1 : 0]}`).join(" · ");
    const assinantes = (p) => r.assinantes.find((a) => a.codigo === p.codigo)?.assinantes ?? 0;

    function desenhar() {
      const completas = v.completa_centavos != null;
      const linhas = r.planos.filter((p) => p.preco_centavos > 0).map((p) => ({
        p,
        tudo: contaDaMargem(p.preco_centavos, custoPlano(p), v.taxa_apple),
        metade: contaDaMargem(p.preco_centavos, custoPlano(p, 0.5), v.taxa_apple),
        completa: completas ? contaDaMargem(p.preco_centavos, custoPlano(p, 1, v.completa_centavos), v.taxa_apple) : null,
      }));
      const noVermelho = linhas.filter((l) => Math.round(l.tudo.lucro) < 0).map((l) => l.p.nome);
      const estimado = linhas.reduce((t, l) => t + assinantes(l.p) * l.metade.lucro, 0);
      const pagantes = linhas.reduce((t, l) => t + assinantes(l.p), 0);
      const gratuito = plano("gratuito"), teste = plano("teste");
      const gratisMes = gratuito ? Math.round((gratuito.consultas || 0) * 52 / 12) : 0;
      const densa = (t) => { t.classList.add("densa"); return t; };
      saida.replaceChildren();
      juntar(saida, [
        h("div", { class: "kpis" }, linhas.map((l) => kpi(`${l.p.nome} · ${valor(l.p.preco_centavos)} por mês`, valor(l.tudo.lucro),
          `lucro usando a cota toda · usando metade: ${valor(l.metade.lucro)} · sem usar: ${valor(l.tudo.recebe)}`, Math.round(l.tudo.lucro) < 0))),
        noVermelho.length ? h("div", { class: "msg warn" }, `Com a taxa de ${pct(v.taxa_apple)}, ${noVermelho.join(" e ")} ${noVermelho.length > 1 ? "dão" : "dá"} prejuízo se o assinante usar a cota toda.${v.taxa_apple > 0.15 ? " O Small Business Program da Apple (inscrição gratuita na sua conta de desenvolvedor) baixa a taxa para 15%." : ""}`) : null,
        secao("Planos, por assinante no mês"),
        densa(tabela([
          ["Plano", (l) => h("div", { class: "texto curto" }, h("b", {}, l.p.nome), h("div", { class: "muted small" }, cotas(l.p)))],
          ["Preço", (l) => valor(l.tudo.preco)], ["Apple", (l) => valor(l.tudo.apple)], ["Recebe", (l) => valor(l.tudo.recebe)],
          ["Custo", (l) => valor(l.tudo.custo)], ["Lucro", (l) => sobra(l.tudo.lucro)], ["Margem", (l) => pct(l.tudo.margem)],
          ["Na metade", (l) => sobra(l.metade.lucro)],
          ...(completas ? [["Só completas", (l) => sobra(l.completa.lucro)]] : []),
          ["Assin.", (l) => num(assinantes(l.p))],
        ], linhas)),
        nota(`Custo, lucro e margem contam a cota usada toda; "Na metade" é o lucro usando metade dela.${completas ? ' "Só completas" é o lucro se todas as consultas da cota forem completas.' : ""} "Assin." são os assinantes de hoje.`),
        pagantes ? nota(`Lucro estimado no mês com os ${num(pagantes)} assinante(s) de hoje, usando metade da cota: ${valor(estimado)}.`) : null,
        secao("Compras avulsas, por venda"),
        tabela([
          ["Compra", (a) => h("b", {}, `${a.item === "consulta" ? "+" : ""}${num(a.quantidade)} ${NOME_AVULSO[a.item]?.[a.quantidade > 1 ? 1 : 0] ?? a.item}`)],
          ["Preço", (a) => valor(a.preco)], ["Apple", (a) => valor(a.apple)], ["Recebe", (a) => valor(a.recebe)],
          ["Custo", (a) => valor(a.custo)], ["Lucro", (a) => sobra(a.lucro)], ["Margem", (a) => pct(a.margem)],
        ], r.avulsos.map((a) => ({ ...a, ...contaDaMargem(a.preco_centavos, a.quantidade * (v[`${a.item}_centavos`] || 0), v.taxa_apple) }))),
        secao("Quem não paga (só custo)"),
        tabela([["Quem", (l) => h("b", {}, l[0])], ["Pode usar", (l) => l[1]], ["Custa até", (l) => l[2]]], [
          gratuito ? ["Conta gratuita, por mês", `cerca de ${num(gratisMes)} consultas (${num(gratuito.consultas)} por semana)`, valor(gratisMes * v.consulta_centavos)] : null,
          teste ? ["Teste de 7 dias, uma vez por conta", cotas(teste), valor(custoPlano(teste))] : null,
        ].filter(Boolean)),
      ]);
    }

    const entrada = (cent) => h("input", { inputmode: "decimal", autocomplete: "off", maxlength: "10", value: cent == null ? "" : (cent / 100).toFixed(2).replace(".", ",") });
    const opcoes = TAXAS_APPLE.some(([k]) => k === v.taxa_apple) ? TAXAS_APPLE : [...TAXAS_APPLE, [v.taxa_apple, pct(v.taxa_apple)]];
    const taxa = h("select", {}, opcoes.map(([k, t]) => h("option", { value: String(k), selected: k === v.taxa_apple }, t)));
    const campos = { consulta_centavos: entrada(v.consulta_centavos), completa_centavos: entrada(v.completa_centavos), laudo_centavos: entrada(v.laudo_centavos), historico_centavos: entrada(v.historico_centavos) };
    campos.completa_centavos.setAttribute("placeholder", "veja na API Placas");
    const avisoForm = h("div", {});
    const ler = () => {
      const novo = { taxa_apple: Number(taxa.value) };
      for (const [k, el] of Object.entries(campos)) {
        const cent = paraCentavos(el.value);
        if (cent === undefined || (cent === null && k !== "completa_centavos") || cent > 100000) return null;
        novo[k] = cent;
      }
      return novo;
    };
    const recalcular = () => {
      const novo = ler();
      avisoForm.replaceChildren();
      if (!novo) { avisoForm.append(h("div", { class: "msg err" }, "Valor inválido. Use, por exemplo, 6,25.")); return; }
      v = novo;
      desenhar();
    };
    for (const el of Object.values(campos)) el.addEventListener("input", recalcular);
    taxa.addEventListener("change", recalcular);
    const salvar = botao("Salvar valores", "sm", async () => {
      const novo = ler();
      if (!novo) return recalcular();
      await api("margem_salvar", novo);
      aviso("Valores salvos.");
    });
    const form = h("div", { class: "cartao" },
      campo("Taxa da Apple", taxa),
      h("div", { class: "linha2" }, campo("Consulta de placa (R$)", campos.consulta_centavos), campo("Consulta completa (R$)", campos.completa_centavos)),
      h("div", { class: "linha2" }, campo("Laudo (R$)", campos.laudo_centavos), campo("Histórico de proprietários (R$)", campos.historico_centavos)),
      avisoForm, h("p", {}, salvar),
      nota("Conta: preço − taxa da Apple − custo dos fornecedores. Margem = lucro ÷ preço. Antes de impostos; os custos fixos estão em Custos e não entram aqui. Como a cota zera no dia 1º, quem assina no fim do mês pode usar duas cotas em poucos dias. Os 15% também valem para assinaturas depois do primeiro ano."));

    desenhar();
    c.replaceChildren(saida, secao("Valores usados na conta"), form);
  });

  // ---------- usuários ----------
  const nomeConta = (u) => u.escritorio || u.nome_anunciante || u.nome_usuario || "(sem nome)";
  TELAS.usuarios = (c) => {
    const estado = { busca: "", filtro: param("filtro") === "banidos" ? "banidos" : "todos", pagina: 0 };
    const caixa = h("input", { type: "search", placeholder: "Buscar por nome, e-mail, telefone ou ID", maxlength: "100" });
    const filtro = h("select", {}, [["todos", "Todas as contas"], ["com_login", "Com login"], ["anonimos", "Sem login"], ["despachantes", "Despachantes"], ["masters", "Masters"], ["banidos", "Bloqueadas"]].map(([v, t]) => h("option", { value: v }, t)));
    const lista = h("div", {});
    filtro.value = estado.filtro;
    async function carregar() {
      lista.replaceChildren(h("p", { class: "muted" }, "Carregando…"));
      try {
        const r = await api("usuarios_listar", { busca: estado.busca, filtro: estado.filtro, pagina: estado.pagina });
        if (!lista.isConnected) return;
        lista.replaceChildren(
          tabela([
            ["Nome", (u) => [nomeConta(u), h("br"), u.banido ? pill("Bloqueada", "bad") : null, u.master ? pill("Master", "warn") : null, u.concedido_ate ? pill(`${nomeDoPerfil(u.concedido_plano)}: ${diasQueRestam(u.concedido_ate)} d`, "prata") : null, (u.papeis || []).map((p) => pill(p, "azul"))]],
            ["E-mail", (u) => u.email || h("span", { class: "muted" }, u.anonimo ? "sem login" : "—")],
            ["Telefone", (u) => u.telefone || "—"], ["Criada", (u) => dt(u.criado_em)], ["Último acesso", (u) => dt(u.ultimo_acesso)],
          ], r.itens, (u) => detalheUsuario(u.id, carregar)),
          paginacao(r.total, "conta(s)", estado.pagina, (d) => { estado.pagina += d; carregar(); }));
      } catch (e) { if (lista.isConnected) { lista.replaceChildren(h("div", { class: "msg err" }, textoErro(e))); erro(e); } }
    }
    const buscar = () => { estado.busca = caixa.value.trim(); estado.filtro = filtro.value; estado.pagina = 0; carregar(); };
    caixa.addEventListener("keydown", (ev) => { if (ev.key === "Enter") buscar(); });
    filtro.addEventListener("change", buscar);
    c.replaceChildren(h("div", { class: "ferramentas" }, caixa, filtro, h("button", { type: "button", on: { click: buscar } }, "Buscar")), h("p", { class: "muted small" }, "As buscas por conta ficam registradas na auditoria."), lista);
    carregar();
  };

  // perfil concedido por alguns dias: o plano da conta e o formulário
  const PERFIS = { essencial: "Essencial", premium: "Premium", platinum: "Platinum", livre: "Sem limite" };
  const nomeDoPerfil = (p) => PERFIS[p] || PERFIS.premium;
  const UM_DIA = 86400000;
  const diasQueRestam = (ate) => Math.max(1, Math.ceil((new Date(ate).getTime() - Date.now()) / UM_DIA));
  const PLANO_DO_PRODUTO = { "com.leandroazi.giro.essencial.mensal": "Essencial", "com.leandroazi.giro.premium.mensal": "Premium", "com.leandroazi.giro.platinum.mensal": "Platinum" };
  function planoDaConta(d) {
    const agora = Date.now(), vale = (iso) => !!iso && new Date(iso).getTime() > agora;
    const assinante = d.assinatura?.ambiente === "producao" && vale(d.assinatura.validade);
    const concedido = vale(d.concedido?.ate) ? d.concedido : null;
    const testeAte = new Date(new Date(d.conta.criado_em).getTime() + 7 * UM_DIA).toISOString();
    const adm = !!d.admin?.ativo;
    const texto = adm ? "Administrador, sem limites"
      : d.master ? "Master, sem limites"
      : assinante ? `Assinante ${PLANO_DO_PRODUTO[d.assinatura.produto] || ""} até ${dt(d.assinatura.validade)}`
      : concedido ? [pill(`${nomeDoPerfil(concedido.plano)} concedido: restam ${diasQueRestam(concedido.ate)} dia(s)`, "prata"), h("div", { class: "small muted" }, `Até ${dt(concedido.ate)} · última concessão: ${concedido.dias} dia(s) em ${dt(concedido.concedido_em)}`)]
      : d.conta.anonimo ? "Grátis (sem login)"
      : vale(testeAte) ? `Teste de 7 dias até ${dt(testeAte)}` : "Grátis";
    return { texto, concedido, pago: adm || d.master || assinante };
  }

  function formDias(id, nome, atual, aoSalvar) {
    const opcoes = Object.entries(PERFIS).filter(([k]) => k !== "livre" || eu.nivel === "dono");
    const escolhido = atual && opcoes.some(([k]) => k === atual.plano) ? atual.plano : "premium";
    const perfil = h("select", {}, opcoes.map(([k, t]) => h("option", { value: k, selected: k === escolhido }, t)));
    const dias = h("input", { type: "number", min: "1", max: "365", step: "1", required: true, value: "30", inputmode: "numeric" });
    const atalhos = h("div", { class: "atalhos" }, [7, 15, 30, 90].map((n) => h("button", { class: "sec sm", type: "button", on: { click: () => { dias.value = String(n); } } }, `${n} dias`)));
    const nota = h("div", {});
    const explicar = () => nota.replaceChildren(...[
      perfil.value === "livre" ? h("div", { class: "msg warn" }, "Sem limite: consultas, laudos e históricos sem cota, pagos com o seu saldo nos fornecedores.") : null,
      atual && perfil.value !== atual.plano ? h("div", { class: "msg warn" }, `Troca o ${nomeDoPerfil(atual.plano)} que a conta tem hoje: os ${diasQueRestam(atual.ate)} dia(s) restantes dele deixam de valer.`) : null].filter(Boolean));
    perfil.addEventListener("change", explicar); explicar();
    const aviso1 = h("div", {});
    const ok = h("button", { type: "submit" }, "Conceder");
    const f = h("form", {}, campo("Perfil", perfil), campo("Dias de uso", dias), atalhos, nota,
      h("p", { class: "muted small" }, "Os dias começam depois do teste de 7 dias e, no mesmo perfil, se somam ao que já foi concedido. O app mostra a coroa prata, o aviso e quantos dias restam."), aviso1, h("div", { class: "rod" }, ok));
    const j = janela(`Perfil e dias · ${nome}`, f);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault(); ok.disabled = true; aviso1.replaceChildren();
      try {
        const r = await api("usuario_conceder_dias", { id, dias: Number(dias.value), plano: perfil.value });
        j.fechar(); aviso(`${nomeDoPerfil(r.plano)} por ${r.dias} dia(s). Acesso até ${dt(r.ate)}.`); aoSalvar();
      } catch (e) { aviso1.append(h("div", { class: "msg err" }, textoErro(e))); ok.disabled = false; if (e.codigo === "nao_autorizado") erro(e); }
    });
    perfil.focus();
  }

  // tornar uma conta administradora, direto da tela dela
  function formAdm(id, nome, aoSalvar) {
    const nivel = h("select", {}, ["leitura", "admin", "dono"].map((n) => h("option", { value: n, selected: n === "admin" }, NIVEL_TXT[n])));
    const nomeAdm = h("input", { maxlength: "80", autocomplete: "off", value: nome });
    const aviso1 = h("div", {});
    const ok = h("button", { type: "submit" }, "Tornar ADM");
    const f = h("form", {}, campo("Nome", nomeAdm), campo("Nível no painel", nivel),
      h("p", { class: "muted small" }, "Em qualquer nível a conta ganha o Modo ADM no app e usa todas as funções sem limite. O nível diz o que ela pode fazer no painel, que pede e-mail, senha e o código do autenticador: conta que só entra com a Apple usa o Modo ADM no app, sem o painel."),
      aviso1, h("div", { class: "rod" }, ok));
    const j = janela(`Tornar administrador · ${nome}`, f);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault(); ok.disabled = true; aviso1.replaceChildren();
      try {
        await api("admin_adicionar", { id, nome: nomeAdm.value, nivel: nivel.value });
        j.fechar(); aviso(`Agora é ${NIVEL_TXT[nivel.value]}.`); aoSalvar();
      } catch (e) { aviso1.append(h("div", { class: "msg err" }, textoErro(e))); ok.disabled = false; if (e.codigo === "nao_autorizado") erro(e); }
    });
  }

  async function detalheUsuario(id, aoMudar) {
    let d;
    try { d = await api("usuario_detalhe", { id }); } catch (e) { return erro(e); }
    const cc = d.conta, p = d.perfil || {}, e = d.escritorio, nivel = NV[eu.nivel];
    const banido = cc.banido_ate && new Date(cc.banido_ate) > new Date();
    const plano = planoDaConta(d);
    const nome = nomeConta({ escritorio: e?.nome, nome_anunciante: p.nome_anunciante, nome_usuario: p.nome_usuario });
    const linhas = [
      ["Nome", [p.nome_anunciante, p.nome_usuario].filter(Boolean).join(" · ") || "—"], ["E-mail", cc.email || "sem login"],
      ["Entrada", cc.anonimo ? "sem login (anônima)" : (cc.provedores || []).join(", ") || "—"], ["Criada", dt(cc.criado_em)], ["Último acesso", dt(cc.ultimo_acesso)],
      ["Telefone", p.telefone || "—"], ["Instagram", p.instagram || "—"],
      ["Papéis", (d.papeis || []).length ? d.papeis.map((x) => pill(x, "azul")) : "—"],
      ["Plano", plano.texto],
      ["Situação", [banido ? pill("Bloqueada", "bad") : pill("Ativa", "ok"), d.master ? pill("Master", "warn") : null, d.admin ? pill(`Administrador: ${NIVEL_TXT[d.admin.nivel]}${d.admin.ativo ? "" : " (inativo)"}`, "warn") : null]],
      ["Escritório", e ? `${e.nome} · ${[e.cidade, e.uf].filter(Boolean).join("/") || "—"} · ${e.verificado ? "verificado" : "não verificado"} · código ${e.codigo}` : "—"],
      ["Loja W-VTG", d.loja_wvtg ? `${d.loja_wvtg.nome} · ${d.loja_wvtg.anuncios} anúncio(s)` : "—"],
      ["Uso", `${d.contagens.veiculos} veículo(s) · ${d.contagens.consultas_salvas} consulta(s) salva(s) · ${d.contagens.laudos} laudo(s) · ${d.contagens.pacotes_enviados} pacote(s) enviado(s) · ${d.contagens.pacotes_recebidos} recebido(s) · ${d.contagens.aparelhos_push} aparelho(s) com push`],
    ];
    const vinc = (d.vinculos || []).map((v) => h("div", { class: "small" }, `${v.funcao === "vendedor" ? "Despachante" : "Cliente"}: ${v.outro} · ${v.status} · ${dt(v.solicitado_em)}`));
    const botoes = [];
    const recarregar = async (j) => { j.fechar(); aoMudar?.(); detalheUsuario(id, aoMudar); };
    let jan;
    if (nivel >= 2) botoes.push(botao("Ver consultas", "sec", () => { jan.fechar(); location.hash = `#/consultas?conta=${id}`; }));
    if (nivel >= 2 && id !== eu.id) {
      if (!plano.pago && !cc.anonimo) botoes.push(botao("Conceder perfil e dias", "", () => formDias(id, nome, plano.concedido, () => recarregar(jan))));
      if (plano.concedido) botoes.push(botao("Retirar dias concedidos", "sec", async () => {
        if (!(await confirmar("Retirar dias concedidos", "A conta perde os dias que ainda restam e volta ao plano que tinha.", "Retirar", true))) return;
        await api("usuario_retirar_dias", { id }); aviso("Dias retirados."); recarregar(jan);
      }));
      botoes.push(botao(banido ? "Desbloquear conta" : "Bloquear conta", banido ? "ok" : "bad", async () => {
        if (!(await confirmar(banido ? "Desbloquear conta" : "Bloquear conta", banido ? "A pessoa volta a poder entrar no app e no portal." : "A pessoa não consegue mais entrar com esta conta (o app deixa de funcionar para ela).", banido ? "Desbloquear" : "Bloquear", !banido))) return;
        await api("usuario_banir", { id, banir: !banido }); aviso(banido ? "Conta desbloqueada." : "Conta bloqueada."); recarregar(jan);
      }));
      if ((d.papeis || []).includes("despachante") && !d.admin && !d.master && cc.email) {
        botoes.push(botao("Gerar link de acesso", "sec", async () => {
          if (!(await confirmar("Gerar link de acesso", "O link permite definir uma nova senha desta conta de despachante. Vale cerca de 1 hora e funciona uma vez. Quem tiver o link entra na conta: envie só para o próprio despachante.", "Gerar link"))) return;
          mostrarLink(await api("usuario_link_acesso", { id }), cc.email);
        }));
      }
    }
    if (nivel >= 3 && !cc.anonimo && id !== eu.id) {
      if (!d.admin) botoes.push(botao("Tornar ADM", "sec", () => formAdm(id, nome, () => recarregar(jan))));
      else botoes.push(botao(d.admin.ativo ? "Retirar ADM" : "Reativar ADM", "sec", async () => {
        if (!(await confirmar(d.admin.ativo ? "Retirar ADM" : "Reativar ADM", d.admin.ativo ? "A conta perde o Modo ADM no app e o acesso ao painel." : "A conta volta a ter o Modo ADM no app e o acesso ao painel.", d.admin.ativo ? "Retirar" : "Reativar", true))) return;
        await api("admin_alterar", { id, ativo: !d.admin.ativo }); aviso("Atualizado."); recarregar(jan);
      }));
    }
    if (nivel >= 3 && !d.admin) {
      botoes.push(botao(d.master ? "Remover master" : "Tornar master", "sec", async () => {
        if (!(await confirmar(d.master ? "Remover master" : "Tornar master", d.master ? "A conta volta a ter os limites normais de uso." : "Contas master usam o app sem os limites normais de consulta. Use só para contas da equipe.", "Confirmar", true))) return;
        await api("master_definir", { id, master: !d.master }); aviso("Atualizado."); recarregar(jan);
      }));
    }
    jan = janela(`Conta · ${nome}`, h("div", {},
      h("dl", { class: "par" }, linhas.flatMap(([t, v]) => [h("dt", {}, t), h("dd", {}, v)])),
      vinc.length ? h("div", {}, h("h3", {}, "Vínculos"), vinc) : null, h("p", { class: "muted small mono" }, id)), { larga: true, botoes });
  }

  function mostrarLink(r, email) {
    const j = janela("Link de primeiro acesso", h("div", {},
      h("p", {}, `Para ${email}. A pessoa abre o link, escolhe a própria senha e já entra no portal do despachante.`),
      h("div", { class: "link mono" }, r.link),
      h("div", { class: "msg warn" }, `Este link aparece só agora e não fica salvo em lugar nenhum. Vale ${r.valido_por}. Envie por mensagem direta, só ao próprio despachante.`)),
    { botoes: [botao("Copiar link", "", async () => { await navigator.clipboard.writeText(r.link); aviso("Link copiado."); }), h("button", { class: "sec", type: "button", on: { click: () => j.fechar() } }, "Fechar")] });
  }

  // ---------- despachantes ----------
  TELAS.despachantes = (c) => com(c, async () => {
    const lista = await api("escritorios_listar");
    if (!c.isConnected) return;
    const pode = NV[eu.nivel] >= 2;
    const recarregar = () => TELAS.despachantes(c);
    c.replaceChildren(
      h("div", { class: "ferramentas" }, pode ? h("button", { type: "button", on: { click: () => formDespachante(null, recarregar) } }, "Novo despachante") : null,
        h("span", { class: "muted small" }, "O cadastro aberto está desligado: despachantes só nascem por aqui, já verificados.")),
      tabela([
        ["Escritório", (l) => [h("b", {}, l.nome), h("br"), h("span", { class: "muted small" }, [l.cidade, l.uf].filter(Boolean).join("/") || "—")]],
        ["Responsável", (l) => l.identificado
          ? [h("b", {}, l.responsavel), h("br"), h("span", { class: "muted small mono" }, l.cpf_mascarado || ""), l.corrigido_em ? h("span", { class: "muted small" }, " · corrigido") : null]
          : pill("Sem identificação", "warn")],
        ["Contato", (l) => [l.email || "—", h("br"), h("span", { class: "muted small" }, l.telefone || "")]],
        ["Situação", (l) => [l.verificado ? pill("Verificado", "ok") : pill("Não verificado", "warn"), l.tem_papel ? null : pill("sem papel", "bad")]],
        ["Código", (l) => h("span", { class: "mono" }, l.codigo || "—")],
        ["Uso", (l) => `${l.clientes} cliente(s) · ${l.pendentes} pedido(s) · ${l.pacotes} pacote(s)`],
        ["", (l) => pode ? h("div", { class: "acoes" },
          botao(l.verificado ? "Remover verificação" : "Verificar", "sec sm", async () => { await api("despachante_verificar", { id: l.usuario_id, verificado: !l.verificado }); aviso("Atualizado."); recarregar(); }),
          h("button", { class: "sec sm", type: "button", on: { click: () => formDespachante(l, recarregar) } }, "Editar"),
          l.identificado ? botao("Identificação", "sec sm", () => verIdentidade(l, recarregar)) : null,
          botao("Novo código", "sec sm", async () => {
            if (!(await confirmar("Gerar novo código", "O código atual deixa de funcionar para novos pedidos. Vínculos já aprovados continuam.", "Gerar novo código"))) return;
            const r = await api("despachante_regenerar_codigo", { id: l.usuario_id }); aviso(`Novo código: ${r.codigo}`); recarregar();
          }),
          l.email ? botao("Link de acesso", "sec sm", async () => {
            if (!(await confirmar("Gerar link de acesso", "O link permite definir uma nova senha desta conta. Vale cerca de 1 hora e funciona uma vez. Envie só ao próprio despachante.", "Gerar link"))) return;
            mostrarLink(await api("usuario_link_acesso", { id: l.usuario_id }), l.email);
          }) : null) : null],
      ], lista));
  });

  // ---------- empresas que consultam o histórico de proprietários ----------
  const cnpjFmt = (v) => { const c = String(v || ""); return c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c; };
  const SIT_EMPRESA = { pendente: ["Em análise", "warn"], aprovada: ["Aprovada", "ok"], recusada: ["Recusada", "bad"], suspensa: ["Suspensa", "bad"] };
  const SIT_CONSULTA = { reservado: "Sem desfecho", entregue: "Entregue", sem_registro: "Sem registro", sem_resposta: "Sem resposta", falha: "Falhou (não cobrada)" };
  const FINALIDADE = { compra_venda: "Compra ou venda", transferencia: "Transferência", fraude: "Prevenção a fraude", judicial: "Processo" };
  // planilha: campo que começa como fórmula é neutralizado (a razão social vem de fora)
  const celulaCsv = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  function baixarCsv(arquivo, linhas) {
    const url = URL.createObjectURL(new Blob(["\ufeff" + linhas.map((l) => l.map(celulaCsv).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = h("a", { href: url, download: arquivo });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  function baixarConsultas(consultas) {
    const linhas = [["Data", "CNPJ", "Razão social", "Placa", "Finalidade", "Detalhe", "Situação", "Registros", "Identificador da consulta", "Custo (R$)"],
      ...consultas.map((q) => [dt(q.criado_em), cnpjFmt(q.cnpj), q.razao_social, q.placa, FINALIDADE[q.finalidade] || q.finalidade, q.detalhe,
        SIT_CONSULTA[q.situacao] || q.situacao, q.registros ?? "", q.consulta_uid ?? "", (q.custo_centavos / 100).toFixed(2).replace(".", ",")])];
    baixarCsv("consultas-historico.csv", linhas);
  }

  // ---------- consultas por usuário ----------
  const TIPO_TODAS = { basica: "Placa", completa: "Completa", laudo: "Laudo cautelar", historico: "Histórico", leilao: "Leilão", gravame: "Gravame" };
  const RESULTADO = { entregue: ["Entregue", "ok"], sem_registros: ["Sem registros", "azul"], sem_registro: ["Sem registros", "azul"], falha: ["Falha", "bad"], sem_resposta: ["Sem resposta", "warn"], reservado: ["Sem desfecho", "warn"] };
  const nomeResultado = (x) => RESULTADO[x.resultado]?.[0] || x.resultado || "Sem desfecho";
  TELAS.consultas = (c) => {
    let pagina = 0, filtros = { id: param("conta") || "" };
    const corpo = h("div", {}), conta = h("span", { class: "ferramentas" });
    const busca = h("input", { type: "search", placeholder: "Nome ou e-mail da conta", maxlength: "100", autocomplete: "off", "aria-label": "Nome ou e-mail da conta" });
    const placa = h("input", { type: "search", placeholder: "Placa", maxlength: "8", autocomplete: "off", "aria-label": "Placa" });
    const de = h("input", { type: "date", "aria-label": "De" }), ate = h("input", { type: "date", "aria-label": "Até" });
    const exportar = h("button", { class: "sec", type: "button" }, "Exportar planilha");
    const lerFiltros = () => { filtros = { id: filtros.id, busca: busca.value.trim(), placa: placa.value.trim(), de: de.value, ate: ate.value }; };
    const escolherConta = (id, rotulo) => {
      filtros.id = id; pagina = 0;
      conta.replaceChildren(id ? h("button", { class: "sec sm", type: "button", title: "Ver todas as contas", on: { click: () => escolherConta("") } }, `${rotulo || "Uma conta"} ✕`) : "");
      carregar();
    };
    function carregar() {
      return com(corpo, async () => {
        const pedido = JSON.stringify([filtros, pagina]);
        const r = await api("consultas_conta_listar", { ...filtros, pagina });
        if (!corpo.isConnected || pedido !== JSON.stringify([filtros, pagina])) return;
        corpo.replaceChildren(tabela([
          ["Quando", (x) => dt(x.em)],
          ["Conta", (x) => [h("button", { class: "sec sm", type: "button", title: "Filtrar por esta conta", on: { click: () => escolherConta(x.conta, x.email || x.nome) } }, x.nome),
            h("div", { class: "small muted" }, x.email || "sem e-mail"), x.encerrada ? pill("Conta excluída", "warn") : null]],
          ["Placa", (x) => h("span", { class: "mono" }, x.placa)],
          ["Tipo", (x) => TIPO_TODAS[x.tipo] || x.tipo],
          ["Origem", (x) => x.cache ? pill("cache", "ok") : pill("paga", "azul")],
          ["Resultado", (x) => pill(nomeResultado(x), RESULTADO[x.resultado]?.[1] || "warn")],
          ["IP", (x) => x.ip || "—"],
          ["Aparelho", (x) => [x.aparelho || "—", x.versao_app ? h("div", { class: "small muted" }, `app ${x.versao_app}`) : null]],
        ], r.itens), paginacao(r.total, "consulta(s)", pagina, (d) => { pagina += d; carregar(); }));
      });
    }
    const form = h("form", { class: "ferramentas" }, busca, placa, h("span", { class: "muted small" }, "De"), de, h("span", { class: "muted small" }, "até"), ate,
      h("button", { type: "submit" }, "Filtrar"), exportar, conta);
    form.addEventListener("submit", (ev) => { ev.preventDefault(); lerFiltros(); pagina = 0; carregar(); });
    exportar.addEventListener("click", async () => {
      lerFiltros();
      exportar.disabled = true;
      try {
        const r = await api("consultas_conta_exportar", filtros);
        baixarCsv("consultas-por-usuario.csv", [["Data e hora", "Conta", "E-mail", "Conta excluída", "Placa", "Tipo", "Origem", "Resultado", "Fonte", "IP", "Aparelho", "Versão do app"],
          ...r.itens.map((x) => [dt(x.em), x.nome, x.email, x.encerrada ? "sim" : "não", x.placa, TIPO_TODAS[x.tipo] || x.tipo, x.cache ? "cache" : "paga",
            nomeResultado(x), x.fonte, x.ip, x.aparelho, x.versao_app])]);
        aviso(r.total > r.itens.length ? `Planilha com as ${num(r.itens.length)} mais recentes de ${num(r.total)}. Filtre por período para levar o restante.` : `Planilha com ${num(r.itens.length)} consulta(s).`);
      } catch (e) { erro(e); }
      exportar.disabled = false;
    });
    c.replaceChildren(form, h("p", { class: "muted small" }, "Consultas de placa, laudos e históricos. Dado pessoal: cada leitura e cada exportação fica registrada na auditoria."), corpo);
    if (filtros.id) conta.replaceChildren(h("button", { class: "sec sm", type: "button", title: "Ver todas as contas", on: { click: () => escolherConta("") } }, "Uma conta ✕"));
    carregar();
  };
  function decidirEmpresa(l, situacao, aoSalvar) {
    const nome = `${l.razao_social} (${cnpjFmt(l.cnpj)})`;
    const motivo = h("input", { maxlength: "200", autocomplete: "off" });
    const av = h("div", {});
    const rotulo = { aprovada: "Aprovar", recusada: "Recusar", suspensa: "Suspender" }[situacao];
    const ok = h("button", { type: "submit", class: situacao === "aprovada" ? "" : "bad" }, rotulo);
    const f = h("form", {},
      h("p", {}, situacao === "aprovada"
        ? `${nome} passa a consultar o histórico de proprietários. Cada consulta é cobrada do seu saldo no fornecedor. Confira antes se o CNPJ é mesmo de quem usa a conta (${l.email || "sem e-mail"}).`
        : `${nome} deixa de poder consultar.`),
      situacao === "aprovada" ? null : campo("Motivo (a empresa vê este texto)", motivo), av, h("div", { class: "rod" }, ok));
    const j = janela(`${rotulo} empresa`, f);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      ok.disabled = true; av.replaceChildren();
      try { await api("historico_decidir", { id: l.usuario_id, situacao, motivo: motivo.value }); j.fechar(); aviso("Cadastro atualizado."); aoSalvar(); }
      catch (e) { av.append(h("div", { class: "msg err" }, textoErro(e))); ok.disabled = false; if (e.codigo === "nao_autorizado") erro(e); }
    });
  }
  TELAS.empresas = (c) => com(c, async () => {
    const d = await api("historico_listar");
    const recarregar = () => TELAS.empresas(c);
    const botao = (l, situacao, rotulo) => h("button", { class: "sec sm", type: "button", on: { click: () => decidirEmpresa(l, situacao, recarregar) } }, rotulo);
    const pendentes = d.empresas.filter((e) => e.situacao === "pendente").length;
    $("#sub").textContent = `${pendentes} em análise · ${d.mes.consultas} consulta(s) no mês, ${centavos(d.mes.custo_centavos / 100)} no fornecedor`;
    c.replaceChildren(
      cartao("Empresas cadastradas", tabela([
        ["Empresa", (l) => h("div", {}, h("b", {}, l.razao_social), h("div", { class: "muted small mono" }, cnpjFmt(l.cnpj)), h("div", { class: "muted small" }, l.email || "sem e-mail"))],
        ["Receita", (l) => (l.receita_situacao ? `${l.receita_situacao}${l.municipio ? ` · ${l.municipio}/${l.uf}` : ""}` : "Não conferida: verifique antes")],
        ["Aceite e uso", (l) => h("div", {}, dt(l.aceito_em), h("div", { class: "muted small" }, `${num(l.consultas)} consulta(s)`))],
        ["Situação", (l) => h("div", {}, pill(...SIT_EMPRESA[l.situacao]), h("div", { class: "rod" },
          l.situacao === "aprovada" ? botao(l, "suspensa", "Suspender") : botao(l, "aprovada", l.situacao === "suspensa" ? "Reativar" : "Aprovar"),
          l.situacao === "pendente" ? botao(l, "recusada", "Recusar") : null))],
      ], d.empresas)),
      cartao("Consultas (registro guardado por 5 anos)",
        d.consultas.length ? h("button", { class: "sec sm", type: "button", on: { click: () => baixarConsultas(d.consultas) } }, "Baixar planilha") : null,
        tabela([
          ["Data", (q) => dt(q.criado_em)],
          ["Empresa", (q) => q.razao_social],
          ["Placa", (q) => h("span", { class: "mono" }, q.placa)],
          ["Finalidade", (q) => FINALIDADE[q.finalidade] || q.finalidade],
          ["Situação", (q) => SIT_CONSULTA[q.situacao] || q.situacao],
          ["Custo", (q) => centavos(q.custo_centavos / 100)],
        ], d.consultas)));
  });

  // Identificação do despachante (nome completo + CPF + aceite do termo): CPF inteiro só aqui, só admin/dono, e cada consulta vai para a auditoria.
  async function verIdentidade(l, aoSalvar) {
    const d = await api("identidade_ver", { id: l.usuario_id });
    const linha = (t, v) => h("div", { class: "kv" }, h("div", { class: "muted small" }, t), h("div", {}, v));
    const corpo = h("div", {},
      linha("Nome completo", h("b", {}, d.nome_completo)),
      linha("CPF", h("b", { class: "mono" }, cpfFmt(d.cpf))),
      linha("Aceite do termo", `versão ${d.termo_versao} · ${dt(d.aceite_em)}`),
      linha("Endereço de rede do aceite", d.aceite_ip || "—"),
      linha("Navegador do aceite", h("span", { class: "small" }, d.aceite_agente || "—")),
      d.corrigido_em ? linha("Última correção", dt(d.corrigido_em)) : null,
      h("div", { class: "msg warn" }, "Dado pessoal. Esta consulta ficou registrada na auditoria (quem viu, quando e de qual despachante). Não copie nem envie por mensagem."));
    const jd = janela(`Identificação · ${l.nome}`, corpo, {
      botoes: NV[eu.nivel] >= 3 ? [h("button", { class: "sec", type: "button", on: { click: () => formCorrigirIdentidade(l, d, () => { jd.fechar(); aoSalvar(); }) } }, "Corrigir")] : [],
    });
  }
  function formCorrigirIdentidade(l, atual, aoSalvar) {
    const nome = h("input", { maxlength: "120", required: true, value: atual.nome_completo || "", autocomplete: "off" });
    const cpf = h("input", { maxlength: "14", required: true, inputmode: "numeric", value: cpfFmt(atual.cpf), autocomplete: "off" });
    cpf.addEventListener("input", () => { cpf.value = cpfFmt(cpf.value); });
    const av = h("div", {});
    const ok = h("button", { type: "submit" }, "Salvar correção");
    const f = h("form", {}, campo("Nome completo", nome), campo("CPF", cpf),
      h("p", { class: "muted small" }, "A correção fica na auditoria com a sua conta como autora e o nome e o CPF mascarados, antes e depois."), av, h("div", { class: "rod" }, ok));
    const j = janela(`Corrigir identificação · ${l.nome}`, f);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!(await confirmar("Corrigir identificação", "O despachante não pode alterar estes dados sozinho. Confirma a correção?", "Corrigir", true))) return;
      ok.disabled = true; av.replaceChildren();
      try { await api("identidade_corrigir", { id: l.usuario_id, nome: nome.value, cpf: cpf.value }); j.fechar(); aviso("Identificação corrigida."); aoSalvar(); }
      catch (e) { av.append(h("div", { class: "msg err" }, textoErro(e))); ok.disabled = false; if (e.codigo === "nao_autorizado") erro(e); }
    });
    nome.focus();
  }

  function formDespachante(l, aoSalvar) {
    const novo = !l;
    const email = h("input", { type: "email", maxlength: "254", required: true, autocomplete: "off" });
    const nome = h("input", { maxlength: "80", required: true, value: l?.nome || "" });
    const tel = h("input", { maxlength: "30", value: l?.telefone || "", inputmode: "tel" });
    const cidade = h("input", { maxlength: "60", value: l?.cidade || "" });
    const uf = h("input", { maxlength: "2", value: l?.uf || "", autocapitalize: "characters" });
    const aviso1 = h("div", {});
    const ok = h("button", { type: "submit" }, novo ? "Criar despachante" : "Salvar");
    const f = h("form", {}, novo ? campo("E-mail do despachante (será o login)", email) : null, campo("Nome do escritório", nome), campo("Telefone", tel), h("div", { class: "linha2" }, campo("Cidade", cidade), campo("UF", uf)),
      novo ? h("p", { class: "muted small" }, "A conta é criada já confirmada e o escritório já entra verificado. Você recebe um link para o despachante escolher a senha. No primeiro acesso ele informa o próprio nome completo e CPF e aceita o termo de responsabilidade; sem isso o painel dele não abre.") : null, aviso1, h("div", { class: "rod" }, ok));
    const j = janela(novo ? "Novo despachante" : `Editar · ${l.nome}`, f);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault(); ok.disabled = true; aviso1.replaceChildren();
      try {
        const base = { nome: nome.value, telefone: tel.value, cidade: cidade.value, uf: uf.value };
        if (!novo) { await api("despachante_editar", { id: l.usuario_id, ...base }); j.fechar(); aviso("Salvo."); aoSalvar(); return; }
        const r = await api("despachante_criar", { email: email.value.trim(), ...base });
        j.fechar(); aoSalvar();
        const corpo = h("div", {}, h("p", {}, "Código de vínculo do escritório (os vendedores digitam no app): ", h("b", { class: "mono" }, r.codigo)));
        if (r.link) { corpo.append(h("div", { class: "link mono" }, r.link), h("div", { class: "msg warn" }, `Este link aparece só agora e não fica salvo em lugar nenhum. Vale ${r.valido_por}. Envie por mensagem direta, só ao próprio despachante; ele escolhe a senha ao abrir.`)); }
        else corpo.append(h("div", { class: "msg okm" }, "Esta conta já existia: a pessoa entra com o login que já usa. O escritório foi criado e verificado."));
        janela("Despachante criado", corpo, { botoes: r.link ? [botao("Copiar link", "", async () => { await navigator.clipboard.writeText(r.link); aviso("Link copiado."); })] : [] });
      } catch (e) { aviso1.append(h("div", { class: "msg err" }, textoErro(e))); ok.disabled = false; if (e.codigo === "nao_autorizado") erro(e); }
    });
    (novo ? email : nome).focus();
  }

  // ---------- vínculos e pacotes ----------
  const STATUS_VINCULO = { pendente: ["Aguardando", "warn"], ativo: ["Ativo", "ok"], recusado: ["Recusado", "bad"], revogado: ["Encerrado", "bad"] };
  TELAS.vinculos = (c) => {
    let aba = param("aba") === "pacotes" ? "pacotes" : "vinculos", filtro = "";
    const corpo = h("div", {});
    const abas = h("div", { class: "abas" });
    const pode = NV[eu.nivel] >= 2;
    function desenharAbas() {
      abas.replaceChildren(...[["vinculos", "Vínculos"], ["pacotes", "Pacotes"]].map(([k, t]) => h("button", { class: k === aba ? "ativo" : "", type: "button", on: { click: () => { aba = k; desenharAbas(); carregar(); } } }, t)));
    }
    function carregar() {
      return com(corpo, async () => {
        if (aba === "vinculos") {
          const sel = h("select", {}, [["", "Todos"], ["pendente", "Aguardando"], ["ativo", "Ativos"], ["recusado", "Recusados"], ["revogado", "Encerrados"]].map(([v, t]) => h("option", { value: v, selected: v === filtro }, t)));
          sel.addEventListener("change", () => { filtro = sel.value; carregar(); });
          const l = await api("vinculos_listar", { status: filtro, limite: 200 });
          if (!corpo.isConnected) return;
          corpo.replaceChildren(h("div", { class: "ferramentas" }, sel), tabela([
            ["Vendedor", (v) => v.vendedor], ["Despachante", (v) => v.despachante],
            ["Situação", (v) => { const s = STATUS_VINCULO[v.status] || [v.status, ""]; return pill(s[0], s[1]); }],
            ["Pedido", (v) => dt(v.solicitado_em)], ["Decisão", (v) => dt(v.decidido_em)],
            ["", (v) => pode && (v.status === "ativo" || v.status === "pendente") ? botao("Encerrar", "bad sm", async () => {
              if (!(await confirmar("Encerrar vínculo", `Encerrar o vínculo entre ${v.vendedor} e ${v.despachante}? O chat vira só leitura e os pacotes ainda não concluídos deixam de ser acessíveis.`, "Encerrar", true))) return;
              await api("vinculo_revogar", { id: v.id }); aviso("Vínculo encerrado."); carregar();
            }) : null],
          ], l));
        } else {
          const l = await api("pacotes_listar", { limite: 200 });
          if (!corpo.isConnected) return;
          corpo.replaceChildren(h("p", { class: "muted small" }, "Só metadados: o painel não mostra CPF, fotos nem documentos dos pacotes."), tabela([
            ["Ref.", (p) => h("span", { class: "mono" }, p.ref)], ["Placa", (p) => p.placa || "—"], ["Vendedor", (p) => p.vendedor], ["Despachante", (p) => p.despachante],
            ["Situação", (p) => p.revogado ? pill("Revogado", "bad") : pill(p.status, p.status === "concluido" ? "ok" : "azul")],
            ["Origem", (p) => p.por_vinculo ? "vínculo" : "link"], ["Criado", (p) => dt(p.criado_em)], ["Expira", (p) => dt(p.expira_em)], ["Vezes visto", (p) => p.vezes_visto ?? 0],
            ["", (p) => pode && !p.revogado && p.status !== "concluido" ? botao("Revogar", "bad sm", async () => {
              if (!(await confirmar("Revogar pacote", `O pacote ${p.ref} deixa de poder ser aberto por qualquer link ou despachante.`, "Revogar", true))) return;
              await api("pacote_revogar", { ref: p.ref }); aviso("Pacote revogado."); carregar();
            }) : null],
          ], l));
        }
      });
    }
    c.replaceChildren(abas, corpo); desenharAbas(); carregar();
  };

  // ---------- W-VTG ----------
  TELAS.wvtg = (c) => {
    let aba = param("aba") === "anuncios" ? "anuncios" : "denuncias", busca = "";
    const corpo = h("div", {}), abas = h("div", { class: "abas" });
    const pode = NV[eu.nivel] >= 2, dono = NV[eu.nivel] >= 3;
    function desenharAbas() { abas.replaceChildren(...[["denuncias", "Denúncias"], ["anuncios", "Anúncios"]].map(([k, t]) => h("button", { class: k === aba ? "ativo" : "", type: "button", on: { click: () => { aba = k; desenharAbas(); carregar(); } } }, t))); }
    const publicar = (id, pub, depois) => botao(pub ? "Publicar" : "Despublicar", pub ? "ok sm" : "sec sm", async () => { await api("anuncio_publicar", { id, publicado: pub }); aviso(pub ? "Anúncio publicado." : "Anúncio despublicado."); depois(); });
    const excluir = (id, nome, depois) => botao("Excluir", "bad sm", async () => {
      if (!(await confirmar("Excluir anúncio", `Excluir de vez o anúncio "${nome}"? Isso não pode ser desfeito. Prefira despublicar.`, "Excluir", true))) return;
      await api("anuncio_excluir", { id }); aviso("Anúncio excluído."); depois();
    });
    function carregar() {
      return com(corpo, async () => {
        if (aba === "denuncias") {
          const l = await api("denuncias_listar", { limite: 200 });
          if (!corpo.isConnected) return;
          corpo.replaceChildren(tabela([
            ["Quando", (d) => dt(d.criado_em)], ["Motivo", (d) => d.motivo], ["Anúncio", (d) => [d.anuncio || h("span", { class: "muted" }, "(já excluído)"), h("br"), h("span", { class: "muted small" }, [d.loja, d.preco ? brl(d.preco) : ""].filter(Boolean).join(" · "))]],
            ["Situação", (d) => d.anuncio ? (d.publicado ? pill("Publicado", "ok") : pill("Oculto", "warn")) : "—"],
            ["", (d) => pode ? h("div", { class: "acoes" },
              botao("Descartar denúncia", "sec sm", async () => { if (!(await confirmar("Descartar denúncia", "A denúncia é removida e o anúncio continua como está.", "Descartar"))) return; await api("denuncia_descartar", { id: d.id }); aviso("Denúncia descartada."); carregar(); }),
              d.anuncio ? publicar(d.anuncio_id, !d.publicado, carregar) : null, d.anuncio && dono ? excluir(d.anuncio_id, d.anuncio, carregar) : null) : null],
          ], l));
        } else {
          const caixa = h("input", { type: "search", placeholder: "Buscar por marca, modelo ou loja", maxlength: "80", value: busca });
          const ir = () => { busca = caixa.value.trim(); carregar(); };
          caixa.addEventListener("keydown", (ev) => { if (ev.key === "Enter") ir(); });
          const l = await api("anuncios_listar", { busca, limite: 200 });
          if (!corpo.isConnected) return;
          corpo.replaceChildren(h("div", { class: "ferramentas" }, caixa, h("button", { type: "button", on: { click: ir } }, "Buscar")), tabela([
            ["Anúncio", (a) => a.anuncio || "—"], ["Loja", (a) => a.loja || "—"], ["Preço", (a) => brl(a.preco)], ["Criado", (a) => dt(a.criado_em)],
            ["Situação", (a) => [a.publicado ? pill("Publicado", "ok") : pill("Oculto", "warn"), a.denuncias ? pill(`${a.denuncias} denúncia(s)`, "bad") : null]],
            ["", (a) => pode ? h("div", { class: "acoes" }, publicar(a.id, !a.publicado, carregar), dono ? excluir(a.id, a.anuncio, carregar) : null) : null],
          ], l));
        }
      });
    }
    c.replaceChildren(abas, corpo); desenharAbas(); carregar();
  };

  // ---------- configurações ----------
  TELAS.config = (c) => com(c, async () => {
    const itens = await api("config_listar");
    if (!c.isConnected) return;
    const dono = NV[eu.nivel] >= 3;
    c.replaceChildren(h("div", { class: "cartao" }, h("h2", {}, "Chaves do aplicativo"),
      !dono ? h("p", { class: "muted small" }, "Somente o dono altera estas chaves.") : h("p", { class: "muted small" }, "Cada mudança é confirmada e registrada na auditoria, com o valor de antes e de depois."),
      itens.map((i) => {
        const cx = h("input", { type: "checkbox", checked: i.valor, disabled: !dono, id: `k-${i.chave}` });
        cx.addEventListener("change", async () => {
          const novo = cx.checked; cx.checked = !novo;
          if (!(await confirmar("Alterar configuração", `${i.descricao}\n\nNovo valor: ${novo ? "LIGADO" : "DESLIGADO"}.`, "Alterar", true))) return;
          try { await api("config_definir", { chave: i.chave, valor: novo }); aviso("Configuração atualizada."); TELAS.config(c); } catch (e) { erro(e); }
        });
        return h("div", { class: "chave" }, cx, h("label", { class: "t", for: `k-${i.chave}` }, h("b", {}, i.chave), h("br"), i.descricao, h("br"), h("span", { class: "muted small" }, `Atualizada em ${dt(i.atualizado_em)}`)));
      })));
  });

  // ---------- custos ----------
  const PERIODO = { mensal: "por mês", anual: "por ano", uso: "por uso", unico: "uma vez", gratis: "grátis" };
  const dinheiro = (cent, moeda = "BRL") => (cent / 100).toLocaleString("pt-BR", { style: "currency", currency: moeda });
  const diaBR = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
  const decimal = (n) => Number(n || 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  // "41,99", "1.234,50" ou "41.99" viram centavos; vazio = não informado; texto que não é número = undefined
  function paraCentavos(texto) {
    let s = String(texto || "").replace(/(US\$|R\$|\s)/g, "");
    if (!s) return null;
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
    return /^\d+(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : undefined;
  }
  function formCusto(item, aoSalvar) {
    const v = item || { periodo: "mensal", situacao: "atual", moeda: "BRL" };
    const entrada = (valor, max, extra = {}) => h("input", { maxlength: String(max), value: valor || "", autocomplete: "off", ...extra });
    const escolha = (opcoes, atual) => h("select", {}, opcoes.map(([k, t]) => h("option", { value: k, selected: k === atual }, t)));
    const nome = entrada(v.nome, 100, { required: true }), fornecedor = entrada(v.fornecedor, 80);
    const valor = entrada(v.valor_centavos == null ? "" : (v.valor_centavos / 100).toFixed(2).replace(".", ","), 16, { inputmode: "decimal", placeholder: "vazio = não informado" });
    const moeda = escolha([["BRL", "Reais (R$)"], ["USD", "Dólares (US$)"]], v.moeda);
    const periodo = escolha(Object.entries(PERIODO), v.periodo);
    const situacao = escolha([["atual", "Custo de hoje"], ["previsto", "Previsto (ainda não pago)"]], v.situacao);
    const vencimento = entrada(v.vencimento, 10, { type: "date" });
    const preco = entrada(v.preco, 200), fonte = entrada(v.fonte, 400), observacao = entrada(v.observacao, 500);
    const confirmado = h("input", { type: "checkbox", checked: !!v.confirmado, id: "custo-ok" });
    const aviso1 = h("div", {});
    const ok = h("button", { type: "submit" }, "Salvar");
    const f = h("form", {}, h("div", { class: "linha2" }, campo("Item", nome), campo("Fornecedor", fornecedor)),
      h("div", { class: "linha2" }, campo("Valor", valor), campo("Moeda", moeda)),
      h("div", { class: "linha2" }, campo("Cobrança", periodo), campo("Situação", situacao)),
      h("div", { class: "linha2" }, campo("Vence ou renova em", vencimento), campo("Como é cobrado", preco)),
      campo("De onde saiu o valor", fonte), campo("Observação", observacao),
      h("div", { class: "chave marca" }, confirmado, h("label", { class: "t", for: "custo-ok" }, "Valor confirmado (conferi no recibo ou no fornecedor)")),
      aviso1, h("div", { class: "rod" }, ok));
    const j = janela(item ? "Editar custo" : "Adicionar custo", f);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault(); aviso1.replaceChildren();
      const cent = paraCentavos(valor.value);
      if (cent === undefined) { aviso1.append(h("div", { class: "msg err" }, "Valor inválido. Use, por exemplo, 41,99.")); return; }
      ok.disabled = true;
      try {
        await api("custo_salvar", { id: item?.id, nome: nome.value, fornecedor: fornecedor.value, valor_centavos: cent, moeda: moeda.value, periodo: periodo.value,
          situacao: situacao.value, vencimento: vencimento.value, preco: preco.value, fonte: fonte.value, observacao: observacao.value, confirmado: confirmado.checked });
        j.fechar(); aviso("Custo salvo."); aoSalvar();
      } catch (e) { aviso1.append(h("div", { class: "msg err" }, textoErro(e))); ok.disabled = false; if (e.codigo === "nao_autorizado") erro(e); }
    });
    nome.focus();
  }
  // grupos da lista, na ordem de leitura
  const GRUPOS_CUSTO = [
    ["Assinaturas e anuidades", (x) => x.periodo === "mensal" || x.periodo === "anual"],
    ["Cobrados por uso", (x) => x.periodo === "uso"],
    ["Pagos uma vez", (x) => x.periodo === "unico"],
    ["Sem cobrança", (x) => x.periodo === "gratis"],
  ];
  // situação do valor de cada item (uma só por item)
  const estadoValor = (x) => (x.valor_centavos == null && x.periodo !== "gratis" ? "sem" : x.confirmado ? "ok" : "confirmar");
  const ESTADOS = { ok: "Confirmado", confirmar: "A confirmar", sem: "Sem valor" };
  // centavos por mês; só o que se repete por mês ou por ano tem um valor mensal
  const porMes = (x) => (x.valor_centavos == null ? null : x.periodo === "mensal" ? x.valor_centavos : x.periodo === "anual" ? x.valor_centavos / 12 : null);
  const somaMes = (lista) => lista.reduce((s, x) => { const m = porMes(x); if (m != null) s[x.moeda] += m; return s; }, { BRL: 0, USD: 0 });
  const diasAte = (iso) => Math.round((Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) - Date.parse(`${new Date().toLocaleDateString("en-CA", { timeZone: "America/Bahia" })}T00:00:00Z`)) / 86400000);
  const CAMBIO = "vtg-admin-cambio"; // cotação do dólar digitada por quem usa; fica só neste navegador
  const lerCambio = () => { try { return localStorage.getItem(CAMBIO) || ""; } catch { return ""; } };

  const kpiBotao = (l, val, s, alerta, fn) => h("button", { class: `kpi liga ${alerta ? "alerta" : ""}`, type: "button", on: { click: fn } },
    h("div", { class: "l" }, l), h("div", { class: "v" }, typeof val === "string" ? val : num(val)), h("div", { class: "s" }, s || "\u00a0"));
  const linhaBarra = (rotulo, sub, valor, max, texto, dica, fn, cls) => h("button", { class: "linha-barra", type: "button", title: dica, on: { click: fn } },
    h("span", { class: "rot" }, rotulo, sub ? h("span", { class: "det" }, sub) : null),
    h("progress", { class: cls || null, max, value: valor }),
    h("span", { class: "num" }, texto));
  const cartao = (titulo, ...filhos) => h("section", { class: "cartao" }, h("h2", {}, titulo), ...filhos);

  // quanto cada item pesa por mês: em reais (com a cotação digitada) ou separado por moeda
  function pesoPorMes(todos, irPara) {
    const alvo = h("div", {});
    const entrada = h("input", { inputmode: "decimal", maxlength: "8", autocomplete: "off", placeholder: "ex.: 5,50", value: lerCambio(), id: "cambio" });
    function desenhar() {
      const centavosDolar = paraCentavos(entrada.value) || 0, taxa = centavosDolar / 100;
      const itens = todos.filter((x) => porMes(x) > 0);
      const hoje = somaMes(todos.filter((x) => x.situacao === "atual")), tudo = somaMes(todos);
      const grupo = (titulo, lista, moeda, valorDe) => {
        const max = Math.max(1, ...lista.map(valorDe));
        return lista.length ? [titulo ? h("h3", {}, titulo) : null, ...[...lista].sort((a, b) => valorDe(b) - valorDe(a)).map((x) => {
          const v = valorDe(x), previsto = x.situacao === "previsto";
          return linhaBarra(x.nome, previsto ? "previsto" : "pago hoje", v, max, dinheiro(Math.round(v), moeda),
            `${x.nome}: ${dinheiro(Math.round(v), moeda)} por mês (${previsto ? "previsto" : "pago hoje"}). Toque para ver o lançamento.`, () => irPara({ id: x.id }), previsto ? "previsto" : "");
        })] : null;
      };
      const par = (s) => `${dinheiro(Math.round(s.BRL))} + ${dinheiro(Math.round(s.USD), "USD")}`;
      const convertido = (s) => dinheiro(Math.round(s.BRL + s.USD * taxa));
      alvo.replaceChildren();
      juntar(alvo, [
        !itens.length ? h("p", { class: "muted" }, "Nenhum item com valor mensal ou anual.")
          : taxa ? grupo(null, itens, "BRL", (x) => porMes(x) * (x.moeda === "USD" ? taxa : 1))
            : [grupo("Em reais", itens.filter((x) => x.moeda === "BRL"), "BRL", porMes), grupo("Em dólar", itens.filter((x) => x.moeda === "USD"), "USD", porMes)],
        h("div", { class: "totais" },
          h("div", {}, h("span", { class: "muted small" }, "Fixo por mês, hoje"), h("b", {}, taxa ? convertido(hoje) : par(hoje))),
          h("div", {}, h("span", { class: "muted small" }, "Se os previstos entrarem"), h("b", {}, taxa ? convertido(tudo) : par(tudo)))),
        taxa ? h("p", { class: "muted small" }, `Dólar convertido a ${dinheiro(centavosDolar)}, valor que você digitou. Não inclui impostos do cartão.`) : null,
      ]);
    }
    entrada.addEventListener("input", () => {
      try { if (paraCentavos(entrada.value)) localStorage.setItem(CAMBIO, entrada.value); else if (!entrada.value) localStorage.removeItem(CAMBIO); } catch { /* sem armazenamento */ }
      desenhar();
    });
    desenhar();
    return h("section", { class: "cartao largo" },
      h("div", { class: "cab-cartao" }, h("h2", {}, "Quanto cada item pesa por mês"), h("div", { class: "cambio" }, h("label", { for: "cambio" }, "Juntar em reais, com o dólar a"), entrada)),
      h("p", { class: "muted small" }, "Só o que se repete por mês ou por ano. Cheio: pago hoje · listrado: previsto. Sem a cotação, cada moeda tem a sua própria escala."),
      alvo);
  }

  // barra única dividida pela situação do valor; a legenda (com números) é que carrega a informação
  function situacaoValores(todos, irPara) {
    const contas = Object.keys(ESTADOS).map((k) => [k, todos.filter((x) => estadoValor(x) === k).length]);
    const svg = h("svg:svg", { class: "faixa", viewBox: "0 0 100 10", preserveAspectRatio: "none", "aria-hidden": "true" });
    let x0 = 0;
    for (const [k, n] of contas) {
      if (!n) continue;
      const larg = (n / todos.length) * 100;
      svg.append(h("svg:rect", { class: `seg-${k}`, x: x0, y: 0, width: larg, height: 10 }, h("svg:title", {}, `${ESTADOS[k]}: ${n} de ${todos.length}`)));
      x0 += larg;
    }
    return cartao("Os valores estão conferidos?", svg,
      h("div", { class: "legenda" }, contas.map(([k, n]) => h("button", { class: "item-legenda", type: "button", disabled: !n, on: { click: () => irPara({ estado: k }) } },
        h("span", { class: `ponto seg-${k}` }), `${ESTADOS[k]}: `, h("b", {}, n)))),
      h("p", { class: "muted small" }, `Conta todos os ${todos.length} lançamentos, inclusive os previstos. Toque numa legenda para ver os itens.`));
  }

  function porCobranca(todos, irPara) {
    const contas = Object.entries(PERIODO).map(([k, t]) => [k, t, todos.filter((x) => x.periodo === k).length]).filter((x) => x[2]).sort((a, b) => b[2] - a[2]);
    const max = Math.max(1, ...contas.map((x) => x[2]));
    const nome = (t) => t.charAt(0).toUpperCase() + t.slice(1);
    return cartao("Como os itens são cobrados",
      contas.map(([k, t, n]) => linhaBarra(nome(t), null, n, max, `${n} ${n === 1 ? "item" : "itens"}`, `${nome(t)}: ${n}. Toque para ver.`, () => irPara({ periodo: k }))));
  }

  function vencimentos(todos, irPara) {
    const comData = todos.filter((x) => x.vencimento).sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)));
    const semData = todos.filter((x) => x.situacao === "atual" && !x.vencimento && (x.periodo === "mensal" || x.periodo === "anual"));
    return cartao("Próximos vencimentos",
      comData.length ? comData.map((x) => {
        const d = diasAte(x.vencimento);
        return h("button", { class: "linha-venc", type: "button", on: { click: () => irPara({ id: x.id }) } },
          h("span", {}, h("b", {}, x.nome), h("span", { class: "det" }, diaBR(x.vencimento))),
          pill(d < 0 ? `venceu há ${-d} dia${d === -1 ? "" : "s"}` : d === 0 ? "vence hoje" : `em ${d} dia${d === 1 ? "" : "s"}`, d < 0 ? "bad" : d <= 30 ? "warn" : "ok"));
      }) : h("p", { class: "muted" }, "Nenhum item tem data preenchida."),
      semData.length ? h("p", { class: "muted small" }, `Sem data informada: ${semData.map((x) => x.nome).join(", ")}.`) : null);
  }

  function folgaGratis(u, L) {
    const medidor = (rotulo, usado, limite, unidade) => {
      const p = limite ? (usado / limite) * 100 : 0, alerta = p > 80;
      return h("div", { class: "medidor" },
        h("div", { class: "cab-medidor" }, h("span", {}, rotulo), h("span", { class: "muted small" }, `${decimal(usado)}${unidade} de ${num(limite)}${unidade}`)),
        h("progress", { class: alerta ? "cheio" : null, max: limite, value: usado }),
        h("div", { class: "muted small" }, alerta ? pill("Perto do limite", "warn") : null, `${p < 1 && usado > 0 ? "menos de 1" : Math.round(p)}% usado`));
    };
    return cartao("Folga no plano gratuito do Supabase",
      medidor("Banco de dados", u.banco_mb, L.banco_mb, " MB"),
      medidor("Arquivos", u.arquivos_mb, L.arquivos_mb, " MB"),
      medidor("Contas ativas em 30 dias", u.ativos_30d, L.ativos_mes, ""),
      h("p", { class: "muted small" }, "Passando de um limite, o serviço pede o plano pago."));
  }

  function painelCustos(r, irPara) {
    const atuais = r.custos.filter((x) => x.situacao === "atual");
    const fixo = somaMes(atuais), semValor = atuais.filter((x) => estadoValor(x) === "sem").length;
    const u = r.uso, L = r.limites;
    return [
      h("div", { class: "kpis" },
        kpiBotao("Fixo em reais, por mês", dinheiro(Math.round(fixo.BRL)), `${dinheiro(Math.round(fixo.BRL * 12))} por ano`, false, () => irPara(null)),
        kpiBotao("Fixo em dólar, por mês", dinheiro(Math.round(fixo.USD), "USD"), `${dinheiro(Math.round(fixo.USD * 12), "USD")} por ano`, false, () => irPara(null)),
        kpiBotao("Custos de hoje sem valor", semValor, semValor ? "o total ainda está incompleto" : "todos preenchidos", semValor > 0, () => irPara(semValor ? { estado: "sem" } : null)),
        kpi("Placas pagas no mês", u.basicas_mes, `cerca de ${dinheiro(u.basicas_mes * L.placa_basica_centavos)} · ${num(u.basicas_total)} desde ${diaBR(u.desde)}`),
        kpi("Completas e laudos no mês", u.completas_mes + u.laudos_mes, `ao todo: ${num(u.completas_total)} completa${u.completas_total === 1 ? "" : "s"} e ${num(u.laudos_total)} laudo${u.laudos_total === 1 ? "" : "s"}`)),
      h("div", { class: "painel-custos" },
        pesoPorMes(r.custos, irPara),
        situacaoValores(r.custos, irPara),
        porCobranca(r.custos, irPara),
        vencimentos(r.custos, irPara),
        folgaGratis(u, L)),
    ];
  }

  function itemCusto(x, recarregar, aberto) {
    const valor = x.periodo === "gratis" ? h("b", { class: "quantia" }, "Grátis")
      : x.valor_centavos == null ? h("span", { class: "quantia sem-valor" }, "Não informado")
        : h("b", { class: "quantia" }, dinheiro(x.valor_centavos, x.moeda));
    const linha = (rotulo, texto) => (texto ? [h("dt", {}, rotulo), h("dd", {}, texto)] : null);
    return h("details", { class: "item-custo", open: aberto },
      h("summary", {},
        h("span", { class: "nome" }, h("b", {}, x.nome), h("span", { class: "det" }, x.fornecedor)),
        h("span", { class: "val" }, valor, h("span", { class: "det" }, PERIODO[x.periodo])),
        h("span", { class: "venc det" }, x.vencimento ? `vence ${diaBR(x.vencimento)}` : ""),
        h("span", { class: "sit" }, pill(x.confirmado ? "Confirmado" : "A confirmar", x.confirmado ? "ok" : "warn"))),
      h("div", { class: "corpo" },
        h("dl", { class: "par" }, linha("Como é cobrado", x.preco), linha("Observação", x.observacao), linha("De onde saiu", x.fonte || "—"), linha("Vence ou renova", x.vencimento && diaBR(x.vencimento))),
        h("div", { class: "acoes" }, botao("Editar", "sec sm", async () => formCusto(x, recarregar)), botao("Excluir", "bad sm", async () => {
          if (!(await confirmar("Excluir custo", `Excluir "${x.nome}" da lista?`, "Excluir", true))) return;
          await api("custo_excluir", { id: x.id }); aviso("Custo excluído."); recarregar();
        }))));
  }

  function listaCustos(r, filtro, recarregar, verTodos) {
    const passa = (x) => !filtro || (filtro.id != null ? x.id === filtro.id : filtro.estado ? estadoValor(x) === filtro.estado : x.periodo === filtro.periodo);
    const atuais = r.custos.filter((x) => x.situacao === "atual" && passa(x)), previstos = r.custos.filter((x) => x.situacao === "previsto" && passa(x));
    const caixa = h("div", {});
    const abrirTudo = h("button", { class: "sec sm", type: "button" }, "Abrir todos");
    abrirTudo.addEventListener("click", () => {
      const itens = [...caixa.querySelectorAll("details")], abrir = itens.some((d) => !d.open);
      for (const d of itens) d.open = abrir;
      abrirTudo.textContent = abrir ? "Fechar todos" : "Abrir todos";
    });
    const rotulo = !filtro ? "" : filtro.id != null ? "um item" : filtro.estado ? ESTADOS[filtro.estado] : `cobrança ${PERIODO[filtro.periodo]}`;
    const lista = (l) => h("div", { class: "lista-custos" }, l.map((x) => itemCusto(x, recarregar, filtro?.id != null)));
    juntar(caixa, [
      filtro ? h("div", { class: "filtro" }, "Mostrando: ", pill(rotulo, "azul"), h("button", { class: "sec sm", type: "button", on: { click: verTodos } }, "Ver todos")) : null,
      h("div", { class: "secao" }, h("h2", {}, "Custos de hoje"), h("div", { class: "acoes" }, abrirTudo, botao("Adicionar custo", "sm", async () => formCusto(null, recarregar)))),
      h("p", { class: "muted small" }, "Toque num item para ver como é cobrado, de onde saiu o valor, editar ou excluir."),
      atuais.length ? GRUPOS_CUSTO.map(([titulo, tem]) => { const l = atuais.filter(tem); return l.length ? [h("h3", {}, `${titulo} (${l.length})`), lista(l)] : null; }) : tabela([], []),
      h("div", { class: "secao" }, h("h2", {}, "Previstos (ainda não pagos)")),
      previstos.length ? lista(previstos) : tabela([], []),
    ]);
    return caixa;
  }

  let custosAba = "painel", custosFiltro = null;
  TELAS.custos = (c) => com(c, async () => {
    const r = await api("infra_listar");
    if (!c.isConnected) return;
    $("#sub").textContent = "O que o app custa hoje e de onde saiu cada valor.";
    const recarregar = () => TELAS.custos(c);
    const corpo = h("div", {}), abas = h("div", { class: "abas" });
    const irPara = (filtro) => { custosFiltro = filtro; custosAba = "lista"; desenhar(); window.scrollTo(0, 0); };
    function desenhar() {
      abas.replaceChildren(...[["painel", "Dashboard"], ["lista", `Lançamentos (${r.custos.length})`]].map(([k, t]) =>
        h("button", { class: k === custosAba ? "ativo" : "", type: "button", on: { click: () => { custosAba = k; custosFiltro = null; desenhar(); } } }, t)));
      corpo.replaceChildren();
      juntar(corpo, [custosAba === "painel" ? painelCustos(r, irPara) : listaCustos(r, custosFiltro, recarregar, () => irPara(null))]);
    }
    c.replaceChildren(abas, corpo);
    desenhar();
  });

  // ---------- infraestrutura (para análise técnica; todo o conteúdo vem do servidor) ----------
  const nivelRisco = { alta: ["Alta", "bad"], media: ["Média", "warn"], baixa: ["Baixa", "azul"] };
  const txtCel = (v) => h("div", { class: "texto" }, v || "—");
  const secao = (titulo, ...extra) => h("div", { class: "secao" }, h("h2", {}, titulo), ...extra);
  const nota = (t) => h("p", { class: "muted small" }, t);
  const colunas = (nomes) => nomes.map((n, i) => [n, (l) => (i === 0 ? h("div", { class: "texto curto" }, h("b", {}, l[0])) : txtCel(l[i]))]);
  const tamanho = (b) => (b == null ? "sem limite próprio" : `${decimal(b / 1048576)} MB`);
  const quemChama = (f) => (f.visitante ? "Visitante sem login" : f.logado ? "Usuário com sessão" : "Só o servidor");

  // conferências feitas sobre o banco como ele está agora
  function alertasDoBanco(b) {
    const nomes = (l) => l.map((x) => x.nome).join(", ");
    const funcoes = b.funcoes.filter((f) => !f.gatilho);
    const linha = (rotulo, lista, grave) => [rotulo, lista.length ? String(lista.length) : "0", lista.length ? nomes(lista) : "Nenhum", lista.length ? grave : "ok"];
    return [
      linha("Tabelas sem controle de acesso por linha (RLS)", b.tabelas.filter((t) => !t.rls), "alta"),
      linha("Tabelas que visitante sem login alcança", b.tabelas.filter((t) => t.visitante), "alta"),
      linha("Funções com poder do dono que visitante pode chamar", funcoes.filter((f) => f.com_poder_do_dono && f.visitante), "alta"),
      linha("Funções sem caminho de busca fixo", b.funcoes.filter((f) => !f.caminho_fixo), "baixa"),
      linha("Pastas de arquivos públicas (abrem por link, sem login)", b.pastas.filter((p) => p.publica), "media"),
      linha("Pastas sem limite de tamanho por arquivo", b.pastas.filter((p) => p.limite_bytes == null), "media"),
      linha("Pastas sem restrição de tipo de arquivo", b.pastas.filter((p) => !p.tipos), "baixa"),
      linha("Funções com poder do dono chamadas por usuário com sessão (revisar cada uma)", funcoes.filter((f) => f.com_poder_do_dono && f.logado), "baixa"),
    ];
  }

  // seção que abre e fecha (o conteúdo longo fica recolhido até ser pedido)
  const dobra = (titulo, conta, ...conteudo) => h("details", { class: "fluxo dobra" },
    h("summary", {}, h("b", {}, titulo), conta ? h("span", { class: "muted small" }, ` · ${conta}`) : null), ...conteudo);
  const abrirTodos = (caixa) => {
    const b = h("button", { class: "sec sm nao-imprime", type: "button" }, "Abrir todos");
    b.addEventListener("click", () => {
      const itens = [...caixa.querySelectorAll("details")], abrir = itens.some((x) => !x.open);
      for (const x of itens) x.open = abrir;
      b.textContent = abrir ? "Fechar todos" : "Abrir todos";
    });
    return b;
  };

  // palco: as caixas e, atrás delas, um desenho com as setas entre elas (refeito quando o tamanho muda)
  let numeroPalco = 0;
  function palco(cls) {
    const id = `seta${++numeroPalco}`;
    const desenho = h("svg:svg", { class: "fios", "aria-hidden": "true" });
    const caixas = h("div", {});
    const el = h("div", { class: `palco ${cls}` }, desenho, caixas);
    let pares = () => []; // [caixa de origem, caixa de destino, "vivo" (caminho seguido) | "opcao" (para onde dá para ir)]
    function ligar() {
      if (!el.isConnected) return;
      const base = el.getBoundingClientRect();
      const ponta = (tipo) => h("svg:marker", { id: `${id}${tipo}`, class: `ponta ${tipo}`, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, markerUnits: "userSpaceOnUse", orient: "auto" },
        h("svg:path", { d: "M0 0L10 5L0 10z" }));
      // o caminho seguido é desenhado por último, por cima das opções
      const fios = [...pares()].sort((x, y) => (x[2] === "vivo") - (y[2] === "vivo")).map(([de, para, tipo]) => {
        const a = de.getBoundingClientRect(), b = para.getBoundingClientRect();
        const ax = a.left - base.left + a.width / 2, bx = b.left - base.left + b.width / 2;
        let d;
        if (b.top >= a.bottom) {
          const y1 = a.bottom - base.top, y2 = b.top - base.top, meio = y1 + Math.min(12, (y2 - y1) / 2);
          // quem pula uma camada desce pela margem, para não passar por trás das caixas do meio
          const pula = Math.abs(para.dataset.camada - de.dataset.camada) > 1;
          d = pula ? `M${ax} ${y1}V${meio}H${bx < base.width / 2 ? 7 : base.width - 7}V${y2 - 12}H${bx}V${y2}` : `M${ax} ${y1}V${meio}H${bx}V${y2}`;
        } else {
          const y = a.top - base.top + a.height / 2, direita = bx > ax;
          d = `M${(direita ? a.right : a.left) - base.left} ${y}H${(direita ? b.left : b.right) - base.left}`;
        }
        return h("svg:path", { class: `fio ${tipo}`, d, "marker-end": `url(#${id}${tipo})` });
      });
      desenho.replaceChildren(h("svg:defs", {}, ponta("vivo"), ponta("opcao")), ...fios);
    }
    new ResizeObserver(ligar).observe(el);
    return { el, caixas, definir(fn) { pares = fn; ligar(); } };
  }

  // ----- organograma 1: caminho por pessoa (abre um nível a cada toque) -----
  const caminho = { pessoa: null, grupo: null, fluxo: null };
  function passosDoFluxo(f) {
    const peca = (rotulo, texto, cls) => h("div", { class: `peca ${texto && texto !== "—" ? "" : "vazia"}` }, h("span", { class: "rot" }, rotulo), h("span", { class: cls || "" }, texto || "—"));
    const elo = () => h("span", { class: "elo", "aria-hidden": "true" });
    const itens = f.passos.map((p, i) => {
      const cab = h("button", { class: "passo", type: "button", "aria-expanded": "false" }, h("span", { class: "n" }, i + 1), h("span", {}, p[0]));
      const li = h("li", {}, cab, h("div", { class: "cadeia" }, peca("No código", p[1], "mono small"), elo(), peca("No servidor", p[2]), elo(), peca("Onde o dado fica", p[3])));
      cab.addEventListener("click", () => abrir(li, !li.classList.contains("aberto")));
      return li;
    });
    const proximo = h("button", { class: "sm", type: "button" }, "Abrir o próximo passo");
    const tudo = h("button", { class: "sec sm", type: "button" }, "Abrir todos");
    function abrir(li, sim) {
      li.classList.toggle("aberto", sim);
      li.firstChild.setAttribute("aria-expanded", sim);
      const abertos = itens.filter((x) => x.classList.contains("aberto")).length;
      proximo.disabled = abertos === itens.length;
      tudo.textContent = abertos === itens.length ? "Fechar todos" : "Abrir todos";
    }
    proximo.addEventListener("click", () => {
      const li = itens.find((x) => !x.classList.contains("aberto"));
      if (li) { abrir(li, true); li.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
    });
    tudo.addEventListener("click", () => { const sim = itens.some((x) => !x.classList.contains("aberto")); for (const li of itens) abrir(li, sim); });
    return h("div", { class: "cartao percurso" },
      h("div", { class: "cab-cartao" }, h("div", {}, h("h2", {}, f.nome), h("span", { class: "muted small" }, `${f.quem} · ${f.passos.length} passos`)), h("div", { class: "acoes" }, proximo, tudo)),
      h("p", { class: "muted small" }, "Toque num passo para ver o código, o servidor e onde o dado fica."),
      h("ol", { class: "passos" }, itens));
  }
  function orgCaminho(d) {
    const m = d.mapa, fluxos = new Map(m.fluxos.map((f) => [f.nome, f]));
    const trilha = h("nav", { class: "trilha", "aria-label": "Caminho aberto" });
    const tela = palco("arvore"), abaixo = h("div", {});
    const no = (titulo, sub, ativo, fn) => h("button", { class: `no ${ativo ? "ativo" : ""}`, type: "button", "aria-expanded": ativo ? "true" : "false", on: { click: fn } },
      h("b", {}, titulo), sub ? h("span", { class: "det" }, sub) : null);
    function desenhar(rolar) {
      const c = m.caminhos.find((x) => x.quem === caminho.pessoa);
      const g = c && (c.grupos.find((x) => x[0] === caminho.grupo) || (c.grupos.length === 1 ? c.grupos[0] : null));
      const f = g && g[1].includes(caminho.fluxo) ? fluxos.get(caminho.fluxo) : null;
      const ir = (pessoa, grupo, fluxo) => { Object.assign(caminho, { pessoa, grupo, fluxo }); desenhar(true); };
      const raiz = h("button", { class: "no raiz", type: "button", on: { click: () => ir(null, null, null) } }, h("b", {}, "VTG"), h("span", { class: "det" }, "Toque em quem usa"));
      const niveis = [[raiz]], ativos = [raiz];
      const nivel = (lista, escolhido) => { niveis.push(lista); ativos.push(escolhido >= 0 ? lista[escolhido] : null); };
      nivel(m.caminhos.map((x) => no(x.quem, `usa: ${x.usa}`, x === c, () => ir(x === c ? null : x.quem, null, null))), m.caminhos.indexOf(c));
      if (c) nivel(c.grupos.map((x) => no(x[0], `${x[1].length} ${x[1].length === 1 ? "fluxo" : "fluxos"}`, x === g, () => ir(c.quem, x === g && c.grupos.length > 1 ? null : x[0], null))), c.grupos.indexOf(g));
      if (g) nivel(g[1].filter((n) => fluxos.has(n)).map((n) => no(n, `${fluxos.get(n).passos.length} passos`, n === f?.nome, () => ir(c.quem, g[0], n === f?.nome ? null : n))), g[1].indexOf(f?.nome));
      tela.caixas.replaceChildren(...niveis.map((lista) => h("div", { class: "nivel" }, lista)));
      tela.definir(() => niveis.slice(1).flatMap((lista, i) => (ativos[i] ? lista.map((filho) => [ativos[i], filho, filho === ativos[i + 1] ? "vivo" : "opcao"]) : [])));
      const migalha = (texto, fn) => h("button", { class: "migalha", type: "button", on: { click: fn } }, texto);
      trilha.replaceChildren();
      juntar(trilha, [migalha("VTG", () => ir(null, null, null)),
        c ? [" › ", migalha(c.quem, () => ir(c.quem, null, null))] : null,
        g ? [" › ", migalha(g[0], () => ir(c.quem, g[0], null))] : null,
        f ? [" › ", h("b", {}, f.nome)] : null]);
      abaixo.replaceChildren();
      if (f) abaixo.append(passosDoFluxo(f));
      // leva os olhos ao que acabou de abrir
      if (rolar && tela.el.isConnected) (f ? abaixo : tela.caixas.lastChild).scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    desenhar(false);
    return [trilha, tela.el, abaixo];
  }

  // ----- organograma 2: peças do sistema (tocar numa caixa acende o que ela alcança) -----
  let trilhaPecas = [];
  const camadas = (m, bloco) => m.organograma.map((c, i) => [
    i ? h("div", { class: "seta" }, h("span", {}, "↓ ", c.via || "")) : null,
    h("div", { class: "camada" }, h("div", { class: "nome-camada" }, c.camada), h("div", { class: "blocos" }, c.blocos.map((x) => bloco(x, i)))),
  ]);
  function orgPecas(d) {
    const m = d.mapa, ligacoes = m.conexoes, porNome = new Map();
    const tela = palco("pecas"), detalhe = h("aside", { class: "cartao detalhe", "aria-live": "polite" });
    const vizinhos = (n) => [...new Set(ligacoes.filter((x) => x[0] === n || x[1] === n).map((x) => (x[0] === n ? x[1] : x[0])))];
    const aresta = (a, b) => ligacoes.find((x) => (x[0] === a && x[1] === b) || (x[0] === b && x[1] === a));
    // tocar numa caixa ligada à última segue o caminho; numa do caminho, volta até ela; em outra, recomeça
    function tocar(nome) {
      const i = trilhaPecas.indexOf(nome);
      if (i >= 0) trilhaPecas = trilhaPecas.slice(0, i === trilhaPecas.length - 1 ? i : i + 1);
      else if (trilhaPecas.length && vizinhos(trilhaPecas.at(-1)).includes(nome)) trilhaPecas = [...trilhaPecas, nome];
      else trilhaPecas = [nome];
      mostrar();
    }
    function mostrar() {
      const ultimo = trilhaPecas.at(-1);
      const seguintes = ultimo ? vizinhos(ultimo).filter((n) => !trilhaPecas.includes(n)) : [];
      for (const [nome, b] of porNome) {
        const noCaminho = trilhaPecas.includes(nome), perto = seguintes.includes(nome);
        b.classList.toggle("ativo", noCaminho);
        b.classList.toggle("perto", perto);
        b.classList.toggle("apagado", !!ultimo && !noCaminho && !perto);
        b.setAttribute("aria-pressed", noCaminho);
      }
      const seta = (a, b, tipo) => { const x = aresta(a, b); return [porNome.get(x[0]), porNome.get(x[1]), tipo]; };
      tela.definir(() => [...trilhaPecas.slice(1).map((n, i) => seta(trilhaPecas[i], n, "vivo")), ...seguintes.map((n) => seta(ultimo, n, "opcao"))]);
      detalhe.replaceChildren();
      juntar(detalhe, !ultimo ? [h("h2", {}, "Siga o caminho"), h("p", { class: "muted" }, "Toque numa caixa para ver com quem ela fala. Depois toque numa das caixas acesas para continuar.")] : [
        h("div", { class: "cab-cartao" }, h("h2", {}, trilhaPecas.join(" → ")), h("button", { class: "sec sm", type: "button", on: { click: () => { trilhaPecas = []; mostrar(); } } }, "Recomeçar")),
        trilhaPecas.slice(1).map((n, i) => { const x = aresta(trilhaPecas[i], n); return h("div", { class: "salto" }, h("b", {}, `${x[0]} → ${x[1]}`), h("span", { class: "det" }, `Como se identifica: ${x[2]}`), h("span", { class: "det" }, `O que passa: ${x[3]}`)); }),
        seguintes.length ? [h("h3", {}, `Ligado a ${ultimo}`), seguintes.map((n) => { const x = aresta(ultimo, n); return h("button", { class: "vizinho", type: "button", on: { click: () => tocar(n) } }, h("b", {}, n), h("span", { class: "det" }, `${x[2]} · ${x[3]}`)); })]
          : h("p", { class: "muted small" }, `O caminho termina em ${ultimo}.`),
      ]);
    }
    tela.caixas.replaceChildren();
    juntar(tela.caixas, camadas(m, (x, camada) => {
      const b = h("button", { class: "bloco", type: "button", "data-camada": camada, on: { click: () => tocar(x[0]) } }, h("b", {}, x[0]), h("span", { class: "det" }, x[1]));
      porNome.set(x[0], b);
      return b;
    }));
    trilhaPecas = trilhaPecas.filter((n) => porNome.has(n));
    mostrar();
    return h("div", { class: "com-detalhe" }, tela.el, detalhe);
  }

  let vistaOrg = "caminho";
  function abaOrganograma(d, imprimindo) {
    const m = d.mapa, u = d.uso, L = d.limites;
    let desenho;
    // no papel (e se o servidor ainda não mandar os caminhos) vai o desenho parado, por camadas
    if (imprimindo || !m.caminhos || !m.conexoes) desenho = h("div", { class: "org" }, camadas(m, (x) => h("div", { class: "bloco" }, h("b", {}, x[0]), h("span", { class: "det" }, x[1]))));
    else {
      const alvo = h("div", {}), chaves = h("div", { class: "abas vistas" });
      const trocar = () => {
        chaves.replaceChildren(...[["caminho", "Caminho por pessoa"], ["pecas", "Peças do sistema"]].map(([k, t]) =>
          h("button", { class: k === vistaOrg ? "ativo" : "", type: "button", on: { click: () => { vistaOrg = k; trocar(); } } }, t)));
        alvo.replaceChildren();
        juntar(alvo, [vistaOrg === "caminho" ? orgCaminho(d) : orgPecas(d)]);
      };
      trocar();
      desenho = [chaves, alvo];
    }
    return [
      nota(m.resumo),
      desenho,
      secao("Mais detalhes"),
      dobra("Quem fala com quem", `${m.ligacoes.length} ligações`, tabela(colunas(["De", "Para", "Como se identifica", "O que passa"]), m.ligacoes)),
      dobra("Tecnologia", `${m.tecnologia.length} itens`, tabela(colunas(["Camada", "Tecnologia", "Detalhe", "No código"]), m.tecnologia)),
      dobra("Capacidade usada agora", `banco ${decimal(u.banco_mb)} MB, arquivos ${decimal(u.arquivos_mb)} MB`,
        h("div", { class: "kpis dentro" },
          kpi("Banco de dados", `${decimal(u.banco_mb)} MB`, `de ${num(L.banco_mb)} MB grátis`, u.banco_mb > L.banco_mb * 0.8),
          kpi("Arquivos", `${decimal(u.arquivos_mb)} MB`, `de ${num(L.arquivos_mb)} MB grátis`, u.arquivos_mb > L.arquivos_mb * 0.8),
          kpi("Contas ativas em 30 dias", u.ativos_30d, `de ${num(L.ativos_mes)} grátis`, u.ativos_30d > L.ativos_mes * 0.8))),
      dobra("Para o engenheiro começar", `${m.comecar.length} assuntos`, tabela(colunas(["Assunto", "Onde olhar"]), m.comecar)),
    ];
  }

  function abaPassos(d) {
    const m = d.mapa;
    const lista = h("div", {}, m.fluxos.map((f) => h("details", { class: "fluxo" },
      h("summary", {}, h("b", {}, f.nome), h("span", { class: "muted small" }, ` · ${f.quem} · ${f.passos.length} passos`)),
      tabela([["#", (p) => p[0]], ["O que acontece", (p) => txtCel(p[1])], ["Código", (p) => h("div", { class: "texto mono small" }, p[2] || "—")],
        ["Servidor", (p) => txtCel(p[3])], ["Dados", (p) => txtCel(p[4])]], f.passos.map((p, i) => [i + 1, ...p])))));
    return [
      nota("Cada fluxo mostra o que acontece, o arquivo do código, o que é chamado no servidor e onde o dado fica. Toque no nome para abrir."),
      h("div", { class: "ferramentas nao-imprime" }, abrirTodos(lista)),
      lista,
      secao("Rotinas automáticas"),
      tabela(colunas(["Rotina", "Onde roda", "Quando", "Código"]), m.rotinas),
    ];
  }

  function abaBanco(d) {
    const b = d.banco;
    const tabelaDoBanco = (t) => h("details", { class: "fluxo tab-banco", "data-busca": `${t.nome} ${t.colunas}`.toLowerCase() },
      h("summary", {}, h("b", { class: "mono" }, t.nome), h("span", { class: "muted small" }, ` · ${num(t.linhas)} linha${t.linhas === 1 ? "" : "s"} `),
        pill(t.rls ? "RLS ligado" : "RLS desligado", t.rls ? "ok" : "bad"),
        t.visitante ? pill("Visitante alcança", "bad") : null,
        t.logado ? pill("Usuário com sessão alcança", "azul") : pill("Só o servidor")),
      h("dl", { class: "par corpo" },
        h("dt", {}, "Colunas"), h("dd", { class: "mono small" }, t.colunas),
        h("dt", {}, "Visitante"), h("dd", {}, t.visitante || "nada"),
        h("dt", {}, "Usuário com sessão"), h("dd", {}, t.logado || "nada (só o servidor)"),
        h("dt", {}, "Regras de acesso"), h("dd", {}, t.regras.length ? t.regras.map((r) => h("span", { class: "det" }, h("b", {}, `${r.nome} (${r.comando}): `), r.condicao)) : "nenhuma: acesso direto fechado")));
    const lista = h("div", {}, b.tabelas.map(tabelaDoBanco));
    const busca = h("input", { type: "search", placeholder: "Procurar tabela ou coluna", "aria-label": "Procurar tabela ou coluna", autocomplete: "off" });
    const achados = h("span", { class: "muted small" });
    busca.addEventListener("input", () => {
      const q = busca.value.trim().toLowerCase();
      let n = 0;
      for (const x of lista.children) { const tem = !q || x.dataset.busca.includes(q); x.hidden = !tem; if (tem) n++; }
      achados.textContent = q ? `${n} de ${b.tabelas.length}` : "";
    });
    return [
      nota(`Lido do próprio banco em ${dt(b.lido_em)} (Postgres ${b.versao}). Aparecem nomes, regras e contagens, nunca o conteúdo.`),
      h("div", { class: "kpis" },
        kpi("Tabelas", b.tabelas.length), kpi("Funções", b.funcoes.length), kpi("Pastas de arquivos", b.pastas.length),
        kpi("Contas com login", b.contas.com_login), kpi("Contas anônimas", b.contas.anonimas, "sessão sem cadastro")),
      secao("Tabelas"),
      h("div", { class: "ferramentas nao-imprime" }, busca, abrirTodos(lista), achados),
      lista,
      secao("Mais do banco"),
      dobra("Funções do banco", `${b.funcoes.length}`, tabela([
        ["Função", (f) => h("div", { class: "texto" }, h("b", {}, f.nome), h("span", { class: "det mono" }, `(${f.parametros})`))],
        ["Tipo", (f) => (f.gatilho ? "gatilho" : "chamada")],
        ["Poder do dono", (f) => (f.com_poder_do_dono ? pill("Sim", "warn") : "não")],
        ["Quem chama", (f) => (f.gatilho ? "o próprio banco" : quemChama(f))],
      ], b.funcoes)),
      dobra("Gatilhos", `${b.gatilhos.length}`, tabela([["Gatilho", (g) => h("b", {}, g.nome)], ["Tabela", (g) => g.tabela], ["Executa", (g) => g.funcao]], b.gatilhos)),
      dobra("Pastas de arquivos", `${b.pastas.length}`, tabela([
        ["Pasta", (p) => h("b", {}, p.nome)], ["Acesso", (p) => pill(p.publica ? "Pública" : "Privada", p.publica ? "warn" : "ok")],
        ["Limite por arquivo", (p) => tamanho(p.limite_bytes)], ["Tipos aceitos", (p) => txtCel(p.tipos ? p.tipos.join(", ") : "qualquer")], ["Arquivos", (p) => num(p.arquivos)],
      ], b.pastas)),
      nota(`Regras das pastas: ${b.regras_arquivos.map((r) => `${r.nome} (${r.comando})`).join(", ")}.`),
      nota(`Extensões do Postgres: ${b.extensoes.join(", ")}.`),
    ];
  }

  function abaSeguranca(d) {
    const s = d.mapa.seguranca, ordem = { alta: 0, media: 1, baixa: 2 };
    const riscos = [...s.riscos].sort((a, b) => ordem[a.severidade] - ordem[b.severidade]);
    const cartaoRisco = (r) => h("article", { class: `risco ${r.severidade}` },
      h("div", { class: "cab-risco" }, pill(...nivelRisco[r.severidade]), h("span", { class: "muted small" }, r.situacao)),
      h("h3", {}, r.tema),
      h("p", {}, r.cenario),
      h("p", { class: "o-que-fazer" }, h("b", {}, "O que fazer: "), r.recomendacao),
      h("p", { class: "muted small mono" }, r.onde));
    const grade = h("div", { class: "riscos" }), chaves = h("div", { class: "abas vistas nao-imprime" });
    let so = null;
    const mostrar = () => {
      chaves.replaceChildren(...[null, ...Object.keys(ordem)].map((k) => h("button", { class: k === so ? "ativo" : "", type: "button", on: { click: () => { so = k; mostrar(); } } },
        k ? `${nivelRisco[k][0]} (${riscos.filter((r) => r.severidade === k).length})` : `Todos (${riscos.length})`)));
      const lista = riscos.filter((r) => !so || r.severidade === so);
      grade.replaceChildren(...(lista.length ? lista.map(cartaoRisco) : [h("p", { class: "muted" }, "Nenhum risco nesta gravidade.")]));
    };
    mostrar();
    return [
      nota(s.alcance),
      secao("Riscos e recomendações"),
      chaves,
      grade,
      secao("Conferências no banco, agora"),
      tabela([
        ["Conferência", (l) => txtCel(l[0])], ["Quantos", (l) => (l[3] === "ok" ? pill(l[1], "ok") : pill(l[1], nivelRisco[l[3]][1]))],
        ["Quais", (l) => h("div", { class: "texto small" }, l[2])],
      ], alertasDoBanco(d.banco)),
      secao("O que já protege"),
      dobra("Proteções que existem", `${s.protecoes.length}`, tabela(colunas(["Tema", "Como está protegido", "Onde"]), s.protecoes)),
      dobra("Dados guardados no iPhone", `${d.mapa.aparelho.length}`, tabela(colunas(["Dado", "Onde fica", "Proteção"]), d.mapa.aparelho)),
      dobra("Permissões que o app pede", `${d.mapa.permissoes.length}`, tabela(colunas(["Permissão", "Para quê"]), d.mapa.permissoes)),
    ];
  }

  const linhaDl = (rotulo, texto) => [h("dt", {}, rotulo), h("dd", {}, texto || "—")];

  // sites e serviços com a conta de cada um; no papel a conta não sai, para o relatório poder ser entregue a outros
  function abaContas(d, imprimindo) {
    const link = (url) => (/^https:\/\//.test(url) ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, url.replace(/^https:\/\//, "").replace(/\/$/, "")) : "—");
    return [
      nota(`Senhas, códigos e chaves não ficam neste painel. Conferido em ${d.atualizado}.`),
      ...(d.contas || []).map((g) => h("section", {}, h("h3", { class: "grupo" }, `${g.grupo} (${g.itens.length})`),
        h("div", { class: "deps" }, g.itens.map(([nome, funcao, url, login]) => h("article", { class: "dep" },
          h("b", {}, nome),
          h("dl", {}, linhaDl("Para que serve", funcao), url ? linhaDl("Endereço", link(url)) : null, imprimindo ? null : linhaDl("Login", login))))))),
    ];
  }

  function abaDependencias(d) {
    return [
      nota(`Lista conferida em ${d.atualizado}.`),
      ...d.dependencias.map((g) => h("section", {}, h("h3", { class: "grupo" }, `${g.grupo} (${g.itens.length})`),
        h("div", { class: "deps" }, g.itens.map((i) => h("article", { class: "dep" },
          h("b", {}, i[0]), i[4] ? h("span", { class: "det" }, i[4]) : null,
          h("dl", {}, linhaDl("Para que serve", i[1]), linhaDl("Onde", i[2]), linhaDl("Se faltar", i[3]))))))),
    ];
  }

  // o mesmo conteúdo em texto (Markdown), para entregar ao engenheiro sem dar acesso ao painel
  function relatorio(d) {
    const m = d.mapa, b = d.banco, s = m.seguranca;
    const cel = (v) => String(v ?? "—").replace(/\s+/g, " ").replace(/\|/g, "\\|").trim() || "—";
    const tab = (cab, linhas) => [`| ${cab.join(" | ")} |`, `|${cab.map(() => "---").join("|")}|`, ...linhas.map((l) => `| ${l.map(cel).join(" | ")} |`), ""].join("\n");
    const out = [];
    const t = (n, titulo) => out.push(`${"#".repeat(n)} ${titulo}`, "");
    t(1, "VTG: infraestrutura, fluxos e segurança");
    out.push(`Documento interno e confidencial: descreve proteções e pontos fracos. Mapa revisado em ${m.atualizado}; banco lido em ${dt(b.lido_em)}.`, "", m.resumo, "");
    t(2, "Organograma");
    out.push(...m.organograma.flatMap((c) => [`**${c.camada}**${c.via ? ` (chega por: ${c.via})` : ""}`, "", ...c.blocos.map((x) => `- ${x[0]}: ${x[1]}`), ""]));
    if (m.caminhos) { t(2, "Caminho de cada pessoa"); out.push(tab(["Quem", "Usa", "Assunto", "Fluxos"], m.caminhos.flatMap((c) => c.grupos.map((g) => [c.quem, c.usa, g[0], g[1].join("; ")])))); }
    if (m.conexoes) { t(2, "Ligações entre as peças"); out.push(tab(["De", "Para", "Como se identifica", "O que passa"], m.conexoes)); }
    t(2, "Quem fala com quem"); out.push(tab(["De", "Para", "Como se identifica", "O que passa"], m.ligacoes));
    t(2, "Tecnologia"); out.push(tab(["Camada", "Tecnologia", "Detalhe", "No código"], m.tecnologia));
    t(2, "Para começar"); out.push(tab(["Assunto", "Onde olhar"], m.comecar));
    t(2, "Passo a passo");
    for (const f of m.fluxos) { t(3, `${f.nome} (${f.quem})`); out.push(tab(["#", "O que acontece", "Código", "Servidor", "Dados"], f.passos.map((p, i) => [i + 1, ...p]))); }
    t(2, "Rotinas automáticas"); out.push(tab(["Rotina", "Onde roda", "Quando", "Código"], m.rotinas));
    t(2, "Segurança"); out.push(s.alcance, "");
    t(3, "Riscos e recomendações");
    out.push(tab(["Gravidade", "Situação", "Risco", "Cenário", "Recomendação", "Onde"],
      [...s.riscos].sort((x, y) => ({ alta: 0, media: 1, baixa: 2 })[x.severidade] - ({ alta: 0, media: 1, baixa: 2 })[y.severidade])
        .map((r) => [nivelRisco[r.severidade][0], r.situacao, r.tema, r.cenario, r.recomendacao, r.onde])));
    t(3, "Proteções que existem"); out.push(tab(["Tema", "Como está protegido", "Onde"], s.protecoes));
    t(3, "Conferências no banco"); out.push(tab(["Conferência", "Quantos", "Quais"], alertasDoBanco(b).map((l) => l.slice(0, 3))));
    t(3, "Dados guardados no iPhone"); out.push(tab(["Dado", "Onde fica", "Proteção"], m.aparelho));
    t(3, "Permissões"); out.push(tab(["Permissão", "Para quê"], m.permissoes));
    t(2, `Banco de dados (Postgres ${b.versao})`);
    out.push(`Contas com login: ${b.contas.com_login}. Contas anônimas: ${b.contas.anonimas}.`, "");
    t(3, "Tabelas");
    out.push(tab(["Tabela", "Colunas", "Linhas", "RLS", "Visitante", "Usuário com sessão", "Regras"],
      b.tabelas.map((x) => [x.nome, x.colunas, x.linhas, x.rls ? "ligado" : "DESLIGADO", x.visitante || "nada", x.logado || "nada", x.regras.map((r) => `${r.nome} (${r.comando}): ${r.condicao}`).join("; ") || "nenhuma"])));
    t(3, "Funções"); out.push(tab(["Função", "Parâmetros", "Poder do dono", "Quem chama"], b.funcoes.map((f) => [f.nome, f.parametros, f.com_poder_do_dono ? "sim" : "não", f.gatilho ? "gatilho" : quemChama(f)])));
    t(3, "Gatilhos"); out.push(tab(["Gatilho", "Tabela", "Executa"], b.gatilhos.map((g) => [g.nome, g.tabela, g.funcao])));
    t(3, "Pastas de arquivos"); out.push(tab(["Pasta", "Acesso", "Limite", "Tipos", "Arquivos"], b.pastas.map((p) => [p.nome, p.publica ? "pública" : "privada", tamanho(p.limite_bytes), p.tipos ? p.tipos.join(", ") : "qualquer", p.arquivos])));
    out.push(`Regras das pastas: ${b.regras_arquivos.map((r) => `${r.nome} (${r.comando})`).join(", ")}.`, "", `Extensões: ${b.extensoes.join(", ")}.`, "");
    t(2, "Dependências");
    for (const g of d.dependencias) { t(3, g.grupo); out.push(tab(["Nome", "Para que serve", "Onde", "Se faltar", "Observação"], g.itens.map((i) => [i[0], i[1], i[2], i[3], i[4]]))); }
    return out.join("\n");
  }
  function baixar(nome, texto) {
    const url = URL.createObjectURL(new Blob([texto], { type: "text/markdown;charset=utf-8" }));
    const a = h("a", { href: url, download: nome });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  const ABAS_INFRA = [["organograma", "Organograma", abaOrganograma], ["contas", "Sites e logins", abaContas], ["passos", "Passo a passo", abaPassos], ["banco", "Banco de dados", abaBanco], ["seguranca", "Segurança", abaSeguranca], ["dependencias", "Dependências", abaDependencias]];
  TELAS.infra = (c) => com(c, async () => {
    const [r, m] = await Promise.all([api("infra_listar"), api("mapa_listar")]);
    if (!c.isConnected) return;
    const d = { ...r, ...m };
    $("#sub").textContent = "Como o app é montado, o que ele usa e como está protegido.";
    let aba = ABAS_INFRA.some((x) => x[0] === param("aba")) ? param("aba") : "organograma";
    const corpo = h("div", {}), abas = h("div", { class: "abas nao-imprime" });
    function desenhar() {
      const quantos = { contas: (d.contas || []).reduce((n, g) => n + g.itens.length, 0), passos: d.mapa.fluxos.length, banco: d.banco.tabelas.length, seguranca: d.mapa.seguranca.riscos.length, dependencias: d.dependencias.reduce((n, g) => n + g.itens.length, 0) };
      abas.replaceChildren(...ABAS_INFRA.map(([k, t]) => h("button", { class: k === aba ? "ativo" : "", type: "button", on: { click: () => { aba = k; desenhar(); } } }, quantos[k] ? `${t} (${quantos[k]})` : t)));
      corpo.replaceChildren();
      juntar(corpo, ABAS_INFRA.find((x) => x[0] === aba)[2](d));
    }
    // imprimir leva todas as abas, com os fluxos abertos; depois volta à aba em que estava
    function imprimir() {
      corpo.replaceChildren();
      juntar(corpo, ABAS_INFRA.map(([, t, fn]) => [h("h1", { class: "parte" }, t), fn(d, true)]));
      for (const x of corpo.querySelectorAll("details")) x.open = true;
      addEventListener("afterprint", desenhar, { once: true });
      window.print();
    }
    c.replaceChildren(h("div", { class: "ferramentas nao-imprime" },
      botao("Baixar relatório", "sm", async () => baixar(`VTG-infraestrutura-${new Date().toLocaleDateString("en-CA", { timeZone: "America/Bahia" })}.md`, relatorio(d))),
      botao("Imprimir ou salvar PDF", "sec sm", async () => imprimir()),
      h("span", { class: "muted small" }, `Mapa revisado em ${d.mapa.atualizado}. Confidencial.`)), abas, corpo);
    desenhar();
  });

  // ---------- administradores ----------
  TELAS.admins = (c) => com(c, async () => {
    const lista = await api("admins_listar");
    if (!c.isConnected) return;
    const recarregar = () => TELAS.admins(c);
    const email = h("input", { type: "email", maxlength: "254", required: true, autocomplete: "off" });
    const nome = h("input", { maxlength: "80", autocomplete: "off" });
    const nivel = h("select", {}, ["leitura", "admin", "dono"].map((n) => h("option", { value: n }, NIVEL_TXT[n])));
    const aviso1 = h("div", {});
    const f = h("form", { class: "cartao" }, h("h2", {}, "Adicionar administrador"),
      h("p", { class: "muted small" }, "A pessoa precisa já ter uma conta (crie em Supabase > Authentication > Users) e, de preferência, já ter entrado aqui uma vez para ativar o segundo fator."),
      h("div", { class: "linha2" }, campo("E-mail da conta", email), campo("Nome", nome)), campo("Nível", nivel), h("p", {}), h("button", { type: "submit" }, "Adicionar"), aviso1);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault(); aviso1.replaceChildren();
      if (!(await confirmar("Adicionar administrador", `${email.value.trim()} passará a ser ${NIVEL_TXT[nivel.value]}.`, "Adicionar", nivel.value !== "leitura"))) return;
      try { await api("admin_adicionar", { email: email.value.trim(), nome: nome.value, nivel: nivel.value }); aviso("Administrador adicionado."); recarregar(); } catch (e) { aviso1.append(h("div", { class: "msg err" }, textoErro(e))); }
    });
    c.replaceChildren(f, tabela([
      ["E-mail", (a) => [a.email || "—", a.usuario_id === eu.id ? pill("você", "azul") : null]], ["Nome", (a) => a.nome || "—"],
      ["Nível", (a) => { if (a.usuario_id === eu.id) return NIVEL_TXT[a.nivel]; const s = h("select", {}, ["leitura", "admin", "dono"].map((n) => h("option", { value: n, selected: n === a.nivel }, NIVEL_TXT[n])));
        s.addEventListener("change", async () => { const v = s.value; s.value = a.nivel; if (!(await confirmar("Mudar nível", `${a.email}: ${NIVEL_TXT[a.nivel]} → ${NIVEL_TXT[v]}.`, "Mudar", true))) return; try { await api("admin_alterar", { id: a.usuario_id, nivel: v }); aviso("Nível alterado."); recarregar(); } catch (e) { erro(e); } });
        return s; }],
      ["Situação", (a) => a.ativo ? pill("Ativo", "ok") : pill("Inativo", "bad")], ["Último acesso", (a) => dt(a.ultimo_acesso)], ["Desde", (a) => dt(a.criado_em)],
      ["", (a) => a.usuario_id === eu.id ? null : botao(a.ativo ? "Desativar" : "Reativar", a.ativo ? "bad sm" : "ok sm", async () => {
        if (!(await confirmar(a.ativo ? "Desativar administrador" : "Reativar administrador", `${a.email} ${a.ativo ? "perde o acesso ao painel na hora." : "volta a ter acesso ao painel."}`, a.ativo ? "Desativar" : "Reativar", a.ativo))) return;
        await api("admin_alterar", { id: a.usuario_id, ativo: !a.ativo }); aviso("Atualizado."); recarregar();
      })],
    ], lista));
  });

  // ---------- auditoria ----------
  const ACOES_AUD = ["acesso_negado", "consultas_conta_listar", "consultas_conta_exportar", "usuario_banir", "usuario_conceder_dias", "usuario_retirar_dias", "usuario_link_acesso", "usuarios_listar", "usuario_detalhe", "despachante_criar", "despachante_editar", "despachante_verificar", "despachante_regenerar_codigo", "identidade_ver", "identidade_corrigir", "vinculo_revogar", "pacote_revogar", "anuncio_publicar", "anuncio_excluir", "denuncia_descartar", "config_definir", "admin_adicionar", "admin_alterar", "master_definir", "uso_detalhe", "consultas_listar", "assinantes_listar", "margem_salvar"];
  TELAS.auditoria = (c) => {
    let pagina = 0, acao = "";
    const corpo = h("div", {});
    const sel = h("select", {}, [h("option", { value: "" }, "Todas as ações"), ...ACOES_AUD.map((a) => h("option", { value: a }, a))]);
    sel.addEventListener("change", () => { acao = sel.value; pagina = 0; carregar(); });
    function carregar() {
      return com(corpo, async () => {
        const r = await api("auditoria_listar", { pagina, filtro_acao: acao });
        if (!corpo.isConnected) return;
        corpo.replaceChildren(tabela([
          ["Quando", (a) => dt(a.em)], ["Quem", (a) => a.admin_email || "—"], ["Ação", (a) => h("span", { class: "mono" }, a.acao)],
          ["Alvo", (a) => [a.alvo_tipo || "", a.alvo_id ? h("div", { class: "small muted mono" }, String(a.alvo_id).slice(0, 36)) : null]],
          ["Detalhes", (a) => h("div", { class: "json mono", title: JSON.stringify(a.detalhes ?? {}) }, JSON.stringify(a.detalhes ?? {}))],
          ["IP", (a) => a.ip || "—"], ["Resultado", (a) => pill(a.resultado, a.resultado === "ok" ? "ok" : a.resultado === "negado" ? "warn" : "bad")],
        ], r.itens), paginacao(r.total, "registro(s)", pagina, (d) => { pagina += d; carregar(); }));
      });
    }
    c.replaceChildren(h("div", { class: "ferramentas" }, sel, h("span", { class: "muted small" }, "Registro permanente: nem o banco permite alterar ou apagar linhas.")), corpo);
    carregar();
  };

  // ---------- sessão: inatividade e outras abas ----------
  const OCIOSO_MS = 2 * 60 * 60 * 1000; // 2 horas (era 15 minutos até 16/12/2026)
  let ultimo = Date.now();
  for (const ev of ["pointerdown", "keydown", "scroll"]) addEventListener(ev, () => { ultimo = Date.now(); }, { passive: true });
  setInterval(async () => {
    if (eu && Date.now() - ultimo > OCIOSO_MS) { await sb.auth.signOut(); telaLogin("Você foi desconectado por inatividade (2 horas)."); }
  }, 30000);
  sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT" && eu) { eu = null; telaLogin(); } });

  iniciar();
})();
