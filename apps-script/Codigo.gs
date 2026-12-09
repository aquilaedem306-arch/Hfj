// Guarda os comentários e aprovações da página de aprovação de Reels.
// Cole este código no Apps Script de uma planilha do Google e publique como "App da Web".

const ABA_COMENT = 'Comentarios';
const ABA_STATUS = 'Status';

function aba_(nome, cab) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(nome);
  if (!sh) { sh = ss.insertSheet(nome); sh.appendRow(cab); sh.setFrozenRows(1); }
  return sh;
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function limpa_(s, max) { return String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').slice(0, max); }

// Lê tudo de um cliente: comentários e status de cada vídeo
function doGet(e) {
  const cli = limpa_(e.parameter.c, 40);
  const com = aba_(ABA_COMENT, ['quando', 'cliente', 'video', 'versao', 'segundo', 'nome', 'texto', 'resolvido']).getDataRange().getValues().slice(1)
    .filter(r => r[1] === cli)
    .map(r => ({ quando: r[0], video: r[2], versao: r[3], t: Number(r[4]), nome: r[5], texto: r[6], resolvido: r[7] === true || r[7] === 'sim' }));
  const st = {};
  aba_(ABA_STATUS, ['quando', 'cliente', 'video', 'versao', 'status', 'nome']).getDataRange().getValues().slice(1)
    .filter(r => r[1] === cli)
    .forEach(r => { st[r[2] + '@' + r[3]] = { status: r[4], nome: r[5], quando: r[0] }; }); // a última linha vale
  return json_({ ok: true, comentarios: com, status: st });
}

// Grava um comentário ou uma aprovação
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const d = JSON.parse(e.postData.contents || '{}');
    const cli = limpa_(d.cliente, 40), vid = limpa_(d.video, 60), ver = Number(d.versao) || 1, nome = limpa_(d.nome, 60) || 'Cliente';
    if (!cli || !vid) return json_({ ok: false, erro: 'faltou cliente ou vídeo' });
    if (d.tipo === 'comentario') {
      const txt = limpa_(d.texto, 1000);
      if (!txt) return json_({ ok: false, erro: 'comentário vazio' });
      aba_(ABA_COMENT, ['quando', 'cliente', 'video', 'versao', 'segundo', 'nome', 'texto', 'resolvido'])
        .appendRow([new Date(), cli, vid, ver, Math.max(0, Number(d.t) || 0), nome, txt, '']);
    } else if (d.tipo === 'status') {
      const s = ['aprovado', 'ajuste'].indexOf(d.status) >= 0 ? d.status : 'aguardando';
      aba_(ABA_STATUS, ['quando', 'cliente', 'video', 'versao', 'status', 'nome']).appendRow([new Date(), cli, vid, ver, s, nome]);
    } else return json_({ ok: false, erro: 'tipo desconhecido' });
    return json_({ ok: true });
  } finally { lock.releaseLock(); }
}
