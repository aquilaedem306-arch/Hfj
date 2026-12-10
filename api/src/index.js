// API de aprovação de vídeos (Cloudflare Worker + banco D1)
// Rotas públicas (página de cada cliente):
//   GET  /api/c/:cliente           -> comentários e status do cliente
//   POST /api/c/:cliente           -> {tipo:'comentario'|'status'|'legenda', ...}
// Rotas do painel (precisam de login com a senha PAINEL_SENHA):
//   POST /api/admin/entrar         -> {senha} => {token}
//   GET  /api/admin/tudo           -> todos os clientes, status e comentários
//   POST /api/admin/resolver       -> {id, resolvido}
//   POST /api/admin/apagar         -> {tabela:'comentarios'|'status', id}

import PAINEL from './painel.html';

const ORIGEM_OK = /^https?:\/\/([a-z0-9-]+\.)*edemaquila\.com\.br$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const STATUS_OK = ['aprovado', 'ajuste', 'aguardando'];
const DIAS_LOGIN = 30;

const limpa = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

function cors(req) {
  const o = req.headers.get('Origin') || '';
  if (!ORIGEM_OK.test(o)) return {};
  return {
    'Access-Control-Allow-Origin': o,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(req, obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(req) },
  });
}

async function corpo(req) {
  try { return JSON.parse(await req.text() || '{}'); } catch { return {}; }
}

