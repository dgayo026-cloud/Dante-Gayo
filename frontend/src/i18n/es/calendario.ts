/** Competiciones, calendario y vínculo con los partidos. */
export const calendario = {
  competiciones: 'Competiciones', competiciones_ayuda: 'Calendarios que has importado, con sus grupos, jornadas y clasificaciones',
  vacio_titulo: 'Todavía no hay ningún calendario', vacio_texto: 'Aquí solo aparece lo que importes de un archivo. La aplicación no busca en la web de la federación: puedes consultarla en tu navegador y traer el archivo.',
  solo_importado: 'Solo se ve lo que has importado de un archivo. No se busca en la web de la federación.', abrir_fcf: 'Abrir fcf.cat', elige_o_busca: 'Elige una competición arriba o busca un club o un equipo.',
  buscar_equipo: 'Buscar club o equipo', sin_equipos: 'Ningún equipo coincide', sin_equipos_texto: 'Prueba con otra parte del nombre o quita algún filtro. Si no está, importa el calendario de su grupo.',
  primeros_equipos: 'Los primeros {n} de {total}. Escribe algo más para acotar.', n_equipos_uno: '{n} equipo', n_equipos_otros: '{n} equipos', ya_no_esta: 'Ya no está',

  // Procedencia
  procedencia: 'Fuente: {fuente} · versión {version} · consultado el {fecha}', foto: 'Versión {version}, consultada el {fecha}', sin_version: 'sin indicar', ver_origen: 'Ver en la web de origen', se_abre_fuera: '(se abre en otra pestaña)',
  de_prueba: 'De prueba', de_prueba_ayuda: 'Datos inventados para probar la aplicación. No son de ninguna competición real.',

  // Encuentros
  jornada: 'Jornada', jornada_corta: 'J{n}', jornada_n: 'Jornada {n}', sin_jornada: 'Sin jornada', jornadas: 'Jornadas', jornada_anterior: 'Jornada anterior', jornada_siguiente: 'Jornada siguiente', grupo: 'Grupo',
  sin_fecha: 'Sin fecha', no_consta: 'No consta', nada: 'nada', antes_era: 'Antes, el {fecha}', ya_no_sale: 'Ya no sale en el último calendario importado', vinculado: 'Vinculado',
  oficial_scheduled: 'Programado', oficial_played: 'Jugado', oficial_postponed: 'Aplazado', oficial_canceled: 'Cancelado', oficial_suspended: 'Suspendido', oficial_unknown: 'Sin confirmar',
  n_encuentros_uno: '{n} encuentro', n_encuentros_otros: '{n} encuentros', n_grupos_uno: '{n} grupo', n_grupos_otros: '{n} grupos', abrir_partido: 'Abrir partido', anadir_video_a: 'Añadir vídeo a {que}', anadir_otro_a: 'Añadir otro vídeo a {que}',
  rama_mixt: 'Mixt', rama_femeni: 'Femení', disciplina_F11: 'Fútbol 11', disciplina_F7: 'Fútbol 7', disciplina_F5: 'Fútbol 5', disciplina_sala: 'Fútbol sala', disciplina_platja: 'Fútbol playa',
  tipo_competicion: 'Tipo de competición', tipo_league: 'Liga', tipo_cup: 'Copa', tipo_friendly: 'Amistoso',

  // Grupo
  grupo_sin_encuentros: 'Este grupo no trae encuentros', ver_grupo: 'Ver grupo', ver_grupo_origen: 'Ver el grupo en la web de origen', equipos_del_grupo_uno: '{n} equipo en el grupo', equipos_del_grupo_otros: '{n} equipos en el grupo',
  clasificacion: 'Clasificación', clasificacion_del: 'Clasificación del {fecha}, tal como venía en el archivo.', clasificacion_sin_fecha: 'Tal como venía en el archivo, sin fecha.', sin_clasificacion: 'El archivo importado no trae clasificación.',
  c_position: 'Pos.', c_team: 'Equipo', c_played: 'PJ', c_won: 'G', c_drawn: 'E', c_lost: 'P', c_goals_for: 'GF', c_goals_against: 'GC', c_points: 'Pts',
  c_played_largo: 'Partidos jugados', c_won_largo: 'Ganados', c_drawn_largo: 'Empatados', c_lost_largo: 'Perdidos', c_goals_for_largo: 'Goles a favor', c_goals_against_largo: 'Goles en contra', c_points_largo: 'Puntos',
  c_cuando: 'Fecha', c_encuentro: 'Encuentro', c_oficial: 'Estado oficial', c_video: 'Vídeo', c_cobertura: 'Revisado', c_fila: 'Fila', c_que_pasa: 'Qué pasa',

  // Vincular un equipo
  letra: 'Equipo {x}', es_tu: 'Vinculado con', vincular: 'Vincular a mi equipo', vincular_a: 'Vincular a mi equipo: {equipo}', quitar_vinculo_de: 'Quitar el vínculo de {equipo}', vincular_titulo: '¿Con qué equipo tuyo se corresponde?', vincular_boton: 'Vincular',
  vincular_ayuda: 'Elige tú: que el nombre se parezca no basta, porque un club puede tener varios equipos. Se puede deshacer.', equipo_nuevo: 'Crear un equipo nuevo', equipo_nuevo_ayuda: 'Con el nombre que tiene en el calendario',
  equipo_vinculado: '{equipo} ya tiene calendario', equipo_desvinculado: 'Vínculo quitado. El equipo y sus partidos siguen igual.', ver_calendario: 'Ver calendario',

  // Importar un calendario
  importar: 'Importar calendario', importar_ayuda: 'Un archivo CSV, JSON o ICS. Primero ves qué entraría; no se guarda nada hasta que lo confirmas.', elegir_archivo: 'Elegir archivo', probar_ejemplo: 'Probar con un calendario de ejemplo', plantilla: 'Si no hay archivo, rellena una tabla con las jornadas que vais a grabar y deja en blanco las demás.', plantilla_descargar: 'Descargar plantilla', ejemplo_columnas: 'Todas las columnas que se aceptan, con datos inventados:',
  ics_ayuda: 'Si la página de tu equipo en la web de la federación ofrece «Calendari (.ics)», descárgalo y elígelo aquí.', comprobar: 'Comprobar', comprobando: 'Comprobando el archivo',
  faltan_datos: 'Faltan datos', falta: 'Falta este dato', faltan_datos_ayuda: 'El archivo no los trae. Escríbelos y pulsa «Comprobar».', mas_datos: 'Añadir datos que el archivo no trae', mas_datos_ayuda: 'Es opcional. Lo que diga el archivo manda.',
  d_provider: 'Fuente', d_provider_ayuda: 'Elige la misma de siempre para actualizar su calendario.', fuente_nueva: 'Una fuente nueva', d_provider_name: 'Nombre de la fuente', d_provider_name_ayuda: 'De dónde has sacado el archivo',
  d_season: 'Temporada', d_season_ayuda: 'Por ejemplo, 2026/27', d_branch: 'Ramo', d_discipline: 'Disciplina', d_competition: 'Competición', d_competition_kind: 'Tipo de competición', d_category: 'Categoría', d_division: 'División', d_group: 'Grupo',
  d_version: 'Versión', d_version_ayuda: 'Para distinguirlo de los siguientes, por ejemplo la fecha', d_consulted_at: 'Consultado el', d_consulted_at_ayuda: 'El día en que descargaste el archivo', d_reference_url: 'Enlace al grupo', d_permission_note: 'Nota sobre el permiso de uso',
  fuente_conocida: 'Ya habías importado de esta fuente', fuente_primera: 'Primera vez que importas de esta fuente', vista_previa: 'Vista previa de los encuentros', primeras_filas: 'Se enseñan {n} de {total}, primero las que tienen algo que mirar.',
  st_nuevos_uno: '{n} nuevo', st_nuevos_otros: '{n} nuevos', st_cambian_uno: '{n} cambia', st_cambian_otros: '{n} cambian', st_iguales_uno: '{n} igual', st_iguales_otros: '{n} iguales', st_faltan_uno: '{n} ya no sale', st_faltan_otros: '{n} ya no salen', st_nada: 'Ningún encuentro',
  st_faltan_ayuda_uno: '{n} encuentro que tenías no viene en este archivo. No se borra: queda marcado.', st_faltan_ayuda_otros: '{n} encuentros que tenías no vienen en este archivo. No se borran: quedan marcados.',
  columnas_fuera: 'No se leen ni se guardan estas columnas, porque llevan datos de personas: {columnas}.', errores_uno: '{n} error.', errores_otros: '{n} errores.', errores_ayuda: 'Corrige el archivo, o importa solo las filas válidas.', avisos_uno: '{n} aviso', avisos_otros: '{n} avisos',
  fila_new: 'Nuevo', fila_updated: 'Cambia', fila_unchanged: 'Igual', fila_error: 'No vale', cambio: '{campo}: antes {antes}, ahora {ahora}',
  campo_date: 'fecha', campo_time: 'hora', campo_status: 'estado', campo_venue: 'sede', campo_matchday: 'jornada', campo_score: 'resultado', campo_url: 'enlace', campo_group: 'grupo', campo_home: 'local', campo_away: 'visitante', campo_missing: 'en el calendario',
  importar_n_uno: 'Importar {n} encuentro', importar_n_otros: 'Importar {n} encuentros', importar_validas_uno: 'Importar solo la fila válida', importar_validas_otros: 'Importar solo las {n} filas válidas', nada_que_importar: 'Nada que importar', ya_importado: 'Este archivo ya estaba importado: no cambia nada.',
  nada_guardado: 'No se ha guardado nada. Lo que ya tenías sigue igual.', importar_hecho: 'Calendario importado', filas_fuera_uno: '{n} fila con errores se ha quedado fuera.', filas_fuera_otros: '{n} filas con errores se han quedado fuera.',
  importar_siguiente: 'Ahora busca tu equipo en su grupo y vincúlalo: sus encuentros saldrán en su calendario.', ver_importado: 'Ver lo importado',

  // Fuentes
  fuentes: 'Fuentes importadas', sin_foto: 'Todavía no se ha importado nada de esta fuente', ultimo_intento: 'Último intento: {fecha}', sigue_lo_anterior: 'Sigue lo que había antes.', permiso: 'Permiso: {nota}',
  fuente_archivo: 'Para actualizarla, importa un archivo más nuevo de la misma fuente.', actualizar: 'Actualizar', fuente_actualizada: 'Calendario actualizado', quitar_fuente: 'Quitar {nombre}', quitar_fuente_titulo: '¿Quitar «{nombre}»?', quitar_fuente_boton: 'Quitar fuente', quitar_igualmente: 'Quitar igualmente',
  quitar_fuente_texto_uno: 'Se quita {n} encuentro del calendario. Tus partidos, vídeos y anotaciones no se borran.', quitar_fuente_texto_otros: 'Se quitan {n} encuentros del calendario. Tus partidos, vídeos y anotaciones no se borran.',

  // Elegir un encuentro
  elegir_partido: 'Elegir partido del calendario', elegir_partido_ayuda: 'O rellena los datos a mano, por ejemplo para un amistoso.', buscar_encuentro: 'Buscar equipo', de_quien: 'Qué encuentros se ven', de_mis_equipos: 'Mis equipos', de_todos: 'Todo el calendario',
  primeros: 'Los primeros {n} de {total}. Busca por equipo, jornada o fecha para acotar.', elegir: 'Elegir', elegir_este: 'Elegir {que}', es_este: 'Es este', sugerencias: 'Por el nombre del archivo, podría ser uno de estos:',
  ya_tiene_partido: 'Ya tiene partido: el vídeo se añadirá a ese.', sin_encuentros: 'Ningún encuentro coincide', sin_encuentros_texto: 'Quita algún filtro o prueba con otra fecha.', tuyos_sin_encuentros: 'Tus equipos no tienen encuentros en el calendario',
  tuyos_sin_encuentros_texto: 'Vincula tu equipo en Competiciones, o mira todo el calendario.', mirar_todos: 'Mirar todo el calendario', ir_a_competiciones: 'Ir a Competiciones', picker_vacio: 'Importa uno en Competiciones para elegir de ahí tus partidos.',
  cambiar: 'Cambiar', sin_calendario: 'Poner los datos a mano', se_anade: 'Este encuentro ya tiene partido: el vídeo se añade a ese, no se crea otro.',
  se_anade_a_uno: 'Este encuentro ya es el partido «{titulo}», con {n} vídeo. El nuevo se añade a ese partido.', se_anade_a_otros: 'Este encuentro ya es el partido «{titulo}», con {n} vídeos. El nuevo se añade a ese partido.',
  ninguno_tuyo: 'Ninguno de los dos está vinculado a un equipo tuyo.',

  // Origen de la grabación
  grabado_con: 'Grabado con', con_sin: 'Sin indicar', con_veo: 'Cámara Veo', con_fixed: 'Cámara fija', con_phone: 'Móvil', con_other: 'Otra', material: 'Qué contiene', material_sin: 'No lo sé', material_full: 'El partido entero', material_part: 'Un trozo del partido', material_speedrun: 'Speedrun', material_clips: 'Clips o resumen',
  veo_ayuda: 'En Veo, descarga «Full recording» › «Entire video». Ese archivo es solo vídeo: el marcador, la alineación y las estadísticas se ponen aquí.', veo_enlace: 'Enlace al partido en Veo (opcional)',
  recortado: 'Este vídeo tiene cortes: su tiempo no es el del partido. Sirve para ver jugadas, no para saber en qué minuto pasaron ni cuánto se ha jugado.',
  enlace: 'Enlace de referencia', enlace_ayuda: 'Solo se guarda y se abre en tu navegador. No se descarga nada.', enlace_cambia: 'El partido ya tiene un enlace: si escribes otro, lo sustituye.', enlace_mal: 'Pega una dirección que empiece por https://',
  inspeccion: 'Qué hay en el archivo', inspeccionando: 'Mirando el archivo', insp_duracion: 'Duración', insp_imagen: 'Imagen', insp_ritmo: 'Fotogramas por segundo', insp_fps: '{n}', insp_fps_variable: '{n} de media, variable', insp_codec: 'Códec', insp_giro: 'Giro', insp_sin_giro: 'Ninguno',
  insp_sonido: 'Sonido', insp_tamano: 'Tamaño', insp_copia: 'Copia de trabajo', insp_aprox: 'Unos {x}', insp_libre: 'Espacio libre', insp_no_cabe: 'La copia de trabajo no cabe en el espacio libre. Libera espacio antes de importar.',

  // Partido vinculado
  encuentro: 'Encuentro del calendario', vincular_partido: 'Vincular con el calendario', vincular_partido_ayuda: 'Para tener jornada, sede y resultado oficial.', partido_vinculado: 'Partido vinculado', partido_desvinculado: 'Vínculo quitado. El partido sigue igual.', desvincular: 'Desvincular', desvincular_ayuda: 'El partido, sus vídeos y sus anotaciones no cambian',
  marcador_official: 'Oficial', marcador_annotated: 'Anotado por ti', marcador_observed: 'Visto en el vídeo', no_coincide: 'Hay datos que no coinciden', no_coincide_corto: 'No coincide', diferencia: '{campo}: en el calendario, {calendario}; en el partido, {partido}', usar_calendario: 'Usar lo del calendario', traido: 'Datos del calendario puestos en el partido',

  // Calendario de un equipo
  vistas: 'Qué se ve del equipo', vista_calendario: 'Calendario', vista_plantilla: 'Plantilla', vista_temporada: 'Temporada', equipo_sin_vincular: 'Este equipo no tiene calendario vinculado: solo se ven los partidos que has creado. Búscalo en Competiciones y pulsa «Vincular a mi equipo».', buscar_en_competiciones: 'Buscar en Competiciones',
  estado_none: 'Sin grabación', estado_imported: 'Vídeo importado', estado_preparing: 'Preparando el vídeo', estado_analysing: 'En análisis', estado_to_review: 'Por revisar', estado_reviewed: 'Revisado', filtrar_estado: 'Filtrar por estado del vídeo', estado_todos: 'Todos los estados', estado_pendientes: 'Pendientes ({n})', estado_con: '{que} ({n})',
  nada_pendiente: 'No hay nada pendiente: lo jugado está revisado.', sin_encuentros_estado: 'Ninguno está en ese estado.', ver_todos: 'Ver todos', ganado: 'Ganado', empatado: 'Empatado', perdido: 'Perdido', sin_lado: 'Sin saber si local o visitante', fuera_calendario: 'Fuera del calendario',
  cobertura: '{n} de {total} min', abrir_analisis: 'Abrir análisis', abrir_analisis_de: 'Abrir el análisis de {que}',
}
