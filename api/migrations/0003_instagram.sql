-- Conta do Instagram de cada cliente e postagens agendadas
CREATE TABLE IF NOT EXISTS instagram (
  cliente    TEXT PRIMARY KEY,
  ig_id      TEXT NOT NULL,
  usuario    TEXT,
  token      TEXT NOT NULL,
  expira     TEXT,
  atualizado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS postagens (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente    TEXT NOT NULL,
  video      TEXT NOT NULL,
  versao     INTEGER NOT NULL,
  legenda    TEXT,
  video_url  TEXT NOT NULL,
  quando     TEXT NOT NULL,
  estado     TEXT NOT NULL DEFAULT 'agendado',
  container  TEXT,
  media_id   TEXT,
  link       TEXT,
  erro       TEXT,
  criado     TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS post_cli ON postagens (cliente, video, versao);
CREATE INDEX IF NOT EXISTS post_estado ON postagens (estado, quando);
