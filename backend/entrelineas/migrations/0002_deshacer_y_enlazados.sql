-- Un paso del diario que ya no se puede deshacer ni rehacer, porque lo que citaba se ha borrado, se aparta para no
-- cerrar el paso a los anteriores.
ALTER TABLE change_groups ADD COLUMN stuck BOOLEAN NOT NULL DEFAULT 0;

-- Fecha de modificación (ns) de un vídeo enlazado la última vez que se comprobó que era el que se importó. NULL = no se sabe.
ALTER TABLE video_assets ADD COLUMN linked_mtime_ns INTEGER;
