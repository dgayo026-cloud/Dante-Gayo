/** Asistente de importación, camisetas y alineación. */
export const preparar = {
  // ── Vídeo ──
  video_falta: 'Falta el vídeo', video_mal: 'No se puede ver', video_preparando: 'Preparándose', video_n_uno: '{n} vídeo', video_n_otros: '{n} vídeos', video_mirando: 'Mirando el archivo', video_fotograma: 'Un fotograma del vídeo',
  video_intro: 'Comprueba que es el archivo que querías y di qué contiene. Todo se puede cambiar después.', video_sin_ninguno: 'Todavía no hay vídeo. Puedes preparar lo demás y añadirlo cuando lo tengas.',
  video_vertical: 'El vídeo está en vertical. Se puede etiquetar igual, pero el campo se verá pequeño y será más difícil seguir a los jugadores.',
  enlace_abrir: 'Abrir el enlace del partido',
  otro_titulo: 'Más vídeo de este partido', otro_texto: 'La segunda parte en otro archivo, otra cámara o el partido entero, si este es solo un trozo. Se añade al lado: lo que ya hayas marcado no cambia.', otro_boton: 'Añadir otro vídeo', otro_completo: 'Adjuntar el partido completo',
  montaje_anclar: 'Solo habrá minuto de partido en los tramos en los que digas cuál es.',

  // ── Partes de un vídeo con cortes ──
  ancla_ir: 'Anclar tramos', ancla_titulo: 'Anclar un tramo', ancla_intro: 'Ve a donde empieza una jugada seguida, sin cortes, di de qué parte es y en qué minuto pasó, y marca hasta dónde llega. También con las teclas:',
  ancla_parte: 'Parte', ancla_minuto: 'Minuto en el que empieza', ancla_minuto_ayuda: 'Por ejemplo, 23 o 23:10. Si no lo sabes, déjalo vacío.', ancla_minuto_de: 'Minuto de partido del tramo que empieza en {t}', sin_minuto: 'sin minuto',
  ancla_desde: 'Empieza en {t}. Ve hasta el siguiente corte y pulsa «Termina aquí».', ancla_falta_inicio: 'Marca primero dónde empieza el tramo.', ancla_vacio: 'Ningún tramo anclado: las jugadas llevarán el tiempo del vídeo.', ancla_quitar: 'Quitar el tramo que empieza en {t}',
  inicio_propuesto: '«{parte}» puede empezar en {t}.', ver_momento: 'Ver ese momento', inicio_si: 'Sí, empieza ahí', inicio_no: 'No',

  // ── Equipos ──
  equipos_intro: 'Elige cada equipo de la lista o escribe uno nuevo.', equipo_es_el_otro: 'Es el otro equipo de este partido', ya_existen: 'Los que ya tienes', n_jugadores_uno: '{n} jugador', n_jugadores_otros: '{n} jugadores', n_partidos_uno: '{n} partido', n_partidos_otros: '{n} partidos', dorsal_n: 'dorsal {n}',
  mismo_equipo: '¿Es el mismo equipo?', mismo_equipo_texto: 'Ya tienes un equipo que se llama «{nombre}». Si es el mismo, elígelo y sus partidos irán juntos. Si no, se crea otro.', mismo_equipo_si: 'Es este', mismo_equipo_si_de: 'Es este: {detalle}', mismo_equipo_no: 'Es otro equipo',
  mismo_persona: '¿Es la misma persona?', mismo_persona_texto: 'Ya hay alguien que se llama «{nombre}». Si es la misma persona, elígela y sus partidos irán juntos. Si no, se crea otra ficha.', mismo_persona_si: 'Es esta', mismo_persona_si_de: 'Es esta: {detalle}', mismo_persona_no: 'Es otra persona',

  // ── Camisetas ──
  camisetas_titulo: 'Camisetas de este partido', camisetas_texto: 'El análisis las usa para saber quién es de cada equipo. Solo valen para este partido: la habitual de cada club está en su ficha.',
  camisetas_mirar: 'Mirar los colores', camisetas_mirar_texto: 'Se miran unos fotogramas y eliges cuál es cada equipo.', camisetas_otra_vez: 'Volver a mirar', camisetas_sin_video: 'Hace falta un vídeo que se pueda ver.',
  es_home: 'Es el local', es_away: 'Es el visitante', es_home_de: 'Es el local, la de color {color}', es_away_de: 'Es el visitante, la de color {color}', camiseta_color: 'Camiseta de color {color}', camiseta_muestras: 'Recortes del vídeo con la camiseta de color {color}', camiseta_que_es: 'Qué es la camiseta de color {color}',
  camiseta_gente_uno: 'se ve {n} a la vez', camiseta_gente_otros: 'se ven unos {n} a la vez', rol_none: 'Sin asignar', rol_home: 'Local', rol_away: 'Visitante', rol_home_keeper: 'Portero del local', rol_away_keeper: 'Portero del visitante', rol_other: 'Árbitro u otros',
  camisetas_reves: 'Están al revés', camisetas_giradas: 'Camisetas cambiadas de lado', camisetas_resto_uno: 'Árbitro, portero y otros: {n} grupo', camisetas_resto_otros: 'Árbitro, porteros y otros: {n} grupos', camisetas_resto_texto: 'Di cuál es cada portero si lo ves. Lo que dejes sin asignar no será de ningún equipo.',
  camisetas_confirmar: 'Confirmar camisetas', camisetas_confirmadas: 'Confirmadas', camisetas_guardadas: 'Camisetas guardadas', camisetas_falta: 'Di cuál es el local y cuál el visitante.', camisetas_falta_una: 'Falta uno de los dos equipos. Puedes confirmar así.',
  camisetas_siguen_igual: 'No se distinguen lo suficiente. Esos jugadores se quedarán sin equipo hasta que digas quién es cada uno.', camisetas_a_mano: 'Poner los colores a mano', camiseta_de: 'Camiseta, {equipo}', portero_de: 'Portero, {equipo}', camiseta_habitual: 'Es la habitual del club. Si ese día llevaron otra, elígela.', camiseta_ficha: 'Ver su ficha',
  parecidas_texto: 'Si se parecen, el color no basta. Señala en el vídeo a {n} jugadores o más de cada equipo, mejor en momentos distintos.', parecidas_otra_vez: 'Señalar jugadores otra vez', parecidas_van: '{equipo}: {n}', parecidas_senalar: 'Señalar jugadores', parecidas_quien: 'De qué equipo son', parecidas_toca: 'Toca en la imagen a jugadores de {equipo}. Mueve el vídeo para buscar más.', parecidas_quitar: 'Quitar el último', parecidas_fin: 'Dejar de señalar', parecidas_marca_home: 'L', parecidas_marca_away: 'V',

  // ── Jugadores ──
  jugadores_intro: 'A quién seguir en el editor, los datos y los informes. Se puede cambiar cuando quieras.', alineacion_titulo: 'Alineación', alineacion_texto: 'Pon a quien sepas y sigue otro día. Cada cambio se guarda solo.', alineacion_de: 'Alineación de', alineacion_sin_equipos: 'Pon antes los equipos para separar a los jugadores. También puedes añadirlos sin equipo.',
  cuenta_uno: '{n} jugador', cuenta_otros: '{n} jugadores', cuenta_starter: 'titulares {n}', cuenta_bench: 'suplentes {n}', cuenta_unused: 'no jugaron {n}', cuenta_sin: 'sin indicar {n}', sin_equipo_uno: 'Sin equipo: {n} jugador', sin_equipo_otros: 'Sin equipo: {n} jugadores',
  sugerencia_ultima: 'Usar la última alineación', sugerencia_plantilla: 'Usar la plantilla', sugerencia_completar: 'Añadir a los que faltan', sugerencia_puesta: 'Hecho. Revisa los dorsales y quién salió de inicio.',
  sugerencia_de_partido_uno: '{n} jugador, de «{titulo}»', sugerencia_de_partido_otros: '{n} jugadores, de «{titulo}»', sugerencia_de_plantilla_uno: '{n} jugador en la plantilla', sugerencia_de_plantilla_otros: '{n} jugadores en la plantilla',
  anadir_jugador: 'Añadir jugador', dorsal: 'Dorsal', dorsal_de: 'Dorsal de {nombre}', nombre_jugador: 'Nombre del jugador', dorsal_cogido: 'El {n} ya lo lleva {nombre}.', ya_en_el_partido: 'Ya está en este partido',
  presencia_sin: 'Sin indicar', presencia_starter: 'Titular', presencia_bench: 'Suplente', presencia_unused: 'No jugó', presencia_de: 'Cómo participó {nombre}', presencia_nueva: 'Cómo participó', no_jugo_con_ratos: '{nombre} tiene ratos en el campo. Quítalos antes de decir que no jugó.',
  mas_de: 'Más de {nombre}', yo: 'Yo', seguido: 'Seguido', analizar_mi_tramo: 'Analizar mi tramo', analizar_su_tramo: 'Analizar su tramo', quitar: 'Quitar del partido', quitar_con_jugadas_uno: '{nombre} tiene {n} jugada en este partido. Bórrala o pásala a otro jugador antes de quitarlo.', quitar_con_jugadas_otros: '{nombre} tiene {n} jugadas en este partido. Bórralas o pásalas a otro jugador antes de quitarlo.',
  ratos_ayuda: 'Cuándo entró y cuándo salió, en minutos de partido. El dorsal, solo si en ese rato llevó otro.', rato_entra: 'entra {t}', rato_sale: 'sale {t}', rato_dorsal: 'lleva el {n}', rato_otro_dorsal: 'Dorsal en ese rato, si cambió',
  cambio_titulo: 'Hacer un cambio', cambio_sale: 'Sale', cambio_entra: 'Entra', cambio_nadie_sale: 'Nadie', cambio_nadie_entra: 'Nadie', cambio_parte: 'Parte', cambio_minuto: 'Minuto de partido', cambio_guardar: 'Guardar cambio', cambio_hecho: 'Cambio guardado', cambio_del_video: 'Usar el minuto del vídeo', cambio_quien: 'Di quién sale o quién entra.', cambio_cuando: 'Di en qué minuto fue.', cambio_sin_reloj: 'En este momento del vídeo no hay minuto de partido.',

  // ── Resumen y análisis ──
  hoja_titulo: 'Lo que has preparado', hoja_encuentro: 'Encuentro', hoja_archivos: 'Vídeo', hoja_partes: 'Partes', hoja_camisetas: 'Camisetas', hoja_jugadores: 'Jugadores', cambiar: 'Cambiar', completar: 'Completar', jornada: 'Jornada {n}', con_cortes: 'con cortes', sin_preparar: 'todavía no se puede ver', sin_marcar: 'sin marcar', desde_el: 'desde el {t}', sin_decir: 'sin decir', la_habitual: 'la habitual', sin_poner: 'sin alineación',
  hoja_sigues: 'Sigues a {nombre}',
  no_saldra: 'Con lo que hay, no saldrá', falta_minuto: 'Falta el minuto', falta_ancla: 'Este vídeo tiene cortes. Falta decir en qué minuto empieza algún tramo.', analizar_titulo: 'Analizar el vídeo', analizar_texto: 'Es opcional y se puede empezar aunque falten cosas. Para probar, empieza por diez minutos.',
  espacio: 'La copia para ver el vídeo ocupará unos {copia}. Quedan {libre} libres.', espacio_libre: 'No se sabe cuánto ocupará la copia. Quedan {libre} libres.', espacio_no_se_sabe: 'No se sabe cuánto ocupará la copia para ver el vídeo.',
  analisis_parte: 'Solo {nombre}', analisis_rato: 'El rato que jugó {nombre}', analisis_marcas: 'Entre dos momentos', marca_desde: 'Desde aquí', marca_hasta: 'Hasta aquí', marca_desde_t: 'Desde {t}', marca_hasta_t: 'Hasta {t}', rato_no_consta: 'No consta cuándo jugó {nombre}, o no está en este vídeo. Márcalo tú.',
}
