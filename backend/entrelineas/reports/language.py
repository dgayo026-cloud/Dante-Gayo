"""De una pregunta en español a una consulta estructurada, solo con reglas.

`parse` es una función pura: recibe el texto y los nombres propios del proyecto, y devuelve un `Parsed`. No toca la
base de datos ni calcula nada. Cada expresión reconocida se retira del texto; lo que queda sin usar se devuelve en
`unused`, para que la respuesta diga qué parte de la pregunta no ha tenido en cuenta en vez de ignorarla en silencio.

Cómo se añadiría un modelo de lenguaje
--------------------------------------
El único punto de entrada sería otra implementación de esta misma función: pregunta -> `Parsed`. El modelo elegiría la
intención y los filtros de listas cerradas (tipos y atributos de la taxonomía, partes, jugadores del partido) y
`assistant.answer` seguiría haciendo las consultas y redactando con los datos recuperados. Si además se quisiera que
redactase, recibiría solo los `statements` y `events` ya calculados, y se descartaría cualquier frase cuyos `refs` no
estuvieran entre los entregados o cuyas cifras no aparecieran en ellos. Sin conexión, sin modelo o con una salida no
válida, se usa esta versión. No está implementado: hoy no sale ningún dato de la máquina.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

NUMBERS = {
    "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5, "seis": 6, "siete": 7, "ocho": 8, "nueve": 9,
    "diez": 10, "once": 11, "doce": 12, "quince": 15, "veinte": 20,
}
_NUM = r"(\d{1,3}|" + "|".join(NUMBERS) + r")"

# (expresión, efectos). El orden importa: lo largo y específico va antes que la palabra suelta.
VOCABULARY: list[tuple[str, tuple[str, ...]]] = [
    # Expresiones que contienen palabras de otros tipos
    (r"cambios? de (orientacion|juego|banda)", ("type:pass", "attr:switch:true")),
    (r"cambios? de posicion", ("type:position_change",)),
    (r"saques? de banda", ("type:throw_in",)),
    (r"saques? de (puerta|porteria)", ("type:goal_kick",)),
    (r"saques? de esquina|corner(es|s)?", ("type:corner",)),
    (r"segundas? jugadas?", ("type:second_ball",)),
    (r"(llegadas?|entradas?) al area", ("type:box_entry",)),
    (r"perdidas? forzadas?", ("type:forced_loss",)),
    (r"(tiros?|remates?|disparos?) a (puerta|porteria)", ("type:shot", "outcome:goal", "outcome:saved")),
    (r"pases? clave", ("type:pass", "attr:key:true")),
    (r"asistencias?", ("type:pass", "attr:assist:true")),
    (r"faltas? (recibid|a favor)\w*|me hicieron falta", ("type:foul_won",)),
    (r"faltas?( cometidas?)?", ("type:foul",)),
    (r"controles? orientados?", ("type:control", "attr:first_touch:forward")),
    # Presión como circunstancia, no como acción defensiva
    (r"sin (ninguna )?presion", ("attr:pressure:none",)),
    (r"(bajo|con) (mucha |una )?presion( rival| cerca\w*)?|presionad[oa]s?|con (un |el )?(rival|contrario|defensa) (cerca|encima)",
     ("attr:pressure:near", "attr:pressure:tight")),
    # Cuerpo y primer toque
    (r"de espaldas?( a (la )?porteria)?", ("attr:body:back",)),
    (r"perfilad[oa]s?|de perfil|a medio giro", ("attr:body:half_turn",)),
    (r"de cara|de frente", ("attr:body:facing",)),
    (r"(al|de) primer toque|a un toque", ("attr:first_touch:one_touch",)),
    (r"sin (haber )?mirar|sin girar la cabeza|no (mire|miro|miraba)", ("attr:scan:no",)),
    (r"(tras|despues de|habiendo) (haber )?mirar|mirando( antes)?|mir(e|o|aba) antes|(mir\w+ )?por encima del hombro", ("attr:scan:yes",)),
    (r"entre lineas", ("attr:between_lines:true",)),
    # Zona y destino
    (r"(al|hacia el) (ultimo tercio|tercio final)", ("to_final_third",)),
    (r"(en|desde) (el |mi )?(ultimo tercio|tercio final|tercio de ataque)|ultimo tercio|tercio final", ("attr:zone:final_third",)),
    (r"(en |desde )?(el |mi |nuestro )?(tercio propio|propio tercio|primer tercio|tercio defensivo)", ("attr:zone:own_third",)),
    (r"(en |desde )?(el )?(tercio medio|tercio central|centro del campo|medio ?campo)", ("attr:zone:middle_third",)),
    (r"((en|por|desde) )?(la )?(banda|carril) izquierd[ao]", ("attr:lane:left",)),
    (r"((en|por|desde) )?(la )?(banda|carril) derech[ao]", ("attr:lane:right",)),
    (r"(al|hacia el|dentro del) area", ("attr:into_box:true",)),
    (r"al espacio", ("attr:target:space",)),
    (r"al pie", ("attr:target:feet",)),
    # Dirección
    (r"(hacia )?(a)?delante|hacia el frente", ("attr:direction:forward",)),
    (r"(hacia |para )?atras", ("attr:direction:back",)),
    (r"laterales?|horizontales?|hacia (el|un) lado|en horizontal", ("attr:direction:side",)),
    (r"verticales?|en vertical", ("attr:vertical:true",)),
    (r"progresiv[oa]s?", ("attr:progressive:true",)),
    (r"(que )?romp\w+ (la |una )?lineas?", ("attr:line_break:true",)),
    # Otras cualidades
    (r"peligros[oa]s?", ("attr:danger:true",)),
    (r"al girar(me|se)?", ("attr:loss_context:turning",)),
    (r"aere[oa]s?|por alto", ("attr:duel_kind:aerial",)),
    (r"terrestres?|por bajo", ("attr:duel_kind:ground",)),
    (r"de cabeza", ("attr:body_part:head",)),
    (r"con (la|el pie) (derech[ao])", ("attr:body_part:right",)),
    (r"con (la|el pie) (izquierd[ao])|con la zurda", ("attr:body_part:left",)),
    # Resultado
    (r"interceptad[oa]s?|cortad[oa]s?", ("outcome:intercepted",)),
    (r"(no |sin )(completad|completar|logrado|acertad|ganad)\w*|fallad[oa]s?|mal[oa]s?|errone[oa]s?|fallid[oa]s?|fall(o|e|a|an|amos|aron)", ("fail",)),
    (r"completad[oa]s?|acertad[oa]s?|buen[oa]s?|lograd[oa]s?|ganad[oa]s?|con exito|complete", ("outcome:success",)),
    # Tipos
    (r"recepcion(es)?|recib(o|i|io|e|es|en|ia|iste|imos|ieron|ir|iendo)", ("type:reception",)),
    (r"goles|gol", ("type:shot", "outcome:goal")),
    (r"tiros?|remates?|disparos?|chutes?|chut(o|e|ar)", ("type:shot",)),
    (r"centros?|centre", ("type:pass", "attr:cross:true")),
    (r"pases?|pasar|pasadas?", ("type:pass",)),
    (r"perdidas?|perd(i|io|er|imos|ieron)|pierd(o|e|es|en)|balones perdidos", ("type:loss",)),
    (r"recuperacion(es)?|recuper(o|e|a|amos|aron|ar|ando)|robos?|robe|rob(o|ar)", ("type:recovery",)),
    (r"intercepcion(es)?|intercept(o|e|a|ar|amos)", ("type:interception",)),
    (r"conduccion(es)?|conduj\w+|conduzco|conducir|conduciendo", ("type:carry",)),
    (r"giros?|girar|giro|gire|girando", ("turn",)),
    (r"apoyos?|apoyar|apoye", ("type:support",)),
    (r"desmarques?|desmarcar\w*", ("type:run",)),
    (r"regates?|regate(ar|o|e|ando)", ("type:dribble",)),
    (r"duelos?|disputas?", ("type:duel",)),
    (r"entradas?", ("type:tackle",)),
    (r"presion(es)?|presion(o|e|a|ar|amos|ando)|pressing", ("type:pressing",)),
    (r"despejes?|despej(o|e|ar)", ("type:clearance",)),
    (r"coberturas?", ("type:cover",)),
    (r"bloqueos?", ("type:block",)),
    (r"ocasion(es)?", ("type:chance",)),
    (r"penaltis?|penalt(y|ies)", ("type:penalty",)),
    (r"paradas?", ("type:save",)),
    (r"toques?", ("type:touch",)),
    (r"controles|control", ("type:control",)),
    (r"sustitucion(es)?|cambios?", ("type:substitution",)),
]

# De más específica a más general: gana la primera que aparezca.
INTENTS: list[tuple[str, str]] = [
    ("collection", r"coleccion(es)?|recopil\w+|playlist|lista de clips|montaje|mejores (jugadas|momentos|acciones|intervenciones|clips)|"
                   r"(haz|hazme|prepara\w*|crea\w*|monta\w*|elige\w*|escoge\w*|selecciona\w*|dame|seleccion|busca\w*)( un| una)?( seleccion)?( de| con)?( los| las| mis)?( \w+)?( \|)?( de)? (clips?|videos?|jugadas|momentos|cortes)|una seleccion"),
    ("minutes", r"minutos? (jugad|grabad|revisad|calibrad|observad)\w+|cuantos? (minutos?|tiempo) (jugue|he jugado|jugo)|visib\w+|(se )?me ve(n|s|is)?\b|se (le |la |lo )?ve (al|a|el|en|realmente)\b|(salgo|aparezco|sale|aparece)( yo)?( realmente)? (en|por) (el |la )?(video|camara|plano|imagen|pantalla|grabacion)|en plano"),
    ("compare", r"compar\w+|en que (parte|mitad)|diferencias?|frente a|versus|\bvs\b|(mejor|peor|mas|menos) en (la|el) (primer|segund)\w*"),
    ("pct", r"porcentajes?( de)?( acierto| exito)?|tanto por ciento|acierto|precision|efectividad|eficacia"),
    ("repeats", r"se (me )?repite\w*|repetid[oa]s?|repeticion(es)?|patron(es)?|donde (mas|se concentra\w*|suel\w+)|en que zonas?"),
    ("count", r"cuant[oa]s?( veces)?|numero( total)? de|total de|recuento( de)?|cuenta(me)?"),
    ("show", r"ensen\w+|muestr\w+|mostrar\w*|quiero ver|ver|veamos|busca\w*|lista\w*|saca\w*|dame|abre|cuales( son| fueron)?|cuando|donde"),
]
_AFTER = r"tras|despues de(l| que)?|luego de|a continuacion de|siguientes? a|posterior(es)? a"
_WHAT_NEXT = r"que (me |nos |se )?(paso|pasa|ocurrio|ocurre|sucedio|sucede|hizo|hace|hacen|hice|hicimos|hacemos|hago|vino|viene|hay|hubo)|accion(es)? siguientes?|como (acabo|acaba|termino|termina|siguio|sigue)"

# Lo que estas reglas no saben contestar. Responder como si no estuviera daría lo contrario de lo que se pide.
_CAUSE = r"por que(?! (banda|lado|zona|carril))|a que se debe\w*|motivos?|causas?"
_EXCLUDES = r"(?<!\bo )no|ni|sin|excepto|excluyendo|salvo|(?<!\bo )menos(?= (los |las |el |la )?\|)"

_FIRST_PERSON = r"mi|mis|mi[oa]s?|yo|conmigo|(se )?me ve\w*|recibo|recibi|pierdo|perdi|recupero|recupere|complete|fallo|falle|gane|robe|mire|tuve|tengo|hice|hago|salgo|aparezco|jugue|he|meti|marque|di|regatee|intercepte|presiono|presione|conduje|conduzco"
_FIRST_PLURAL = r"nosotros|perdimos|recuperamos|metimos|marcamos|tuvimos|hicimos|jugamos|ganamos"

# Palabras de la propia pregunta que no describen un patrón al buscarlo por su nombre.
_QUESTION_WORDS = r"patron(es)?|repit\w+|donde|ensen\w+|muestr\w+|cuant\w+|veces|zonas?|tipos?|mismo|misma"

# Palabras que no cambian la consulta. Lo que no esté aquí ni en las reglas se enseña como "no tenido en cuenta".
STOPWORDS = set("""
a al algo algun alguna algunas algunos alguno ahi alli aqui asi aun ante antes aquel aquella aquellos aquellas balon balones bien cada
como con contra cosa cosas cual cuando cuales de del desde despues donde dos durante e el ella ellas en era eran es esa esas ese eso esos esta
estaba estan estas este esto estos estuve estuvo etiquetada etiquetadas etiquetado etiquetados eran fue fueron favor ha haber habia han hasta hay hacer
haciendo hago has haz hazme he hice hicimos hizo hubo la las le les lo los luego mas me mi mis mia mias mio mios mismo misma momento momentos
muy nada ni no nos nuestra nuestras nuestro nuestros o os para partido partidos pero podemos podrias por porque puede puedes puedo que quien
quiero realmente se segun ser si siempre siguiente siguientes sin tanto tantos tanta tantas sobre solo son su sus tambien tanto te tengo tenemos ti tiene toda todas todo
todos tras tu tus tuve tuvo u un una unas uno unos usted veces vez video videos y ya yo jugada jugadas accion acciones intervencion
intervenciones participacion participaciones clip clips ejemplo ejemplos gracias hola oye total veo ve ver salgo aparezco sale minuto minutos
tiempo segundo segundos hora ocurre ocurrio paso pasa sucedio sucede acabo acaba termino termina vino viene equipo hacemos ello tan cuanto cuanta
cuantos cuantas crea creame prepara preparame monta montame elige selecciona necesito quisiera gustaria tuvimos tuviste gane jugue metimos marcamos meti marque di mejor mejores peor peores parte partes grabado grabados observado observados
""".split())


@dataclass
class Vocabulary:
    """Nombres propios del proyecto: jugadores, etiquetas y tipos creados por la persona, en texto normalizado -> ID."""

    players: dict[str, str] = field(default_factory=dict)
    numbers: dict[int, str] = field(default_factory=dict)
    tags: dict[str, str] = field(default_factory=dict)
    types: dict[str, str] = field(default_factory=dict)


@dataclass
class Parsed:
    text: str
    intent: str | None = None       # show|count|after|minutes|repeats|collection|compare|pct
    types: list[str] = field(default_factory=list)
    outcomes: list[str] = field(default_factory=list)
    attrs: list[str] = field(default_factory=list)
    then_types: list[str] = field(default_factory=list)   # "recuperaciones tras pérdida": lo que se busca después
    periods: list[str] = field(default_factory=list)      # H1, H2, ET1, ET2
    subject: str | None = None      # me|own_team|rival|player
    player_id: str | None = None
    tags: list[str] = field(default_factory=list)
    everything: bool = False        # «mis intervenciones»: sin tipo concreto
    limit: int | None = None
    presumed: bool = False          # "mis tres pérdidas" da por hecho que son tres; "tres pérdidas" pide tres
    order: str | None = None        # first|last
    window_s: float | None = None
    minutes: tuple[float | None, float | None] | None = None
    audience: str | None = None
    unsupported: str | None = None  # cause|exclude
    keywords: list[str] = field(default_factory=list)     # para buscar patrones por nombre
    unused: list[str] = field(default_factory=list)


def normalise(text: str) -> str:
    """Minúsculas, sin tildes ni signos. «1ª» pasa a «1a» y «%» a «porcentaje»."""
    text = unicodedata.normalize("NFKD", text.lower().replace("%", " porcentaje ").replace("’", "'"))
    text = "".join(c for c in text if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text).split())


def _number(token: str) -> int:
    return int(token) if token.isdigit() else NUMBERS[token]


class _Text:
    """Texto normalizado del que se van retirando las expresiones ya entendidas."""

    def __init__(self, text: str):
        self.rest = text

    def take(self, pattern: str) -> re.Match | None:
        m = re.search(rf"\b(?:{pattern})\b", self.rest)
        if m:
            self.rest = self.rest[:m.start()] + "|" + self.rest[m.end():]  # la barra impide unir trozos separados
        return m

    def take_all(self, pattern: str) -> bool:
        found = False
        while self.take(pattern):
            found = True
        return found


def _add(target: list[str], *values: str) -> None:
    target.extend(v for v in values if v not in target)


def _things(text: _Text, vocab: Vocabulary) -> tuple[list[str], list[str], list[str]]:
    """Tipos, resultados y atributos que nombra un trozo de pregunta."""
    effects: list[str] = []
    for name in sorted(vocab.types, key=len, reverse=True):
        if text.take_all(rf"{re.escape(name)}(s|es)?"):
            _add(effects, f"type:{vocab.types[name]}")
    for pattern, given in VOCABULARY:
        if text.take_all(pattern):
            _add(effects, *given)
    types = [e[5:] for e in effects if e.startswith("type:")]
    outcomes = [e[8:] for e in effects if e.startswith("outcome:")]
    attrs = [e[5:] for e in effects if e.startswith("attr:")]
    if "turn" in effects:  # «recepciones girando» es una recepción con giro; «giros» a secas, el evento giro
        if "reception" in types:
            _add(attrs, "turned:true")
        else:
            _add(types, "turn")
    if "to_final_third" in effects:
        _add(attrs, "final_third:true" if set(types) & {"pass", "carry"} else "zone:final_third")
    if "fail" in effects:
        _add(outcomes, *(("intercepted", "incomplete", "out") if "pass" in types else ("fail",)))
    if "progressive:true" in attrs or "vertical:true" in attrs or "switch:true" in attrs:
        if not types:
            types.append("pass")
    return types, outcomes, attrs


def _periods(text: _Text) -> tuple[list[str], bool]:
    """Partes nombradas y si la pregunta las enfrenta («la primera frente a la segunda»)."""
    half = r"(?:parte|mitad|tiempo|periodo)"
    first, second = r"(?:primera|primer|1a|1o|1|1er|1era)", r"(?:segunda|segundo|2a|2o|2|2da|2do)"
    if m := text.take(rf"(?:en )?(?:la |el )?{first}(?: {half})? (y|e|con|a|o|frente a|contra|vs|versus) (?:en |con |a )?(?:la |el )?{second}(?: {half})?"):
        return ["H1", "H2"], m[1] not in ("y", "e")
    if text.take(rf"(?:en )?(?:las )?(?:dos|ambas|cada|por) (?:las )?{half}s?|entre partes"):
        return ["H1", "H2"], False
    out = []
    if text.take(rf"(?:en |de |durante )?(?:la |el )?{first} {half}|en la primera"):
        out.append("H1")
    if text.take(rf"(?:en |de |durante )?(?:la |el )?{second} {half}|en la segunda"):
        out.append("H2")
    if text.take(r"(?:en |de )?(?:la )?prorroga"):
        out += ["ET1", "ET2"]
    return out, False


def _minutes(text: _Text) -> tuple[float | None, float | None] | None:
    if m := text.take(r"(?:entre|del|desde) (?:el |los )?(?:minutos? )?(\d{1,3}) (?:y|al|a|hasta) (?:el )?(?:minuto )?(\d{1,3})"):
        return float(m[1]), float(m[2])
    if m := text.take(r"(?:desde|a partir de|a partir del|despues del) (?:el )?minuto (\d{1,3})"):
        return float(m[1]), None
    if m := text.take(r"(?:hasta|antes del) (?:el )?minuto (\d{1,3})"):
        return None, float(m[1])
    return None


def parse(question: str, vocab: Vocabulary | None = None) -> Parsed:
    vocab = vocab or Vocabulary()
    norm = normalise(question)
    out = Parsed(text=norm)
    text = _Text(norm)

    # 1. Lo que no son filtros de jugadas: para quién es, parte, minutos, ventana.
    if m := text.take(r"(?:para )?(?:(?:ensenar|mostrar|pasar|mandar|dar)\w* )?(?:a|al|con|para) (?:mi |el |nuestro |la )?(entrenador\w*|mister|tecnico|companeros?|equipo tecnico)"):
        out.audience = m[1]
    out.minutes = _minutes(text)
    if m := text.take(rf"(?:en |durante )?(?:los |las )?(?:siguientes |proximos )?{_NUM} segundos(?: siguientes| posteriores| despues(?! de))?"):
        out.window_s = float(_number(m[1]))
    out.periods, versus = _periods(text)

    # «Campo rival» es una zona, no el equipo rival. No hay filtro por mitades: se devuelve como no tenido en cuenta.
    halves = []
    while m := text.take(r"(?:en |desde |hacia )?(?:el |mi |nuestro )?(campo (?:propio|rival|contrario)|(?<=mi )campo|(?<=nuestro )campo)"):
        halves.append(m[1])
    text.rest = re.sub(r"\b(area|porteria|linea|lineas) (rival|rivales|contraria)\b", r"\1", text.rest)

    # 2. De quién. El nombre de un jugador gana al «mi» de «mi equipo».
    for name in sorted(vocab.players, key=len, reverse=True):
        if text.take(rf"(?:(?:de|del|a|al) )?{re.escape(name)}"):
            out.subject, out.player_id = "player", vocab.players[name]
            break
    if out.player_id is None and (m := text.take(r"(?:del |el |al )?(?:dorsal|numero) (\d{1,2})")) and int(m[1]) in vocab.numbers:
        out.subject, out.player_id = "player", vocab.numbers[int(m[1])]
    if out.subject is None:
        own = text.take(r"(?:de |por )?(?:mi equipo|nuestr[oa]s?(?: equipo)?|mis companeros)") \
            or text.take(r"(?:del |el )equipo(?! (?:rival|contrario))") or re.search(rf"\b(?:{_FIRST_PLURAL})\b", text.rest)
        if re.search(rf"\b(?:{_FIRST_PERSON})\b", text.rest):
            out.subject = "me"
        elif own:
            out.subject = "own_team"
        elif text.take(r"(?:de |del |por |en contra )?(?:los |el |la )?(?:equipo )?(?:rival(?:es)?|contrari[oa]s?|adversari[oa]s?|ellos|oponentes?)(?! (?:cerca|encima))"):
            out.subject = "rival"

    # 3. Cuántas y en qué orden. «Mis tres…» o «las tres…» dan un número por sabido; «tres…» lo pide.
    if text.take(r"ultim[oa]s?(?! tercio)"):
        out.order = "last"
    elif text.take(r"primer[oa]s"):
        out.order = "first"
    if m := text.take(rf"(?:(mis|las|los|sus|nuestras|nuestros|estas|esas) )?(?:mejores )?{_NUM}(?! toque)"):
        out.limit, out.presumed = _number(m[2]), bool(m[1]) and out.order is None

    # 4. Etiquetas propias de varias palabras, antes de que sus palabras sueltas se tomen por tipos.
    keywords = [w for w in text.rest.replace("|", " ").split() if w not in STOPWORDS]
    for tag in sorted(vocab.tags, key=len, reverse=True):
        if " " in tag and text.take(re.escape(tag)):
            _add(out.tags, vocab.tags[tag])

    # 5. Intención. «Tras» divide la pregunta: lo de antes es lo que se busca, lo de después es el punto de partida.
    asks_next = text.take(_WHAT_NEXT)
    split = re.search(rf"\b(?:{_AFTER})\b(?! (?:haber )?mirar)", text.rest)
    before = None
    if split:
        before, text.rest = _Text(text.rest[:split.start()]), text.rest[split.end():]
        anchor = _things(text, vocab)
        targets = _things(before, vocab)
        if anchor[0]:
            out.intent = "after"
            out.types, out.outcomes, out.attrs = anchor
            out.then_types = targets[0]
        else:
            out.types, out.outcomes, out.attrs = targets
    else:
        out.types, out.outcomes, out.attrs = _things(text, vocab)
        if asks_next and out.types:
            out.intent = "after"

    leftovers = [t for t in (before, text) if t]
    for name, pattern in INTENTS:
        hit = [t.take_all(pattern) for t in leftovers]
        if any(hit) and out.intent is None:
            out.intent = name
    if out.audience and out.intent in (None, "show"):
        out.intent = "collection"
    if versus and out.intent != "after":
        out.intent = "compare"
    if out.intent == "compare" and not out.periods:
        out.periods = ["H1", "H2"]
    for tag in vocab.tags:  # etiquetas de una palabra que no se hayan entendido como otra cosa
        for t in leftovers:
            if " " not in tag and t.take(re.escape(tag)):
                _add(out.tags, vocab.tags[tag])
    if out.intent is None and (out.types or out.tags):
        out.intent = "show"

    if out.intent and re.search(rf"\b(?:{_CAUSE})\b", norm):
        out.unsupported = "cause"
    elif out.intent and any(re.search(rf"\b(?:{_EXCLUDES})\b", t.rest) for t in leftovers):
        out.unsupported = "exclude"
    out.everything = bool(re.search(r"\b(intervenci|accion|jugada|participaci|evento|etiqueta)", norm))
    out.keywords = [w for w in keywords if not re.fullmatch(_QUESTION_WORDS, w)]
    rest = " ".join(t.rest for t in leftovers).replace("|", " ").split()
    out.unused = [*halves, *(w for w in dict.fromkeys(rest) if w not in STOPWORDS and w not in NUMBERS)]
    return out
