-- Clientes, aprovações e comentários dos vídeos
CREATE TABLE IF NOT EXISTS clientes (
  id     TEXT PRIMARY KEY,
  nome   TEXT NOT NULL,
  site   TEXT NOT NULL,
  ativo  INTEGER NOT NULL DEFAULT 1,
  criado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS status (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente TEXT NOT NULL,
  video   TEXT NOT NULL,
  versao  INTEGER NOT NULL,
  status  TEXT NOT NULL,
  nome    TEXT,
  quando  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS status_cli ON status (cliente, video, versao);

CREATE TABLE IF NOT EXISTS comentarios (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente   TEXT NOT NULL,
  video     TEXT NOT NULL,
  versao    INTEGER NOT NULL,
  t         REAL NOT NULL DEFAULT 0,
  nome      TEXT,
  texto     TEXT NOT NULL,
  resolvido INTEGER NOT NULL DEFAULT 0,
  quando    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS com_cli ON comentarios (cliente, video, versao);

INSERT OR IGNORE INTO clientes (id, nome, site) VALUES
  ('hfj', 'HFJ Soluções Elétricas', 'https://hfj.edemaquila.com.br');
