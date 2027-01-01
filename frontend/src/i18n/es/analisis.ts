export const analisis = {
  // Lo que cuesta cada trabajo
  falta_segun: '{x}, según trabajos parecidos en este ordenador', falta_nada: 'Falta menos de un minuto', falta_min_uno: 'Falta alrededor de {n} min', falta_min_otros: 'Faltan unos {n} min', falta_h: 'Faltan unas {n} h',
  tardo: 'Tardó {x}.', dura_s: '{n} s', dura_min: '{n} min', dura_h: '{n} h', ritmo: 'Son {n} min de cálculo por minuto de vídeo.', aprovecho: 'Aprovechó algo ya calculado, así que no dice lo que cuesta desde cero.',
  // Filtros
  filtros: 'Qué datos se ven', f_quien: 'Jugador o equipo', f_parte: 'Parte', f_zona: 'Zona', f_presion: 'Presión', f_fase: 'Fase', f_marcador: 'Marcador',
  f_todo: 'Todo el partido', f_zona_todas: 'Todo el campo', f_presion_toda: 'Con y sin presión', f_fase_todas: 'Todas las fases', f_marcador_todo: 'Con cualquier marcador',
  quitar_filtros: 'Quitar filtros', todo_el_partido: 'Los dos equipos', quien_desconocido: 'Ya no está en el partido',
  presion_any: 'Con presión', presion_none: 'Sin presión', presion_near: 'Rival cerca', presion_tight: 'Rival encima',
  fase_build_up: 'Salida de balón', fase_attack: 'Ataque', fase_defence: 'Defensa', fase_transition_off: 'Contraataque', fase_transition_def: 'Repliegue tras perderla', fase_set_piece: 'Balón parado', fase_other: 'Otra fase',
  marcador_winning: 'Ganando', marcador_drawing: 'Empatando', marcador_losing: 'Perdiendo',

  // Minutos
  exposicion: 'Minutos que hay detrás', exp_por_partes: 'Ver por partes',
  exp_played: 'Jugados', exp_recorded: 'Grabados', exp_visible: 'En imagen', exp_reliable: 'Bien identificado', exp_calibrated: 'Con el campo medido', exp_reviewed: 'Revisados',
  exp_falta_en: 'Falta en {n} de {m} partidos. En el resto suma {x}',
  exp_played_declared: 'Los que has indicado', exp_played_stints: 'Según los tramos en el campo que has marcado', exp_played_none: 'No consta cuánto jugó. Indícalo en Configurar',
  exp_recorded_es: 'Juego que sale en el vídeo', exp_recorded_falta: 'Sin vídeo',
  exp_visible_es: 'Se le ve en la imagen', exp_visible_falta: 'Nadie le ha seguido en el vídeo. Márcale en el editor',
  exp_reliable_es: 'Se le ve y está claro que es él', exp_reliable_falta: 'Falta confirmar en el editor quién es',
  exp_calibrated_es: 'Se puede saber en qué metro está', exp_calibrated_falta: 'Falta medir el campo sobre el vídeo',
  exp_reviewed_es: 'Etiquetados y dados por revisados', exp_reviewed_falta: 'Nada marcado como revisado',

  // Datos
  principales: 'Lo principal', por_areas: 'Datos por apartados', csv: 'Descargar datos (CSV)',
  sin_eventos: 'Todavía no hay jugadas etiquetadas', sin_eventos_texto: 'Los datos salen de las jugadas que etiquetas en el editor. Cuando haya alguna, aparecerán aquí.', ir_al_editor: 'Etiquetar en el editor',
  col_metrica: 'Dato', col_valor: 'Valor', col_de: 'De cuántas', col_tasa: 'Por minutos', col_muestra: 'Jugadas', col_cobertura: 'Minutos revisados', col_estado: 'Estado',
  n_de_m: '{n} de {m}', min_de_min: '{n} de {m} min', tasa: '{v} por {n} min', sin_resultado: '{n} sin resultado', propuestas_uno: '{n} propuesta sin confirmar', propuestas_otros: '{n} propuestas sin confirmar',
  ver_jugadas_de: '{nombre}: {valor}. Ver las jugadas ({n})', sin_dato_uno: '{n} dato que no se puede dar todavía', sin_dato_otros: '{n} datos que no se pueden dar todavía', sin_motivo: 'Falta información para calcularlo.',
  fuentes: 'Etiquetadas a mano: {manual} · propuestas confirmadas: {auto} · importadas: {importado}',
  ver_ficha: 'Ver cómo se calcula', ficha_numerador: 'Cuenta', ficha_denominador: 'Sobre', ficha_necesita: 'Necesita', ficha_fuente: 'De dónde sale', ficha_criterios: 'Criterios', ficha_cambiar: 'Cambiar los criterios', ficha_version: 'Versión', ficha_version_criterios: 'criterios {v}',

  // Vídeo de una cifra
  ev_n_uno: '{n} jugada', ev_n_otros: '{n} jugadas', ev_vacio: 'Sin jugadas que enseñar', ev_vacio_texto: 'Esta cifra no sale de jugadas concretas, o se han borrado después.',
  ev_bucle: 'Repetir esta jugada', ev_anterior: 'Jugada anterior', ev_siguiente: 'Jugada siguiente', ev_sin_video: 'Esta jugada está apuntada, pero no hay vídeo de ese momento.', ev_sin_video_corto: 'Sin vídeo', ev_video_borrado: 'El vídeo de esta jugada ya no está en el partido.',
  ev_abrir_editor: 'Abrir en el editor', ev_guardar_clips: 'Guardar como clips', ev_guardar_coleccion: 'Guardar como colección', ev_en_coleccion: 'Reunirlos en una colección', ev_coleccion_nombre: 'Nombre de la colección', ev_unir: 'Unir en un solo clip las jugadas que se pisan',
  ev_guardados_uno: '{n} clip guardado', ev_guardados_otros: '{n} clips guardados', ev_ver_coleccion: 'Ver la colección', ev_perdidos_uno: 'Una de las jugadas ya no existe.', ev_perdidos_otros: '{n} de las jugadas ya no existen.',

  // Campo
  capas: 'Qué se dibuja', capa_toques: 'Toques', capa_calor: 'Mapa de calor', capa_pases: 'Pases', capa_conexiones: 'Quién pasa a quién', capa_tiros: 'Tiros', capa_recuperaciones: 'Recuperaciones', capa_perdidas: 'Pérdidas', capa_secuencias: 'Secuencias',
  vista: 'Cómo se ve el campo', vista_ataque: 'Atacando a la derecha', vista_camara: 'Como en el vídeo', ataca_derecha: 'Sentido del ataque', ataca_izquierda: 'Sentido del ataque', ataca_sin_saber: 'Sin un sentido de ataque único',
  mapa_de: 'Mapa de', mapa_posiciones: 'Dónde estuvo', mapa_acciones: 'Dónde tocó el balón', ver_propuestas: 'Incluir las propuestas sin confirmar',
  unidad: 'Unidad', unidad_minutos: 'minutos en cada zona', unidad_acciones: 'acciones en cada zona', minutos_calibrados: 'minutos con posición medida', minutos_revisados: 'minutos revisados', escala_min: '{n} s por cuadro', escala_acciones: '{n} por cuadro',
  sin_puntos: 'Ninguna jugada confirmada así', sin_puntos_texto: 'Con estos filtros no hay nada que dibujar. Si no has revisado todo el tramo, puede que haya alguna sin etiquetar.',
  dibujadas: 'dibujadas', de_total: 'de {n}', pases_con_receptor: 'pases completados con receptor conocido,', sin_ubicacion_uno: '{n} sin marcar dónde fue', sin_ubicacion_otros: '{n} sin marcar dónde fueron', sin_direccion_uno: '{n} sin sentido de ataque', sin_direccion_otros: '{n} sin sentido de ataque',
  calor_camara_mezcla: 'Tu equipo cambia de campo en el descanso. Elige una sola parte para ver el mapa como en el vídeo.', sin_sentido: 'No se sabe hacia dónde ataca cada equipo, así que el campo se ve tal como sale en el vídeo.', marcar_sentido: 'Indicar el sentido', campo_vacio: 'Etiqueta jugadas y marca en qué sitio del campo ocurren. Aquí verás dónde tocas, a dónde pasas y dónde pierdes el balón.',
  ley_accion: 'Acción con balón', ley_pase_ok: 'Pase completado', ley_pase_ko: 'Pase fallado', ley_pase_sin: 'Resultado sin apuntar', ley_tiro_gol: 'Gol', ley_tiro_puerta: 'A puerta', ley_tiro_fuera: 'Fuera o al palo', ley_tiro_bloqueado: 'Bloqueado', ley_sin_resultado: 'Resultado sin apuntar', ley_perdida: 'Pérdida', ley_recuperacion: 'Recuperación', ley_propuesta: 'Propuesta sin confirmar',
  secuencia: 'Secuencia', sin_secuencias: 'No hay secuencias con estos filtros', sin_secuencias_texto: 'Une varias jugadas seguidas en el editor para verlas aquí como un recorrido.',
  sin_conexiones: 'No hay pases con receptor', sin_conexiones_texto: 'Apunta quién recibe cada pase para ver quién se la da a quién.', conexion: 'De {a} a {b}',
  punto_anterior: 'Acción anterior', punto_siguiente: 'Acción siguiente', lista_puntos: 'Acciones dibujadas', posicion_ahora: 'Dónde está en este momento', sin_posiciones: 'No se dibuja dónde está en cada momento: hace falta medir el campo sobre el vídeo y seguirle.', sin_video: 'Este partido no tiene vídeo',

  // Ficha de jugador
  dorsal: 'Dorsal {n}', pie_right: 'Diestro', pie_left: 'Zurdo', pie_both: 'Ambidiestro', editar_datos: 'Editar datos', en_partidos_uno: 'En {n} partido', en_partidos_otros: 'En {n} partidos',
  jugador_sin_partidos: 'Todavía no sale en ningún partido', jugador_sin_partidos_texto: 'Añádelo a los participantes de un partido o etiqueta una jugada suya.', ir_a_partidos: 'Ir a tus partidos',
  evolucion: 'Partido a partido', evolucion_un_partido: 'Con un solo partido no hay evolución: esto es el punto de partida.', evolucion_vacia: 'No hay datos que comparar entre partidos', evo_por_min: 'por {n} min revisados', evo_total: 'total del partido', evo_base: '{n} en {min} min', evo_punto: '{partido}: {valor} {unidad}, {base}. Ver las jugadas', evo_sin_unir: 'Son totales de partidos con distintos minutos revisados. No se unen porque no se pueden comparar.', sin_dato_corto: 'sin dato', sin_fecha: 'Sin fecha',
  ficha_sin_coincidir: 'Ningún partido con esos filtros', ficha_sin_coincidir_texto: 'Quita alguno para volver a ver sus datos.', ficha_parte: '{n} de {m} partidos. Los minutos y los datos de abajo son solo de esos.',
  mejores: 'Mejores ejemplos', mejores_vacio: 'Aún no hay clips favoritos', mejores_vacio_texto: 'Marca un clip suyo como favorito y se guardará aquí.', historial: 'Partidos y posición', partido: 'Partido', fecha: 'Fecha', rol: 'Rol', posicion: 'Posición', rol_en: 'Rol en {x}', posicion_en: 'Posición en {x}', sin_rol: 'Sin indicar', informes_del_partido: 'Crea uno desde la pestaña Informes de un partido.',

  // Equipo
  rival: 'Rival', partidos: 'Partidos', plantilla: 'Plantilla', anadir_jugador: 'Añadir jugador', plantilla_vacia: 'Sin jugadores', plantilla_vacia_texto: 'Añade a quien quieras seguir. De un rival basta con los que te interesen.',
  equipo_no_existe: 'Ese equipo ya no existe', ver_equipos: 'Ver los equipos', equipo_sin_partidos: 'Sin partidos de este equipo', equipo_sin_partidos_texto: 'Elígelo como local o visitante al crear un partido.', sin_marcador: 'Sin marcador', local: 'Local', visitante: 'Visitante', n_jugadas_uno: '{n} jugada', n_jugadas_otros: '{n} jugadas',

  // Comparar
  comparar_propuesta: 'Para empezar, lo último que jugaste. Cambia arriba lo que quieras comparar.', comparar_mas: 'Más filtros', comparar_mas_n: 'Más filtros ({n})', partidos_elegidos_uno: '{n} partido', partidos_elegidos_otros: '{n} partidos',
  f_sede: 'Casa o fuera', f_sede_todas: 'En casa y fuera', en_casa: 'En casa', fuera_de_casa: 'Fuera de casa', f_rival_todos: 'Cualquier rival', f_rol_todos: 'Cualquier rol',
  comparar_nota_n: 'Nota {n}', comparar_iguales_uno: 'Ver {n} dato más, a cero o sin dato en todas las columnas', comparar_iguales_otros: 'Ver {n} datos más, a cero o sin dato en todas las columnas', comparar_iguales_ocultar: 'Ocultar los que están a cero en todas las columnas', comparar_tasas: 'Tasas {texto}', comparar_todo_cero: 'Todo está a cero o sin dato', comparar_todo_cero_texto: 'Con estas columnas no hay ninguna diferencia que mirar. Prueba con otro partido o quita algún filtro.',
  columna: 'Columna {n}', duplicar: 'Duplicar', todos_los_partidos: 'Todos sus partidos', comparar_anadir: 'Añadir columna', comparar_elige: 'Elige al menos dos columnas', comparar_elige_texto: 'Puedes comparar dos partidos tuyos, la primera y la segunda parte, o dos jugadores.',
  comparar_nadie: 'No hay a quién comparar', comparar_nadie_texto: 'Crea primero un jugador o un equipo.', comparar_sin_partidos: 'Sin partidos: {quien}. Elige otra persona u otro equipo.', comparar_nota: 'Los datos van siempre en el mismo orden. No se marca quién es mejor: mira los minutos y la muestra de cada columna.',
  comparar_se_puede: '¿Se pueden comparar?', comparar_no: 'No comparable', comparar_muestra: 'Muestra pequeña', comparar_minutos: '{jugados} jugados · {revisados} revisados', comparar_minutos_sin: 'No constan los minutos jugados · {revisados} revisados', comparar_vacio: 'No hay datos en ninguna columna',
}