// ---------- login do painel ----------
const enc = new TextEncoder();
async function chave(env) {
  return crypto.subtle.importKey('raw', enc.encode('painel:' + env.PAINEL_SENHA), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}
async function assina(env, texto) {
  const sig = await crypto.subtle.sign('HMAC', await chave(env), enc.encode(texto));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function iguais(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function logado(req, env) {
  if (!env.PAINEL_SENHA) return false;
  const tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const [exp, sig] = tok.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return iguais(sig, await assina(env, exp));
}

// ---------- dados ----------
async function dadosCliente(env, cli) {
  const com = await env.DB.prepare(
    'SELECT id, video, versao, t, nome, texto, resolvido, quando FROM comentarios WHERE cliente = ? ORDER BY id'
  ).bind(cli).all();
  // último status de cada vídeo@versão
  const st = await env.DB.prepare(
    `SELECT s.id, s.video, s.versao, s.status, s.nome, s.quando FROM status s
     JOIN (SELECT video, versao, MAX(id) AS mid FROM status WHERE cliente = ? GROUP BY video, versao) u ON u.mid = s.id`
  ).bind(cli).all();
  const status = {};
  for (const r of st.results) status[r.video + '@' + r.versao] = { id: r.id, status: r.status, nome: r.nome, quando: r.quando };
  const lg = await env.DB.prepare('SELECT video, texto, nome, quando FROM legendas WHERE cliente = ?').bind(cli).all();
  const legendas = {};
  for (const r of lg.results) legendas[r.video] = { texto: r.texto, nome: r.nome, quando: r.quando };
  return {
    comentarios: com.results.map(r => ({ ...r, resolvido: !!r.resolvido })),
    status,
    legendas,
  };
}

async function cliente(env, id) {
  return env.DB.prepare('SELECT id, nome, site FROM clientes WHERE id = ? AND ativo = 1').bind(id).first();
}


// ---------- Instagram (postagem automática) ----------
const IG = 'https://graph.instagram.com';
const PAINEL_URL = 'https://edemaquila.com.br/';
const retornoUrl = (req) => new URL('/api/instagram/retorno', req.url).toString();

async function igGet(path, params) {
  const u = new URL(IG + path);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
  const r = await fetch(u);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error((d.error && d.error.message) || ('Instagram respondeu ' + r.status));
  return d;
}
async function igPost(path, params) {
  const r = await fetch(IG + path, { method: 'POST', body: new URLSearchParams(params) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error((d.error && d.error.message) || ('Instagram respondeu ' + r.status));
  return d;
}

async function postagensCliente(env, cli) {
  const r = await env.DB.prepare(
    `SELECT id, video, versao, quando, estado, link, erro FROM postagens WHERE cliente = ? AND estado != 'cancelado' ORDER BY id`
  ).bind(cli).all();
  const out = {};
  for (const x of r.results) out[x.video + '@' + x.versao] = x; // fica a mais recente
  return out;
}
async function contaIg(env, cli) {
  return env.DB.prepare('SELECT ig_id, usuario, token, expira FROM instagram WHERE cliente = ?').bind(cli).first();
}
async function aprovado(env, cli, video, versao) {
  const r = await env.DB.prepare(
    'SELECT status FROM status WHERE cliente = ? AND video = ? AND versao = ? ORDER BY id DESC LIMIT 1'
  ).bind(cli, video, versao).first();
  return !!r && r.status === 'aprovado';
}
async function marca(env, id, campos) {
  const ks = Object.keys(campos);
  await env.DB.prepare(`UPDATE postagens SET ${ks.map(k => k + ' = ?').join(', ')}, atualizado = datetime('now') WHERE id = ?`)
    .bind(...ks.map(k => campos[k]), id).run();
}

// roda a cada 5 minutos: publica o que chegou na hora e acompanha o processamento
async function rodada(env) {
  const agora = new Date().toISOString();
  // 1) vídeos que o Instagram ainda está processando
  const proc = await env.DB.prepare(`SELECT * FROM postagens WHERE estado = 'processando'`).all();
  for (const p of proc.results) {
    const conta = await contaIg(env, p.cliente);
    if (!conta) { await marca(env, p.id, { estado: 'erro', erro: 'Instagram do cliente não está conectado' }); continue; }
    try {
      const st = await igGet('/' + p.container, { fields: 'status_code,status', access_token: conta.token });
      if (st.status_code === 'FINISHED') {
        const pub = await igPost('/' + conta.ig_id + '/media_publish', { creation_id: p.container, access_token: conta.token });
        let link = '';
        try { link = (await igGet('/' + pub.id, { fields: 'permalink', access_token: conta.token })).permalink || ''; } catch {}
        await marca(env, p.id, { estado: 'postado', media_id: pub.id, link, erro: null });
      } else if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
        await marca(env, p.id, { estado: 'erro', erro: 'O Instagram não aceitou o vídeo: ' + (st.status || st.status_code) });
      } else if (Date.now() - Date.parse(p.atualizado.replace(' ', 'T') + 'Z') > 3 * 3600e3) {
        await marca(env, p.id, { estado: 'erro', erro: 'O Instagram demorou demais para processar o vídeo' });
      }
    } catch (e) { await marca(env, p.id, { estado: 'erro', erro: String(e.message || e).slice(0, 300) }); }
  }
  // 2) agendados cuja hora chegou
  const prontos = await env.DB.prepare(`SELECT * FROM postagens WHERE estado = 'agendado' AND quando <= ? ORDER BY quando LIMIT 10`).bind(agora).all();
  for (const p of prontos.results) {
    if (!(await aprovado(env, p.cliente, p.video, p.versao))) {
      await marca(env, p.id, { estado: 'sem_aprovacao', erro: 'Não foi postado porque o cliente ainda não tinha aprovado' });
      continue;
    }
    const conta = await contaIg(env, p.cliente);
    if (!conta) { await marca(env, p.id, { estado: 'erro', erro: 'Instagram do cliente não está conectado' }); continue; }
    const lgEd = await env.DB.prepare('SELECT texto FROM legendas WHERE cliente = ? AND video = ?').bind(p.cliente, p.video).first();
    if (lgEd) p.legenda = lgEd.texto;
    try {
      const c = await igPost('/' + conta.ig_id + '/media', {
        media_type: 'REELS', video_url: p.video_url, caption: p.legenda || '', share_to_feed: 'true', access_token: conta.token,
      });
      await marca(env, p.id, { estado: 'processando', container: c.id, erro: null });
    } catch (e) { await marca(env, p.id, { estado: 'erro', erro: String(e.message || e).slice(0, 300) }); }
  }
  // 3) renova as chaves que vencem em menos de 15 dias (elas duram 60)
  const contas = await env.DB.prepare('SELECT cliente, token, expira FROM instagram').all();
  for (const c of contas.results) {
    if (c.expira && Date.parse(c.expira) - Date.now() > 15 * 864e5) continue;
    try {
      const r = await igGet('/refresh_access_token', { grant_type: 'ig_refresh_token', access_token: c.token });
      await env.DB.prepare(`UPDATE instagram SET token = ?, expira = ?, atualizado = datetime('now') WHERE cliente = ?`)
        .bind(r.access_token, new Date(Date.now() + (r.expires_in || 5184000) * 1000).toISOString(), c.cliente).run();
    } catch {}
  }
}

async function retornoInstagram(req, env, url) {
  const volta = (cli, msg) => Response.redirect(PAINEL_URL + '#' + (cli || '') + (msg ? '?ig=' + encodeURIComponent(msg) : ''), 302);
  const estado = url.searchParams.get('state') || '';
  const [cli, exp, sig] = estado.split('.');
  if (!cli || !exp || !sig || Number(exp) < Date.now() || !iguais(sig, await assina(env, 'ig:' + cli + '.' + exp))) return volta(cli, 'link vencido, tente de novo');
  if (url.searchParams.get('error')) return volta(cli, 'conexão cancelada');
  const code = (url.searchParams.get('code') || '').replace(/#_$/, '');
  try {
    const curto = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: env.IG_APP_ID, client_secret: env.IG_APP_SECRET, grant_type: 'authorization_code', redirect_uri: retornoUrl(req), code }),
    }).then(r => r.json());
    if (!curto.access_token) throw new Error((curto.error_message || 'sem chave'));
    const longo = await igGet('/access_token', { grant_type: 'ig_exchange_token', client_secret: env.IG_APP_SECRET, access_token: curto.access_token });
    const eu = await igGet('/me', { fields: 'user_id,username', access_token: longo.access_token });
    await env.DB.prepare(
      `INSERT INTO instagram (cliente, ig_id, usuario, token, expira) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(cliente) DO UPDATE SET ig_id = excluded.ig_id, usuario = excluded.usuario, token = excluded.token, expira = excluded.expira, atualizado = datetime('now')`
    ).bind(cli, String(eu.user_id || curto.user_id), eu.username || '', longo.access_token,
      new Date(Date.now() + (longo.expires_in || 5184000) * 1000).toISOString()).run();
    return volta(cli, 'conectado');
  } catch (e) {
    return volta(cli, 'erro: ' + String(e.message || e).slice(0, 120));
  }
}

// ---------- rotas ----------
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(rodada(env));
  },

  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

    try {
      if ((p === '/' || p === '/painel') && req.method === 'GET')
        return new Response(PAINEL, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
      if (p === '/api') return json(req, { ok: true, servico: 'edemaquila-api' });

      if (p === '/api/instagram/retorno' && req.method === 'GET') return retornoInstagram(req, env, url);

      // ----- página do cliente -----
      const m = p.match(/^\/api\/c\/([a-z0-9-]{1,40})$/);
      if (m) {
        const c = await cliente(env, m[1]);
        if (!c) return json(req, { ok: false, erro: 'cliente não encontrado' }, 404);

        if (req.method === 'GET') return json(req, { ok: true, ...(await dadosCliente(env, c.id)) });

        if (req.method === 'POST') {
          const d = await corpo(req);
          const video = limpa(d.video, 60), versao = Math.max(1, Math.floor(Number(d.versao) || 1));
          const nome = limpa(d.nome, 60) || 'Cliente';
          if (!video) return json(req, { ok: false, erro: 'faltou o vídeo' }, 400);

          if (d.tipo === 'comentario') {
            const texto = limpa(d.texto, 1000);
            if (!texto) return json(req, { ok: false, erro: 'comentário vazio' }, 400);
            const t = Math.max(0, Math.min(600, Number(d.t) || 0));
            const r = await env.DB.prepare(
              'INSERT INTO comentarios (cliente, video, versao, t, nome, texto) VALUES (?, ?, ?, ?, ?, ?)'
            ).bind(c.id, video, versao, t, nome, texto).run();
            return json(req, { ok: true, id: r.meta.last_row_id });
          }
          if (d.tipo === 'status') {
            const s = STATUS_OK.includes(d.status) ? d.status : 'aguardando';
            await env.DB.prepare('INSERT INTO status (cliente, video, versao, status, nome) VALUES (?, ?, ?, ?, ?)')
              .bind(c.id, video, versao, s, nome).run();
            return json(req, { ok: true });
          }
          if (d.tipo === 'legenda') {
            const texto = String(d.texto == null ? '' : d.texto).replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, 2200);
            await env.DB.prepare(
              `INSERT INTO legendas (cliente, video, texto, nome, quando) VALUES (?, ?, ?, ?, datetime('now'))
               ON CONFLICT(cliente, video) DO UPDATE SET texto = excluded.texto, nome = excluded.nome, quando = excluded.quando`
            ).bind(c.id, video, texto, nome).run();
            return json(req, { ok: true });
          }
          return json(req, { ok: false, erro: 'tipo desconhecido' }, 400);
        }
      }

      // ----- painel -----
      if (p === '/api/admin/entrar' && req.method === 'POST') {
        if (!env.PAINEL_SENHA) return json(req, { ok: false, erro: 'a senha do painel ainda não foi configurada' }, 503);
        const d = await corpo(req);
        if (!iguais(String(d.senha || ''), env.PAINEL_SENHA)) {
          await new Promise(r => setTimeout(r, 800));
          return json(req, { ok: false, erro: 'senha incorreta' }, 401);
        }
        const exp = String(Date.now() + DIAS_LOGIN * 864e5);
        return json(req, { ok: true, token: exp + '.' + (await assina(env, exp)) });
      }

      if (p.startsWith('/api/admin/')) {
        if (!(await logado(req, env))) return json(req, { ok: false, erro: 'entre com a senha do painel' }, 401);

        if (p === '/api/admin/tudo' && req.method === 'GET') {
          const cl = await env.DB.prepare('SELECT id, nome, site FROM clientes WHERE ativo = 1 ORDER BY nome').all();
          const clientes = [];
          for (const c of cl.results) {
            const conta = await contaIg(env, c.id);
            clientes.push({ ...c, ...(await dadosCliente(env, c.id)), postagens: await postagensCliente(env, c.id),
              instagram: conta ? { usuario: conta.usuario, expira: conta.expira } : null });
          }
          return json(req, { ok: true, clientes });
        }
        if (p === '/api/admin/instagram/conectar' && req.method === 'GET') {
          if (!env.IG_APP_ID || !env.IG_APP_SECRET) return json(req, { ok: false, erro: 'o aplicativo da Meta ainda não foi configurado' }, 503);
          const cli = limpa(url.searchParams.get('c'), 40);
          if (!(await cliente(env, cli))) return json(req, { ok: false, erro: 'cliente não encontrado' }, 404);
          const exp = String(Date.now() + 30 * 60e3);
          const state = cli + '.' + exp + '.' + (await assina(env, 'ig:' + cli + '.' + exp));
          const u = new URL('https://www.instagram.com/oauth/authorize');
          u.searchParams.set('client_id', env.IG_APP_ID);
          u.searchParams.set('redirect_uri', retornoUrl(req));
          u.searchParams.set('response_type', 'code');
          u.searchParams.set('scope', 'instagram_business_basic,instagram_business_content_publish');
          u.searchParams.set('state', state);
          return json(req, { ok: true, url: u.toString() });
        }
        if (p === '/api/admin/agendar' && req.method === 'POST') {
          const d = await corpo(req);
          const cli = limpa(d.cliente, 40), video = limpa(d.video, 60), versao = Math.max(1, Math.floor(Number(d.versao) || 1));
          const quando = new Date(String(d.quando || ''));
          const vurl = String(d.video_url || '');
          if (!(await cliente(env, cli)) || !video) return json(req, { ok: false, erro: 'vídeo inválido' }, 400);
          if (isNaN(quando)) return json(req, { ok: false, erro: 'data ou hora inválida' }, 400);
          if (!/^https:\/\/[a-z0-9.-]+\.edemaquila\.com\.br\//.test(vurl)) return json(req, { ok: false, erro: 'endereço do vídeo inválido' }, 400);
          await env.DB.prepare(`UPDATE postagens SET estado = 'cancelado', atualizado = datetime('now') WHERE cliente = ? AND video = ? AND versao = ? AND estado IN ('agendado','sem_aprovacao','erro')`)
            .bind(cli, video, versao).run();
          const r = await env.DB.prepare('INSERT INTO postagens (cliente, video, versao, legenda, video_url, quando) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(cli, video, versao, String(d.legenda == null ? '' : d.legenda).replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').slice(0, 2200), vurl, quando.toISOString()).run();
          return json(req, { ok: true, id: r.meta.last_row_id });
        }
        if (p === '/api/admin/cancelar' && req.method === 'POST') {
          const d = await corpo(req);
          await env.DB.prepare(`UPDATE postagens SET estado = 'cancelado', atualizado = datetime('now') WHERE id = ? AND estado IN ('agendado','sem_aprovacao','erro')`)
            .bind(Number(d.id) || 0).run();
          return json(req, { ok: true });
        }
        if (p === '/api/admin/resolver' && req.method === 'POST') {
          const d = await corpo(req);
          await env.DB.prepare('UPDATE comentarios SET resolvido = ? WHERE id = ?').bind(d.resolvido ? 1 : 0, Number(d.id) || 0).run();
          return json(req, { ok: true });
        }
        if (p === '/api/admin/apagar' && req.method === 'POST') {
          const d = await corpo(req);
          const tab = d.tabela === 'status' ? 'status' : 'comentarios';
          await env.DB.prepare(`DELETE FROM ${tab} WHERE id = ?`).bind(Number(d.id) || 0).run();
          return json(req, { ok: true });
        }
      }

      return json(req, { ok: false, erro: 'endereço não encontrado' }, 404);
    } catch (e) {
      return json(req, { ok: false, erro: 'erro no servidor' }, 500);
    }
  },
};
