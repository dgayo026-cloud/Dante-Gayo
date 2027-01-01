/** Mi temporada: filtros, ficha de temporada, comparación y unión de fichas. */
export const temporada = {
  titulo: 'Temporada', mi_temporada: 'Mi temporada',

  // Filtros
  filtros: 'Qué partidos cuentan', f_temporada: 'Temporada', f_temporada_todas: 'Todas las temporadas', f_competicion: 'Competición', f_competicion_todas: 'Todas las competiciones', f_grupo: 'Grupo', f_grupo_todos: 'Todos los grupos',
  f_tipo: 'Liga, copa o amistoso', f_tipo_todos: 'Liga, copa y amistosos', f_equipo: 'Equipo con el que jugó', f_equipo_todos: 'Con cualquier equipo', f_parte_todas: 'Partido entero', f_formato: 'Formato', f_formato_todos: 'Todos los formatos',
  f_desde: 'Desde', f_hasta: 'Hasta', f_no_esta: 'Ya no está',

  // Recuentos
  jugados: 'Partidos jugados', jugados_de_uno: 'de {n} partido', jugados_de_otros: 'de {n} partidos',
  convocatorias: 'Convocatorias', convocatorias_no: 'No se han apuntado',
  titular: 'Titular', titular_de_uno: 'de {n} en el que consta', titular_de_otros: 'de {n} en los que consta', titular_no: 'No consta en ningún partido',
  revisados: 'Partidos revisados', a_medias_uno: '{n} a medias', a_medias_otros: '{n} a medias', sin_video_uno: '{n} sin vídeo', sin_video_otros: '{n} sin vídeo',
  min_jugados: 'Minutos jugados', min_jugados_de_uno: 'Consta en {k} de {n} partido', min_jugados_de_otros: 'Consta en {k} de {n} partidos', min_jugados_no: 'No constan. Se apuntan al preparar el partido',
  min_visibles: 'Minutos en imagen', min_revisados: 'Minutos revisados', min_detalle: 'De dónde salen los minutos', posiciones: 'Posiciones', posiciones_no: 'Sin indicar',

  // Totales y jornadas
  totales: 'Lo que suma', totales_ayuda: 'Pulsa una cifra para ver de qué jornadas sale y, desde ahí, sus jugadas.',
  evolucion: 'Jornada a jornada', jornadas: 'Partidos', jornada: 'Jornada', jornada_corta: 'J{n}', partido: 'Partido', contra: 'contra {rival}',
  ese_dia: 'Ese día', titular_si: 'Titular', suplente: 'Suplente', no_jugo: 'No jugó', con_equipo: 'con {equipo}', video: 'Vídeo', cobertura: 'Lo revisado', antes_de_recibir: 'Antes de recibir',
  repasadas_uno: '{n} de {m} repasada', repasadas_otros: '{n} de {m} repasadas', sin_recepciones: 'Ninguna en lo revisado',
  estado_none: 'Sin grabación', estado_imported: 'Vídeo importado', estado_preparing: 'Preparando el vídeo', estado_analysing: 'En análisis', estado_to_review: 'Por revisar', estado_reviewed: 'Revisado',
  editar_dia: 'Cambiar cómo estuvo en {x}', dia_titulo: 'Cómo estuvo en {x}', dia_ayuda: 'Solo cambia este partido. Su ficha y los demás partidos se quedan igual.', dia_dorsal: 'Dorsal de ese día', dia_titular: '¿Empezó jugando?', dia_no_consta: 'No consta',
  por_confirmar_uno: '{n} por confirmar', por_confirmar_otros: '{n} por confirmar',
  vacio: 'Ningún partido con estos filtros', vacio_texto: 'Quita alguno para volver a ver sus datos.',

  // De una cifra a sus jornadas y a su vídeo
  cifra_jornadas_uno: 'Sale de {n} jornada de {m}', cifra_jornadas_otros: 'Sale de {n} jornadas de {m}', cifra_volver: 'Volver a las jornadas', cifra_ver_todas_uno: 'Ver la jugada', cifra_ver_todas_otros: 'Ver las {n} jugadas seguidas',
  cifra_ver_en: '{partido}: {valor}. Ver las jugadas', cifra_jugadas_uno: '{n} jugada', cifra_jugadas_otros: '{n} jugadas', cifra_pct: 'El porcentaje total sale de sumar las jugadas de todas las jornadas, no de hacer la media.',

  // Colección de clips
  coleccion_crear: 'Crear colección de clips', coleccion_titulo: 'Colección con sus jugadas', coleccion_ayuda: 'Se crea un clip de cada jugada confirmada de los partidos que estás viendo y se reúnen en Clips.', coleccion_que: 'Qué jugadas', coleccion_nombre: 'Nombre de la colección',
  coleccion_guardar_uno: 'Crear con {n} jugada', coleccion_guardar_otros: 'Crear con {n} jugadas', coleccion_nada: 'Elige alguna acción', coleccion_muchas: 'Son {n} jugadas y caben {max} en una colección. Elige menos acciones o acota los partidos.',

  // Equipo
  sin_dueno: 'De quién son las jugadas', sin_dueno_ayuda: 'Las que aún no tienen jugador cuentan en el equipo, pero en ninguna ficha. No se reparten.', col_accion: 'Acción', col_equipo: 'Del equipo', col_atribuidas: 'Con jugador', col_sin_atribuir: 'Sin saber de quién',
  sin_dueno_ver_uno: '{accion}: {n} sin saber de quién. Ver la jugada', sin_dueno_ver_otros: '{accion}: {n} sin saber de quién. Ver las jugadas', sin_dueno_ninguna: 'Ninguna', sin_dueno_video: '{accion} sin saber de quién',
  jugadores: 'Jugadores', col_jugador: 'Jugador', col_partidos: 'Partidos', col_min_revisados: 'Minutos revisados', jugadores_vacio: 'Ningún jugador en estos partidos', jugadores_nota: 'La suma de los jugadores puede ser menor que la del equipo: faltan las jugadas sin saber de quién.',
  equipo_vacio: 'Todavía no hay partidos de este equipo', equipo_vacio_texto: 'Añade el vídeo de una jornada y aquí verás sus datos.',

  // Comparar compañeros
  modo: 'Qué comparar', modo_companeros: 'Compañeros', modo_columnas: 'Por columnas', jugador_n: 'Jugador {n}', elige_companero: 'Elige un compañero', del_equipo: 'De su equipo', otros_equipos: 'De otros equipos', anadir_otro: 'Añadir otro', quitar_jugador: 'Quitar a {nombre}',
  que_partidos: 'Qué partidos de cada uno', mismas: 'Mismas jornadas', mismas_ayuda: 'Solo los partidos en los que jugaron todos.', todas: 'Todos sus partidos de la selección', todas_ayuda: 'Cada uno con los suyos: pueden ser rivales y minutos distintos.',
  faltan_dos: 'Elige al menos a dos', faltan_dos_texto: 'Verás sus datos con los mismos filtros, con los partidos y minutos de cada uno.', usados_uno: 'En {n} partido', usados_otros: 'En {n} partidos', usados_min: '{n} min que se pueden comparar', usados_min_no: 'Sin minutos que comparar', ver_su_temporada: 'Ver su temporada',
  sin_comunes: 'No coinciden en ningún partido', sin_comunes_texto: 'Con estos filtros no hay ninguna jornada en la que jugaran todos. Prueba con «Todos sus partidos de la selección».', fuera_uno: '{n} partido no entra', fuera_otros: '{n} partidos no entran',

  // Exportar
  exportar: 'Descargar temporada (CSV)', exportar_aviso: 'Lleva datos personales. El archivo se queda en este ordenador: tú decides con quién lo compartes.', exportar_archivo: 'temporada',

  // Unir fichas
  unir: 'Unir con otra ficha', unir_titulo: 'Unir otra ficha con la de {nombre}', unir_ayuda: 'Úsalo si la misma persona tiene dos fichas. Dos personas pueden llamarse igual: compruébalo con los partidos antes de unir.', unir_cual: 'La otra ficha', unir_elegir: 'Elige una ficha',
  unir_nadie: 'No hay ninguna otra ficha.', unir_se_queda: 'Se queda', unir_se_une: 'Se une a ella', unir_no_se_puede: 'Estas dos fichas no se pueden unir', unir_afecta: 'Pasa a la ficha que se queda', unir_nada: 'No tiene partidos ni jugadas.',
  unir_en_los_dos: 'Están los dos', unir_col_jugadas: 'Jugadas', unir_confirmo: 'Unir las dos fichas', unir_hecho: 'Fichas unidas',
  n_participations: 'Alineaciones', n_events: 'Jugadas', n_identity_links: 'Tramos de vídeo en los que se le sigue', n_clips: 'Clips', n_reports: 'Informes', n_objectives: 'Objetivos', n_coverage: 'Tramos revisados',
  uniones: 'Fichas unidas a esta', union_el: 'Unida el {fecha}', union_separar: 'Separar', union_separar_a: 'Separar la ficha de {nombre}', union_separada: 'Ficha separada',

  // Editar ficha
  ficha_futuro: 'El equipo, el dorsal, el puesto y la posición valen para los próximos partidos. Los anteriores conservan los de aquel día.',
}
