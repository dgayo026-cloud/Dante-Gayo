-- Al cambiar la ficha de alguien, sus partidos se quedan con los datos de entonces (domain/people.py, keep_history). Si en uno no estaba en la
-- lista, la aplicación lo apunta: 1 = lo apuntó ella. Esa fila se va sola cuando en el partido ya no queda nada suyo; editarla la hace de la persona.
ALTER TABLE participations ADD COLUMN implied BOOLEAN NOT NULL DEFAULT 0;
