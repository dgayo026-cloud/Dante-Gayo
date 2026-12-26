"""Un partido sembrado con resultados conocidos para las pruebas de informes y asistente.

Vídeo de `make.match`: la 1ª parte ocupa 60–2760 s y la 2ª 3600–6300 s. Un evento en t=300 es el minuto 4:00 y uno en
t=3900, el 50:00. Todos los nombres son inventados.

    4:00  recepción de espaldas, rival cerca        4:02  pase lateral completado
    9:00  recepción perfilada, rival cerca, miró    9:03  pase adelante y progresivo completado
   14:00  recepción de espaldas, rival encima      14:03  PÉRDIDA peligrosa al girar, en el tercio propio
                                                   14:08  tiro del rival fuera      14:11  recupera Nico Vega
   24:00  recepción sin orientación marcada
   29:00  PÉRDIDA en el tercio medio               29:03  la recupera él mismo
   50:00  recepción de espaldas                    50:02  pase interceptado desde el tercio propio
   60:00  PÉRDIDA sin nada etiquetado después
   presiones del equipo, etiqueta «presión alta»: 16:40, 20:00 y 56:40
   propuesta sin confirmar: recepción de espaldas, 35:00
"""

from __future__ import annotations

from types import SimpleNamespace

from entrelineas import db
from entrelineas.domain import events


def sembrar(conn, make, **match) -> SimpleNamespace:
    s = make.match(title="Prueba A – Prueba B", date="2026-03-07", **match)
    me = make.player(s.project_id, "Pablo Soler", is_me=True, role="midfielder", team_id=s.home["id"])
    mate = make.player(s.project_id, "Nico Vega", role="forward", team_id=s.home["id"])
    rival = make.player(s.project_id, "Rival Diez", team_id=s.away["id"])
    for p, team, number in ((me, s.home, 8), (mate, s.home, 10), (rival, s.away, 9)):
        db.insert(conn, "participations", {"match_id": s.match["id"], "player_id": p["id"], "team_id": team["id"], "number": number, "role": p["role"]})
    db.update(conn, "matches", s.match["id"], {"main_player_id": me["id"]})
    s.me, s.mate, s.rival, s.e = me, mate, rival, {}

    def add(name, type_, t, who, outcome=None, tags=(), **attrs):
        source, at = attrs.pop("source", "manual"), attrs.pop("at", None)
        data = {"type": type_, "t": t, "asset_id": s.asset["id"], "player_id": who["id"] if who else None, "outcome": outcome, "tags": list(tags), "attrs": attrs}
        if who is None:
            data["team_id"] = s.home["id"]
        if at:
            data |= dict(zip(("field_x", "field_y", "field_end_x", "field_end_y"), at, strict=True))
        if source == "auto":
            data |= {"source": "auto", "review_status": "proposed", "confidence": 0.6}
        s.e[name] = events.create(conn, s.match["id"], data)

    add("r1", "reception", 300, me, "success", body="back", pressure="near")
    add("p1", "pass", 302, me, "success", at=(40.0, 34.0, 40.0, 50.0), direction="side")
    add("r2", "reception", 600, me, "success", body="half_turn", pressure="near", scan="yes")
    add("p2", "pass", 603, me, "success", at=(45.0, 34.0, 75.0, 30.0), direction="forward", progressive=True)
    add("r3", "reception", 900, me, "success", body="back", pressure="tight", scan="no")
    add("l1", "loss", 903, me, danger=True, zone="own_third", loss_context="turning")
    add("shot", "shot", 908, rival, "off_target")
    add("rec1", "recovery", 911, mate)
    add("press1", "pressing", 1060, None, tags=["presión alta"], zone="final_third")
    add("press2", "pressing", 1260, None, tags=["presión alta"], zone="final_third")
    add("r4", "reception", 1500, me, "success")
    add("l2", "loss", 1800, me, danger=False, zone="middle_third")
    add("rec2", "recovery", 1803, me)
    add("prop", "reception", 2160, me, "success", body="back", source="auto")
    add("r5", "reception", 3900, me, "success", body="back", pressure="none")
    add("p3", "pass", 3902, me, "intercepted", at=(80.0, 34.0, 60.0, 30.0))  # en la 2ª ataca hacia la izquierda
    add("press3", "pressing", 4300, None, tags=["presión alta"], zone="middle_third")
    add("l3", "loss", 4500, me)
    s.revisar = lambda a=0.0, b=6600.0, families=("*",): db.insert(conn, "review_coverage", {
        "match_id": s.match["id"], "asset_id": s.asset["id"], "scope": "all", "families": list(families), "t_start": a, "t_end": b})
    return s


def refs_rotas(conn, statements) -> list[str]:
    """Frases con cifra sin prueba, o con una prueba que no existe."""
    from entrelineas.metrics.registry import REGISTRY

    tables = {"event": "events", "clip": "clips", "sequence": "sequences", "match": "matches"}
    bad = []
    for s in statements:
        exists = [r["id"] in REGISTRY if r["kind"] == "metric" else db.find(conn, tables[r["kind"]], r["id"]) is not None for r in s["refs"]]
        if (any(c.isdigit() for c in s["text"]) and not exists) or not all(exists):
            bad.append(s["text"])
    return bad
