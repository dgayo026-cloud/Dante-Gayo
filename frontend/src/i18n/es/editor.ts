export const editor = {
  titulo: 'editor',

  // Pantalla
  sin_video: 'Este partido todavía no tiene vídeo', sin_video_ayuda: 'Añade el archivo que grabaste y vuelve aquí para etiquetar.', sin_video_accion: 'Añadir vídeo', sin_video_ver: 'Ver cómo va',
  video_preparando: 'El vídeo se está preparando', video_preparando_ayuda: 'En cuanto esté lista la copia para el navegador podrás empezar. No hace falta esperar al análisis.',
  video_no_carga: 'El navegador no puede abrir este vídeo.', video_sin_copia: 'Este vídeo aún no tiene una copia que se pueda ver aquí.',
  video_rehacer: 'Volver a preparar el vídeo', video_rehaciendo: 'Preparando el vídeo otra vez. Tus etiquetas no se tocan.', video_original_ayuda: 'También pasa al recuperar una copia de seguridad sin vídeos. Trae el mismo archivo: se reconoce y vuelve con sus etiquetas.', video_traer: 'Traer el vídeo',
  panel: 'Panel del editor', pestana_eventos: 'Eventos', pestana_pistas: 'Seguimiento', pestana_notas: 'Notas', pestana_clips: 'Clips', mostrar_panel: 'Mostrar el panel', ocultar_panel: 'Ocultar el panel',
  que_video: 'Vídeo que se ve', video_n: 'Vídeo {n}', misma_jugada: 'mismo instante',

  // Mandos
  mandos: 'Mandos del vídeo', reproducir: 'Reproducir', pausar: 'Parar', velocidad: 'Velocidad', activar_sonido: 'Activar el sonido', quitar_sonido: 'Quitar el sonido', salir_pantalla: 'Salir de pantalla completa',
  reloj_partido: 'Reloj de partido', reloj_video: 'vídeo {t}', fuera_de_partes: 'Fuera de las partes', posicion_video: 'Posición en el vídeo', repetir: 'Repetir',
  bucle_evento: 'Repetir el evento', bucle_rango: 'Repetir el rango', bucle_sin_rango: 'Elige un evento o marca entrada y salida para repetirlo.',

  // Atajos
  at_reproducir: 'Reproducir o parar', at_fotograma_menos: 'Fotograma anterior', at_fotograma_mas: 'Fotograma siguiente', at_menos_1: 'Un segundo atrás', at_mas_1: 'Un segundo adelante', at_menos_5: 'Cinco segundos atrás', at_mas_5: 'Cinco segundos adelante',
  at_mas_lento: 'Más lento', at_mas_rapido: 'Más rápido', at_bucle: 'Repetir en bucle', at_silencio: 'Quitar o poner el sonido', at_pantalla: 'Pantalla completa',
  at_evento_anterior: 'Evento anterior', at_evento_siguiente: 'Evento siguiente', at_buscar_tipo: 'Buscar tipo de evento', at_ficha: 'Abrir la ficha del evento', at_borrar: 'Borrar el evento',
  at_matiz: 'Opción {n} de la pregunta', at_matiz_saltar: 'Saltar la pregunta',
  at_rango_inicio: 'Marcar entrada', at_rango_fin: 'Marcar salida', at_rango_quitar: 'Quitar el rango', at_rango_clip: 'Crear clip con el rango', at_rango_revisado: 'Marcar tramo revisado',
  at_zoom_mas: 'Acercar la cronología', at_zoom_menos: 'Alejar la cronología', at_zoom_todo: 'Ver el vídeo entero',
  at_jugador_elegir: 'Elegir jugador', at_jugador_anterior: 'Volver al jugador anterior', at_jugador_senalar: 'Señalar jugador en el vídeo',
  at_deshacer: 'Deshacer', at_rehacer: 'Rehacer', at_ordenes: 'Buscar una orden', at_guia: 'Ver los atajos',
  at_aceptar: 'Aceptar', at_corregir: 'Corregir', at_fusionar: 'Fusionar', at_rechazar: 'Rechazar', at_aplazar: 'Dejar para luego', at_elemento_anterior: 'Pendiente anterior', at_elemento_siguiente: 'Pendiente siguiente', at_candidato: 'Aceptar el candidato {n}',
  at_recepcion_siguiente: 'Recepción siguiente', at_recepcion_anterior: 'Recepción anterior', at_instante: 'Ir al instante de recibir', at_marcar_seleccion: 'Añadir o quitar de la selección', at_pregunta_siguiente: 'Pregunta siguiente', at_pregunta_anterior: 'Pregunta anterior', at_respuesta: 'Respuesta {n}',
  tecla_espacio: 'Espacio', tecla_intro: 'Intro', tecla_supr: 'Supr', tecla_escape: 'Esc', tecla_tab: 'Tab',
  guia_titulo: 'Atajos de teclado', guia_ayuda: 'Pulsa una tecla de la lista para cambiarla. La tecla de borrar (Supr o ⌫) la deja sin atajo y Esc cancela. Los cambios valen para todo el proyecto.',
  guia_cambiar_tecla: 'Cambiar la tecla de «{x}», ahora {tecla}', guia_sin_tecla: 'sin tecla', guia_sin_tecla_lista: 'Sin tecla: {n}. Se usan desde el buscador', guia_pulsa: 'Pulsa la tecla…', guia_serie: 'Responder con la opción 1 a 9', guia_restaurar: 'Volver a las teclas de origen',
  guia_conflicto: 'La tecla {tecla} está repetida: funciona «{gana}» y se queda sin ella {pierde}.',
  grupo_video: 'Vídeo', grupo_etiquetar: 'Etiquetar', grupo_matizar: 'Completar lo último', grupo_rangos: 'Entrada y salida', grupo_cronologia: 'Cronología', grupo_jugador: 'Jugador', grupo_general: 'General', grupo_revision: 'Revisión', grupo_recibir: 'Antes de recibir',

  // Etiquetado rápido
  elige_a_quien: 'Elige a quién sigues', elige_a_quien_ayuda: 'Las jugadas sin jugador ni equipo no cuentan en los datos', etiquetar: 'Etiquetar en este instante', jugador_activo_ayuda: 'Los eventos que etiquetes serán de este jugador', otros_tipos: 'Buscar tipo', mostrar_tipos: 'Mostrar los tipos', ocultar_tipos: 'Ocultar los tipos', preajuste: 'Preajuste',
  refinar_vacio_tactil: 'Toca una acción cuando ocurra; el vídeo no se para. Aquí saldrán las preguntas para completarla.',
  refinar_vacio: 'Pulsa la tecla de una acción cuando ocurra; el vídeo no se para. Aquí saldrán las preguntas para completarla. Todos los atajos:',
  episodio_abierto: 'En marcha. Para cerrarlo, otra vez', saltar: 'Saltar', cambiar_respuesta: 'Cambiar esta respuesta', sin_mas_preguntas: 'Guardado. No hay más preguntas.',
  borrado: 'Borrado: {x}', deshecho: 'Deshecho: {que}', rehecho: 'Rehecho: {que}', nada_que_deshacer: 'No hay nada que deshacer', nada_que_rehacer: 'No hay nada que rehacer', deshacer_tarde: 'No se ha deshecho nada: este partido ha cambiado mientras tanto.', deshacer_ahora: 'Lo último ahora es «{que}».', deshacer_eso: 'Deshacer eso',
  rehacer_tarde: 'No se ha rehecho nada: este partido ha cambiado mientras tanto.', rehacer_ahora: 'Lo que se puede rehacer ahora es «{que}».', rehacer_eso: 'Rehacer eso',
  paleta_escribe: 'Escribe para buscar', paleta_nada: 'Nada coincide con lo que has escrito.',
  medidor_ayuda: 'Tiempo etiquetando en este navegador, sin contar pausas de más de un minuto. Sirve para saber cuánto cuesta el trabajo a mano.', medidor_tiempo: 'Trabajo {t}', medidor_ritmo: '{n} por minuto', medidor_pronto: 'Midiendo el ritmo…', medidor_reiniciar: 'Poner el medidor a cero',

  // Rangos y cobertura
  marca_un_rango: 'Marca antes la entrada y la salida.', rango_marcado: 'Rango marcado: {a} – {b}', crear_clip: 'Crear clip', marcar_revisado: 'Marcar revisado', excluir_rango: 'Excluir', excluir_ayuda: 'No contar este rango en los datos ni en el análisis', rango_excluido: 'Rango excluido: no contará en los datos',
  cobertura_titulo: 'Marcar tramo revisado', cobertura_explicacion: 'Dices que has visto este tramo entero y has etiquetado todo lo que había. Así, si no hay ninguna recuperación, la aplicación podrá decir «cero» en vez de «no se sabe».',
  cobertura_que_tramo: 'Qué has revisado', cobertura_a_quien: 'De quién', cobertura_a_quien_ayuda: 'Si solo seguiste a un jugador, los datos del resto seguirán como no revisados.', cobertura_que_acciones: 'Qué acciones has buscado',
  todas_las_acciones: 'Todas las acciones', todo_el_partido: 'Todos los jugadores', todo_el_video: 'Todo el vídeo', cobertura_guardar: 'Marcar como revisado', cobertura_guardada: 'Tramo marcado como revisado', cobertura_ya: 'Ya revisado', cobertura_quitar: 'Quitar esta marca de revisado',

  // Cronología
  cronologia: 'Cronología', cronologia_ayuda: 'Arrastra para moverte, rueda para acercar, Mayús + arrastrar para marcar un rango',
  cronologia_ayuda_dedo: 'Para marcar un rango, pasa el dedo por los minutos de arriba.', cronologia_ayuda_borde: 'Arrastra un borde del rango, en los minutos, para ajustarlo.',
  fila_partes: 'Partes', fila_revisado: 'Revisado', fila_balon: 'Balón', fila_seguimiento: 'Jugador', fila_eventos: 'Eventos',
  balon_propio: 'tu equipo', balon_rival: 'rival', control_own: 'Balón de tu equipo', control_rival: 'Balón del rival', control_contested: 'Balón dividido', control_out: 'Balón fuera', control_unknown: 'No se sabe quién tiene el balón',
  jugador_visible: 'Se le ve', sin_seguimiento: 'Sin seguimiento', sin_revisar: 'Sin revisar',
  tramo_break: 'Descanso', tramo_stoppage: 'Juego parado', tramo_replay: 'Repetición', tramo_closeup: 'Primer plano', tramo_no_field: 'No se ve el campo', tramo_excluded: 'Excluido',

  // Balón y secuencias
  fila_secuencias: 'Secuencias',
  balon_marcar: 'Quién tiene el balón', balon_titulo: 'Quién tiene el balón', balon_quien: 'En este tramo lo tiene', quien_contested: 'Nadie: balón dividido', quien_out: 'Nadie: balón fuera o juego parado', quien_unknown: 'No se sabe', balon_sin_equipos: 'Para elegir un equipo, di antes quién juega en Configurar.', balon_pisa: 'Lo que guardes sustituye a lo que ya había marcado en este tramo.', balon_otra_camara: 'Parte de este tramo ya está marcado en otra cámara y ahí no se cambia. Para cambiarlo, tócalo en la cronología.',
  balon_guardado: 'Balón: {x}', balon_borrado: 'Tramo de balón borrado', balon_propuestos_uno: 'El análisis propone {n} tramo aquí dentro.', balon_propuestos_otros: 'El análisis propone {n} tramos aquí dentro.', balon_aceptar_uno: 'Confirmarlo', balon_aceptar_otros: 'Confirmar los {n}', balon_confirmados_uno: '{n} tramo de balón confirmado', balon_confirmados_otros: '{n} tramos de balón confirmados',
  sec_unir: 'Unir como secuencia', sec_crear: 'Crear secuencia', sec_nueva: 'Nueva secuencia', sec_editar: 'Secuencia', sec_fase: 'Qué es', sec_elige_fase: 'Elige una', sec_final: 'Cómo acaba', sec_nombre: 'Nombre', sec_usar_rango: 'Usar el rango marcado', sec_jugadas_uno: '{n} jugada dentro', sec_jugadas_otros: '{n} jugadas dentro',
  sec_creada: 'Secuencia creada', sec_guardada: 'Secuencia guardada', sec_borrada: 'Secuencia borrada', sec_pertenece: 'Secuencia', sec_ninguna: 'No es de ninguna secuencia',

  // Lista de eventos
  eventos: 'Eventos', n_eventos_uno: '{n} evento', n_eventos_otros: '{n} eventos', buscar_eventos: 'Buscar en notas, etiquetas y nombres', todos_los_tipos: 'Todos los tipos', toda_familia: '{x}: todo', solo_jugador: 'Solo del jugador activo',
  ver_vigentes: 'Vigentes', ver_propuestos: 'Por revisar', ver_rechazados: 'Rechazados', ver_todos: 'Todos los estados', filtro_vacio: 'Ningún evento cumple estos filtros', quitar_filtros: 'Quitar filtros',
  mas_acciones: 'Traer o llevar eventos', exportar_csv: 'Descargar eventos (CSV)', exportar_json: 'Descargar eventos (JSON)', importar_eventos: 'Importar eventos…',
  importar_titulo: 'Importar eventos', importar_ayuda: 'Un archivo CSV o JSON, como el que descargas de aquí. Primero lo compruebo; no se guarda nada hasta que lo confirmes.', importar_elegir: 'Elegir archivo', importar_boton: 'Importar', importar_n_uno: 'Importar {n} evento', importar_n_otros: 'Importar {n} eventos', importar_crear_jugadores: 'Crear los jugadores que falten',
  importar_nuevas_uno: '{n} evento nuevo', importar_nuevas_otros: '{n} eventos nuevos', importar_cambian_uno: '{n} cambia', importar_cambian_otros: '{n} cambian', importar_iguales_uno: '{n} ya está y no cambia', importar_iguales_otros: '{n} ya están y no cambian', importar_nada: 'No hay nada que importar en este archivo.',
  importar_errores_uno: '{n} fila no se puede importar', importar_errores_otros: '{n} filas no se pueden importar', importar_avisos_uno: '{n} aviso', importar_avisos_otros: '{n} avisos', importar_fila: 'Fila {n}:', importados_uno: '{n} evento importado', importados_otros: '{n} eventos importados',
  sueltas_pregunta_uno: '¿La jugada ya marcada es de {x}?', sueltas_pregunta_otros: '¿Las {n} jugadas ya marcadas son de {x}?', sueltas_ayuda: 'Se marcaron sin decir de quién eran y así no cuentan en los datos de nadie. Si solo son suyas algunas, déjalas y elígelas en la lista de eventos.', sueltas_si: 'Son de {x}', sueltas_no: 'Dejarlas sin jugador',
  sueltas_aviso_uno: 'Hay {n} jugada sin jugador, y así no cuenta.', sueltas_aviso_otros: 'Hay {n} jugadas sin jugador, y así no cuentan.', sueltas_sin_jugador_uno: 'Hay {n} jugada marcada sin jugador. Elige a quién sigues para que cuente.', sueltas_sin_jugador_otros: 'Hay {n} jugadas marcadas sin jugador. Elige a quién sigues para que cuenten.', sueltas_asignadas_uno: '{n} jugada es ahora de {x}', sueltas_asignadas_otros: '{n} jugadas son ahora de {x}',
  sin_eventos: 'Aún no hay eventos', sin_eventos_ayuda_1: 'Dale al vídeo y pulsa', sin_eventos_ayuda_2: 'cuando reciba o', sin_eventos_ayuda_3: 'cuando pase. Se guardan en el instante exacto y luego los completas.',
  seleccionar_x: 'Seleccionar {x}', seleccionados_uno: '{n} seleccionado', seleccionados_otros: '{n} seleccionados', quitar_seleccion: 'Quitar selección',
  cambiar: 'Cambiar', cambiar_n_uno: 'Cambiar {n} evento', cambiar_n_otros: 'Cambiar {n} eventos', cambiar_ayuda: 'Solo cambia lo que rellenes. Lo demás se queda como está en cada evento.', dejar_igual: 'Dejar como está', anadir_etiqueta: 'Añadir etiqueta', aplicar_cambios: 'Aplicar cambios',
  crear_clips: 'Crear clips', fusionar: 'Fusionar', fusionar_titulo: 'Fusionar eventos repetidos', fusionar_ayuda: 'Queda uno solo. Toma de los demás lo que a él le falte y los otros desaparecen. Se puede deshacer.', cual_se_queda: 'Cuál se queda', fusionar_n_uno: 'Fusionar {n}', fusionar_n_otros: 'Fusionar los {n}',
  confirmados_uno: '{n} evento confirmado', confirmados_otros: '{n} eventos confirmados', rechazados_uno: '{n} evento rechazado', rechazados_otros: '{n} eventos rechazados', borrados_uno: '{n} evento borrado', borrados_otros: '{n} eventos borrados',
  cambiados_uno: '{n} evento cambiado', cambiados_otros: '{n} eventos cambiados', fusionados_uno: '{n} evento fusionado', fusionados_otros: '{n} eventos fusionados en uno', clips_creados_uno: '{n} clip creado', clips_creados_otros: '{n} clips creados',

  // Ficha del evento
  ficha_de: 'Ficha: {x}', lista: 'Lista', confirmar: 'Confirmar', rechazar: 'Rechazar', tipo: 'Tipo', jugador: 'Jugador', equipo: 'Equipo', resultado: 'Resultado', atributos: 'Detalles', participantes: 'Otros jugadores', sin_indicar: 'Sin indicar', sin_jugador: 'Sin jugador', sin_jugador_ni_equipo: 'Sin jugador ni equipo', propio_sin_jugador: 'Mi equipo ({x}), sin jugador', rival_sin_jugador: 'Rival ({x}), sin jugador', equipo_sin_jugador: '{x}, sin jugador', sin_equipo: 'Sin equipo', no_apuntados: 'Otros jugadores del proyecto',
  rol_receiver: 'Quién la recibe', rol_opponent: 'Rival', rol_player_off: 'Quién sale', rol_otro: 'Otro jugador',
  estado_proposed: 'Propuesto, sin revisar', estado_confirmed: 'Confirmado', estado_corrected: 'Corregido', estado_rejected: 'Rechazado', estado_deferred: 'Para luego',
  no_cuenta_repeticion: 'No cuenta en los datos: es una repetición', no_cuenta_fuera: 'No cuenta en los datos: está fuera de las partes o en un tramo excluido',
  tiempos: 'Tiempos', instante: 'Instante', inicio: 'Inicio', final: 'Final', clip_desde: 'El clip empieza', clip_hasta: 'El clip acaba', sin_marcar: 'sin marcar', ir_aqui: 'Ir a este instante', usar_actual: 'Usar el actual', margenes_generales: 'Volver a los márgenes del proyecto', usa_margenes_generales: 'Usa los márgenes de clip del proyecto', otro_video_sin_sincronizar: 'El evento es de otro vídeo que no está sincronizado con este. Cambia de vídeo para ajustar su tiempo.',
  donde: 'Dónde', punto_a_colocar: 'Punto que vas a colocar', lugar_manual: 'Colocado a mano', lugar_calibrated: 'Calculado con la calibración del campo', lugar_sin_marcar: 'Pulsa en el campo para colocarlo', quitar_lugar: 'Quitar',
  campo_colocar_inicio: 'Colocar el inicio en el campo', campo_colocar_fin: 'Colocar el final en el campo', campo_metros: '({x} m de largo, {y} m de ancho)', campo_ataca: 'ataca', campo_banda_lejana: 'Arriba, la banda más lejana de la cámara', campo_sin_sentido: 'Sin saber hacia dónde ataca: indícalo en Configurar', campo_sin_medidas: 'Faltan las medidas del campo. Ponlas en Configurar para situar los eventos.',
  etiquetas: 'Etiquetas', notas: 'Notas', con_nota: 'Tiene nota', es_repeticion: 'Es una repetición de la jugada (no cuenta)', repeticion: 'Repetición', escribe_y_anade: 'Escribe y pulsa Intro', quitar_x: 'Quitar {x}',
  calculado: 'Según la posición: {v}', calculado_sin_posicion: 'Se calcula si colocas el inicio y el final en el campo',
  enlaces: 'Jugadas unidas', enlazar: 'Unir', sin_enlaces: 'No está unido a ningún otro evento', quitar_enlace: 'Separar', clase_enlace: 'Qué relación tienen', con_que_evento: 'Con qué evento', elige_evento: 'Elige el evento',
  enlace_reception_of_pass: 'Recibe el pase de', enlace_assist_of: 'Asistencia para', enlace_shot_in_sequence: 'Tiro de la misma jugada', enlace_recovery_starts: 'Recuperación que inicia', enlace_second_play_of: 'Segunda jugada de', enlace_same_play: 'Misma jugada que',
  procedencia: 'De dónde sale', origen: 'Origen', origen_manual: 'Etiquetado a mano', origen_auto: 'Propuesto por el análisis', origen_import: 'Importado de un archivo', confianza: 'Confianza del análisis', confianza_valor: '{n} de 100', confianza_no_aplica: 'No aplica: lo etiquetó una persona', revision_humana: 'Revisión', vocabulario: 'Vocabulario', vocabulario_version: '{x}, versión {n}',
  historial: 'Cambios', historial_vacio: 'Sin cambios guardados', tu: 'tú', paso_deshecho: 'deshecho', deshacer_ultimo_partido: 'Deshacer el último cambio del partido', borrar_evento: 'Borrar evento',

  // Capas e identidad
  capas: 'Capas', capas_ayuda: 'Un trazo discontinuo es una propuesta sin confirmar. Si no se ve al jugador, no hay marcador.', opacidad_de: 'Opacidad: {x}', capa_propuesta: 'propuesto',
  capa_marker: 'Jugador activo', capa_number: 'Dorsal y nombre', capa_ball: 'Balón', capa_trail: 'Recorrido reciente', capa_vectors: 'Dirección', capa_boxes: 'Todos los jugadores', capa_annotations: 'Dibujos',
  jugador_no_visible: 'No se ve a {x}: {motivo}', jugador_no_senalado: '{x} no está señalado aquí', senalar_otra_vez: 'Señalar otra vez', senalar_en_video: 'Señalar en el vídeo', senalar_ayuda: 'Pulsa sobre el jugador. Si no reacciona, dibuja un recuadro a su alrededor.',
  hueco_occlusion: 'le tapan', hueco_cut: 'hay un corte en el vídeo', hueco_exit: 'sale de la imagen', hueco_lost: 'el seguimiento lo pierde', hueco_unlinked: 'falta decir quién es en este tramo', hueco_not_analysed: 'este tramo no está analizado', hueco_replay: 'es una repetición', hueco_closeup: 'es un primer plano', hueco_no_field: 'no se ve el campo', hueco_excluded: 'el tramo está excluido', hueco_break: 'es el descanso',
  id_titulo: '¿Quién es?', id_quien_es: 'Quién es', id_elige: 'Elige jugador', id_nadie: 'El análisis no ha visto a nadie aquí. Dibuja un recuadro alrededor del jugador para marcarlo a mano.', id_sin_nombre: 'Aún no tiene nombre.', id_ahora_confirmado: 'Ahora es {x}.', id_ahora_propuesto: 'Parece {x}, sin confirmar.', id_pista: 'Se le sigue de {a} a {b} del vídeo.',
  id_alcance: 'Hasta dónde se aplica', id_toda: 'Todo el tramo', id_hasta_aqui: 'Hasta aquí', id_desde_aqui: 'Desde aquí', id_rango: 'El rango', id_efecto: '{x} de {a} a {b} del vídeo: {n} s.', id_eventos_afectados_uno: 'Afecta a {n} evento.', id_eventos_afectados_otros: 'Afecta a {n} eventos.',
  id_por_otro_lado: 'En parte de ese tiempo {x} estaba señalado en otro sitio. Si aplicas, vale lo que acabas de señalar.',
  id_conflictos: 'En parte de ese tiempo ya estaba señalado {x}. Si aplicas, manda lo nuevo.', id_aplicar: 'Es {x}', id_aplicado: 'Hecho: es {x}', id_no_es: 'No es {x}', id_rechazado: 'Quitado: no es {x}', id_dividir_antes: 'Es {x} solo hasta aquí', id_dividir_despues: 'Es {x} solo desde aquí', id_dividido: 'Tramo dividido', id_quitar_rango: 'No es él de {a} a {b}', id_rango_quitado: 'Quitado en ese rango',
  id_no_es_jugador: 'No es un jugador', id_pista_excluida: 'No se volverá a tener en cuenta', id_recuadro_ayuda: 'Vale para este fotograma. Marca algunos más, cada medio segundo, si quieres que el recorrido se una.', id_guardar_recuadro: 'Marcar aquí', id_marcado: '{x} marcado en este instante',

  // Seguimiento
  analisis: 'Análisis del vídeo', analisis_tracking: 'Seguimiento', analisis_cuts: 'Cortes', analisis_proposals: 'Propuestas', analisis_ninguno: 'Sin análisis. Puedes etiquetar igual.', analisis_en_marcha: 'Análisis en marcha. Puedes seguir trabajando.', analisis_nuevo: 'Analizar',
  analisis_perfil: 'Cómo analizar', analisis_sin_perfil: 'Falta instalar un modelo de detección.', analisis_que: 'Qué analizar', analisis_solo_rango: 'Solo el rango marcado', analisis_coste: 'Tardará unos {n} min en este equipo.', analisis_seguir: 'Seguir a los jugadores', analisis_ayuda: 'Lo que salga son propuestas: tú decides en Revisión.',
  pistas_sin_jugador: 'Sin jugador elegido', pistas_sin_jugador_ayuda: 'Elige un jugador para ver cuándo se le sigue y dónde se pierde.', pistas_nadie: 'Todavía no se ha señalado a este jugador en el vídeo. Párate donde se le vea y señálalo.', pistas_visible: 'Se le ve', pistas_fiable: 'Con buena calidad', pistas_calibrado: 'Con posición en el campo',
  pistas_tramos_uno: 'Se le ve en {n} tramo', pistas_tramos_otros: 'Se le ve en {n} tramos', pistas_huecos_uno: 'No se le ve en {n} tramo', pistas_huecos_otros: 'No se le ve en {n} tramos',

  // Notas y dibujos
  nota_nueva: 'Nota nueva', nota_escribe: 'Escribe una nota sobre este instante', nota_donde: 'Se guarda en el instante que ves', nota_en: 'En {t}', nota_en_video: 'En {t}, en «{x}»', nota_guardar: 'Guardar nota', notas_vacio: 'Ninguna nota todavía. También salen aquí las de los eventos.',
  dibujar: 'Dibujar', dibujos: 'Dibujos', dibujos_vacio: 'Sin dibujos en este vídeo', dibujos_vacio_ayuda: 'Párate en una jugada y marca flechas, espacios o lo que veía el jugador.',
  an_capa: 'Dibujos sobre el vídeo', an_herramientas: 'Herramientas de dibujo', an_mover: 'Elegir y mover', an_flecha: 'Flecha', an_linea: 'Línea', an_circulo: 'Círculo', an_foco: 'Foco', an_cono: 'Cono de visión', an_texto: 'Texto', an_pausa: 'Pausa', an_color: 'Color', an_cerrar: 'Dejar de dibujar', an_borrar: 'Borrar el dibujo', an_dura: 'Dura', an_hasta_aqui: 'Hasta aquí', an_poner_texto: 'Poner texto', an_texto_vacio: 'Texto',
  an_ayuda_dibujar: 'Arrastra sobre el vídeo', an_ayuda_elegir: 'Elige una herramienta o pulsa un dibujo', color_lima: 'Lima', color_blanco: 'Blanco', color_azul: 'Azul', color_naranja: 'Naranja', color_rosa: 'Rosa', pausa_dibujada: 'Pausa de {n} s',

  // Clips
  clip_titulo: 'Clip {t}', clip_creado: 'Clip creado', clip_del_rango: 'Crear clip del rango marcado', clip_del_rango_ayuda: 'Marca entrada con [ y salida con ].', clips_vacio: 'Sin clips de este partido', clips_vacio_ayuda: 'Crea uno desde un evento o con un rango marcado.', ver_en_bucle: 'Ver «{x}» en bucle', favorito: 'Favorito', clip_exportar: 'Sacar el vídeo del clip', clip_exportando: 'Preparando el archivo del clip', clip_haciendo: 'Preparando', clips_ir: 'Ordenar, unir y elegir formato',

  // Revisión
  rv_clase_event_proposal: 'Evento propuesto', rv_clase_duplicate: 'Posible repetido', rv_clase_identity_proposal: 'Quién es', rv_clase_identity_ambiguous: 'Quién es, con dudas', rv_clase_identity_lost: 'Se pierde al jugador', rv_clase_out_of_frame: 'Fuera de plano', rv_clase_cut: 'Corte o repetición', rv_clase_low_calibration: 'Posición en el campo poco fiable',
  rv_si_correcto: 'Es correcto', rv_no_ocurre: 'No ocurre', rv_es_la_misma: 'Es la misma acción', rv_son_distintas: 'Son distintas', rv_es_el: 'Es él', rv_es_otro: 'Es otro', rv_no_es_el: 'No es él', rv_ninguno: 'Ninguno es él', rv_senalar: 'Señalarlo', rv_no_se_le_ve: 'No se le ve', rv_esta_fuera: 'Está fuera de plano', rv_no_es_asi: 'No es así', rv_dejar_asi: 'Dejarla así', rv_no_usar: 'No usarla', rv_es_este: 'Es este', rv_calibrar: 'Volver a marcar el campo',
  rv_hecho_accept: 'Aceptado', rv_hecho_correct: 'Corregido', rv_hecho_merge: 'Fusionado', rv_hecho_defer: 'Guardado para luego', rv_reabierto: 'Vuelve a estar pendiente',
  rv_candidatos: 'Candidatos', rv_parecido: 'Parecido {n} de 100', rv_niveles: 'Peso en tus datos: {a} · Duda: {b}', nivel_alto: 'alto', nivel_medio: 'medio', nivel_bajo: 'bajo',
  rv_senala: 'Pulsa sobre él en el vídeo. Puedes moverte por el vídeo antes.', rv_nadie_ahi: 'Ahí el análisis no ha visto a nadie. Prueba en otro instante o márcalo a mano en el editor.', rv_sin_recuadro: 'Para dibujar un recuadro, ábrelo en el editor.',
  rv_usar_instante: 'Moverlo al instante que se ve', rv_instante_puesto: 'Instante cambiado', rv_guardar_corregido: 'Guardar corregido', rv_abrir_editor: 'Abrir en el editor',
  rv_quedan_uno: 'Queda {n}', rv_quedan_otros: 'Quedan {n}', rv_aplazados_uno: '{n} para luego', rv_aplazados_otros: '{n} para luego', rv_resueltos_uno: '{n} respondido', rv_resueltos_otros: '{n} respondidos', rv_que_ver: 'Qué ver', rv_todo: 'Todo ({n})', rv_orden: 'Orden', rv_orden_impacto: 'Por importancia', rv_orden_tiempo: 'Por minuto', rv_peso: 'Peso {x}', rv_lista: 'Pendientes de revisar', rv_ver_aplazados: 'Ver lo que dejé para luego', rv_ver_pendientes: 'Volver a lo pendiente',
  rv_vacia: 'Nada pendiente', rv_vacia_ayuda: 'Has respondido a todo lo que propuso el análisis. Eso no quiere decir que el partido esté entero: lo que el análisis no vio no aparece aquí. Para contar ceros con seguridad, marca los tramos que hayas revisado en el editor.',
  rv_sin_analisis: 'Todavía no hay nada que revisar', rv_sin_analisis_ayuda: 'Aquí llegan las dudas del análisis: quién es cada jugador, qué eventos parecen ciertos y qué está repetido. Este vídeo no se ha analizado. Puedes hacerlo ahora o etiquetar a mano sin pasar por aquí.', rv_analizar: 'Seguir a los jugadores',
  rv_sin_propuestas: 'Todavía no se han buscado jugadas', rv_sin_propuestas_ayuda: 'El seguimiento ya está hecho y no hay dudas de quién es quién. Lo siguiente es buscar jugadas: llegan aquí para que digas cuáles son ciertas.',
  rv_nada_encontrado: 'No hay jugadas que revisar', rv_nada_encontrado_ayuda: 'He buscado en todo lo que está seguido. Lo que falte lo puedes etiquetar tú en el editor.',
  rv_ir_editor: 'Ir al editor', rv_sin_aplazados: 'No has dejado nada para luego', rv_hay_aplazados_uno: 'Dejaste {n} para luego.', rv_hay_aplazados_otros: 'Dejaste {n} para luego.',

  // Antes de recibir
  br_titulo: 'Recepciones', br_lista: 'Recepciones ({n})', br_resumen: 'Resumen', br_vista: 'Qué ver', br_filtrar: 'Filtrar por respuesta…', br_de: '{a} de {b}', br_posicion: '{a} de {b}', br_fuera_de_filtro: 'No entra en el filtro',
  br_recibe: 'Recibe', br_faltan: '−{n} s', br_despues: '+{n} s', br_barra: 'Segundos respecto a la recepción', br_antes: 'Antes', br_despues_de: 'Después', br_parar_al_recibir: 'Parar el vídeo al recibir', br_corta_antes: 'El vídeo empieza más tarde', br_corta_despues: 'El vídeo acaba antes',
  br_ultima: 'Es la última recepción', br_primera: 'Es la primera recepción', br_sin_marcar: 'Sin contestar', br_filtro_vacio: 'Ninguna recepción cumple estos filtros',
  br_aviso: 'Son observaciones de lo que se ve en el vídeo, no de lo que el jugador pensaba o vio.', br_miro: 'Miró por encima del hombro en {a} de {b}.', br_recepciones_vistas_uno: '{n} recepción en que se ve la cabeza', br_recepciones_vistas_otros: '{n} recepciones en que se ve la cabeza', br_miro_no_se_ve: 'En {n} no se ve.', br_miro_falta: 'Faltan {n} por contestar.', br_miro_nada: 'Aún no has anotado si miró por encima del hombro.',
  br_no_cuentan_uno: '{n} recepción no entra: está sin confirmar o fuera de las partes', br_no_cuentan_otros: '{n} recepciones no entran: están sin confirmar o fuera de las partes', br_nada_anotado: 'Nada anotado todavía', br_n_de: '{a} de {b}',
  br_elegir_todas: 'Seleccionar estas', br_crear_coleccion: 'Crear colección', br_coleccion_nombre: 'Recepciones de {x}', br_coleccion_titulo: 'Nombre de la colección', br_coleccion_ayuda: 'Cada clip irá de {a} s antes a {b} s después de recibir.', br_crear_con_uno: 'Crear con {n} clip', br_crear_con_otros: 'Crear con {n} clips', br_coleccion_hecha_uno: 'Colección creada con {n} clip', br_coleccion_hecha_otros: 'Colección creada con {n} clips',
  br_elige_jugador: 'Elige un jugador', br_elige_jugador_ayuda: 'Verás todas sus recepciones, una detrás de otra, desde unos segundos antes.', br_sin_recepciones: 'Sin recepciones de este jugador', br_sin_recepciones_ayuda: 'En el editor, con este jugador activo, pulsa R cada vez que reciba. Luego vuelve y las estudias una a una.', br_ir_etiquetar: 'Etiquetar recepciones', br_sin_tipo: 'Tu vocabulario no tiene «Recepción»', br_sin_tipo_ayuda: 'Esta pantalla necesita ese tipo de evento. Recupéralo en Ajustes, Vocabulario.',
}
