-- Legenda editada de cada vídeo (substitui a do videos.json)
CREATE TABLE IF NOT EXISTS legendas (
  cliente TEXT NOT NULL,
  video   TEXT NOT NULL,
  texto   TEXT NOT NULL,
  nome    TEXT,
  quando  TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (cliente, video)
);
