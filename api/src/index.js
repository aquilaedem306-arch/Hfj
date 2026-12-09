// API de aprovação de vídeos (Cloudflare Worker + banco D1)
// Rotas públicas (página de cada cliente):
//   GET  /api/c/:cliente           -> comentários e status do cliente
//   POST /api/c/:cliente           -> {tipo:'comentario'|'status', ...}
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
  return {
    comentarios: com.results.map(r => ({ ...r, resolvido: !!r.resolvido })),
    status,
  };
}

async function cliente(env, id) {
  return env.DB.prepare('SELECT id, nome, site FROM clientes WHERE id = ? AND ativo = 1').bind(id).first();
}

// ---------- rotas ----------
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

    try {
      if ((p === '/' || p === '/painel') && req.method === 'GET')
        return new Response(PAINEL, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
      if (p === '/api') return json(req, { ok: true, servico: 'edemaquila-api' });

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
          for (const c of cl.results) clientes.push({ ...c, ...(await dadosCliente(env, c.id)) });
          return json(req, { ok: true, clientes });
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
