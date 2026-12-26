"""Dibuja la simulación como la vería un móvil desde la grada, con cajas y homografías verdaderas por fotograma."""

from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np

from .world import World

PLAYER_H = 1.80


@dataclass
class Camera:
    """Cámara estenopeica en la banda y = width, mirando al campo. pan='ball' sigue el balón con retardo."""

    width_px: int = 1280
    height_px: int = 720
    behind_m: float = 20.0
    height_m: float = 13.0
    x_m: float | None = None      # por defecto, centro del campo
    pan: str = "ball"             # ball|fixed
    hfov_deg: float = 52.0
    zoom_swing: float = 0.12      # variación lenta del zoom
    lag_s: float = 0.9
    shake_px: float = 0.0         # temblor de mano
    seed: int = 3


@dataclass
class Style:
    home: tuple[int, int, int] = (40, 60, 205)       # BGR
    away: tuple[int, int, int] = (225, 225, 225)
    home_shorts: tuple[int, int, int] = (60, 30, 30)
    away_shorts: tuple[int, int, int] = (150, 60, 20)
    keepers: tuple[tuple[int, int, int], tuple[int, int, int]] = ((40, 190, 240), (190, 90, 190))
    referee: tuple[int, int, int] = (25, 25, 25)
    grass: tuple[int, int, int] = (58, 122, 74)
    brightness: float = 1.0       # <1 nocturno
    noise: float = 2.0
    ball_radius_m: float = 0.15   # algo mayor que el real (0.11) para que ocupe píxeles a 720p
    ball_visible: bool = True


@dataclass
class FrameTruth:
    t: float
    h_field_to_img: np.ndarray                 # 3x3, metros -> imagen normalizada 0..1
    boxes: np.ndarray                          # (m, 4) x, y, w, h normalizados
    ids: np.ndarray                            # índice global de jugador; 2n = árbitro
    visible: np.ndarray                        # fracción no tapada y dentro de cuadro, 0..1
    ball: tuple[float, float, float, float] | None
    ball_visible: bool
    field: np.ndarray = field(default_factory=lambda: np.zeros((0, 2)))


class Renderer:
    def __init__(self, world: World, cam: Camera | None = None, style: Style | None = None):
        self.w, self.cam, self.style = world, cam or Camera(), style or Style()
        self.rng = np.random.default_rng(self.cam.seed)
        self._texture()
        self._smooth_pan()
        shape = (self.cam.height_px, self.cam.width_px)
        self._grain = [cv2.cvtColor(np.clip(self.rng.normal(128, max(self.style.noise, .01), shape), 0, 255).astype(np.uint8), cv2.COLOR_GRAY2BGR) for _ in range(5)]
        self._n = 0

    # ── Cámara ──
    def _smooth_pan(self) -> None:
        bx = self.w.ball[:, 0]
        cx = self.cam.x_m if self.cam.x_m is not None else self.w.length / 2
        if self.cam.pan == "fixed":
            self.pan_x = np.full(len(bx), cx)
        else:
            a = 1 / (self.cam.lag_s * 50)
            out, v = np.empty(len(bx)), bx[0]
            for i, b in enumerate(bx):
                v += (b - v) * a
                out[i] = v
            kernel = np.ones(25) / 25
            self.pan_x = np.convolve(np.pad(out, 12, mode="edge"), kernel, mode="valid")

    def matrix(self, t: float) -> np.ndarray:
        """P 3x4 de mundo (x, y, z del campo) a píxeles."""
        c, w = self.cam, self.w
        cx = c.x_m if c.x_m is not None else w.length / 2
        eye = np.array([cx, w.width + c.behind_m, c.height_m])
        look = np.array([np.interp(t * 50, np.arange(len(self.pan_x)), self.pan_x), w.width * .64, 0.0])
        fwd = (look - eye) / np.linalg.norm(look - eye)
        right = np.cross(np.array([0, 0, 1.0]), fwd)  # el sistema (x, y hacia cámara, z arriba) es zurdo
        right /= np.linalg.norm(right)
        if right[0] < 0:
            right = -right
        down = np.cross(right, fwd)
        down = -down if down[2] > 0 else down
        f = c.width_px / 2 / np.tan(np.radians(c.hfov_deg) / 2) * (1 + c.zoom_swing * np.sin(t * .23))
        jx = jy = 0.0
        if c.shake_px:
            jx = c.shake_px * (np.sin(t * 9.1) + .6 * np.sin(t * 17.3 + 1))
            jy = c.shake_px * (np.sin(t * 7.7 + 2) + .6 * np.sin(t * 15.1))
        k = np.array([[f, 0, c.width_px / 2 + jx], [0, f, c.height_px / 2 + jy], [0, 0, 1]])
        r = np.stack([right, down, fwd])
        return k @ np.c_[r, -r @ eye]

    # ── Campo ──
    def _texture(self) -> None:
        s, m = 12, 6.0  # px por metro y margen
        self.s, self.m = s, m
        L, W = self.w.length, self.w.width
        img = np.zeros((int((W + 2 * m) * s), int((L + 2 * m) * s), 3), np.uint8)
        img[:] = self.style.grass
        for i in range(int(L // 5) + 3):
            if i % 2:
                x0 = int((i * 5) * s)
                img[:, x0:x0 + 5 * s] = np.array(self.style.grass) * .90
        grain = self.rng.normal(0, 5, img.shape[:2])
        img = np.clip(img + cv2.GaussianBlur(grain, (0, 0), 2)[..., None] * 3, 0, 255).astype(np.uint8)
        white, th = (225, 235, 230), 2

        def p(x: float, y: float) -> tuple[int, int]:
            return round((x + m) * s), round((y + m) * s)

        cv2.rectangle(img, p(0, 0), p(L, W), white, th)
        cv2.line(img, p(L / 2, 0), p(L / 2, W), white, th)
        r = 9.15 if L > 80 else 6
        cv2.circle(img, p(L / 2, W / 2), round(r * s), white, th)
        cv2.circle(img, p(L / 2, W / 2), 4, white, -1)
        ad, aw, gd, gw, pk = (16.5, 40.32, 5.5, 18.32, 11) if L > 80 else (13, 26, 4.5, 15, 9)
        for side in (0, 1):
            fx = (lambda d: d) if side == 0 else (lambda d: L - d)
            cv2.rectangle(img, p(fx(0), (W - aw) / 2), p(fx(ad), (W + aw) / 2), white, th)
            cv2.rectangle(img, p(fx(0), (W - gw) / 2), p(fx(gd), (W + gw) / 2), white, th)
            cv2.circle(img, p(fx(pk), W / 2), 3, white, -1)
            cv2.rectangle(img, p(fx(0), W / 2 - 3.66), p(fx(-1.6), W / 2 + 3.66), (245, 245, 245), 3)
        self.texture = img
        self.tex_to_field = np.array([[1 / s, 0, -m], [0, 1 / s, -m], [0, 0, 1]])

    # ── Figura ──
    @staticmethod
    def _limb(img: np.ndarray, a: tuple[float, float], b: tuple[float, float], color, th: float) -> None:
        cv2.line(img, (round(a[0] * 8), round(a[1] * 8)), (round(b[0] * 8), round(b[1] * 8)), color, max(1, round(th)), cv2.LINE_AA, 3)

    def _figure(self, img: np.ndarray, foot: np.ndarray, h: float, shirt, shorts, phase: float, speed: float, facing: float) -> None:
        x, y = foot
        stride = min(1.0, speed / 5) * .20 * h
        skin = (120, 160, 205)
        hip, sh, head = (x, y - .50 * h), (x + .02 * h * facing, y - .80 * h), (x + .03 * h * facing, y - .92 * h)
        s = np.sin(phase)
        self._limb(img, (x - .09 * h, y), (x + .09 * h, y + .01 * h), (30, 70, 42), .05 * h)
        for sgn in (1, -1):
            knee = (hip[0] + sgn * s * stride * .6 + .03 * h * facing, y - .26 * h)
            ankle = (x + sgn * s * stride - (.05 * h * facing if sgn * s < 0 else 0), y - .02 * h)
            self._limb(img, hip, knee, shorts, .11 * h)
            self._limb(img, knee, ankle, shirt if h > 26 else skin, .07 * h)
        for sgn in (1, -1):
            self._limb(img, sh, (sh[0] - sgn * s * .13 * h + .03 * h * facing, y - .54 * h), skin if h > 30 else shirt, .06 * h)
        self._limb(img, hip, sh, shirt, .21 * h)
        cv2.circle(img, (round(head[0] * 8), round(head[1] * 8)), max(8, round(.07 * h * 8)), skin, -1, cv2.LINE_AA, 3)

    def frame(self, t: float) -> tuple[np.ndarray, FrameTruth]:
        c, w, st, n = self.cam, self.w, self.style, self.w.n
        P = self.matrix(t)
        h_field = P[:, [0, 1, 3]]
        img = np.zeros((c.height_px, c.width_px, 3), np.uint8)
        img[:] = (96, 88, 84)
        horizon = P @ np.array([w.length / 2, -14, 0, 1])
        hy = int(np.clip(horizon[1] / horizon[2], 0, c.height_px))
        img[:hy] = (120, 112, 106)
        img[max(0, hy - 26):hy] = (74, 66, 62)
        cv2.warpPerspective(self.texture, h_field @ self.tex_to_field, (c.width_px, c.height_px), dst=img, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_TRANSPARENT)

        pts, ball, in_play = w.at(t)
        before, _, _ = w.at(max(0, t - .1))
        vel = (pts - before) / min(max(t, .02), .1)
        feet = np.c_[pts, np.zeros(len(pts)), np.ones(len(pts))] @ P.T
        heads = np.c_[pts, np.full(len(pts), PLAYER_H), np.ones(len(pts))] @ P.T
        ok = feet[:, 2] > 1
        feet_px, heads_px = feet[:, :2] / feet[:, 2:], heads[:, :2] / heads[:, 2:]
        hs = np.linalg.norm(feet_px - heads_px, axis=1)
        order = np.argsort(pts[:, 1])  # de lejos a cerca
        boxes, ids, vis, fld = [], [], [], []
        owner = np.full((c.height_px, c.width_px), -1, np.int16)
        ball_px, ball_drawn = None, False
        if ball[2] >= 0:
            q = P @ np.array([*ball, 1])
            ground, above = P @ np.array([ball[0], ball[1], 0, 1]), P @ np.array([ball[0], ball[1], PLAYER_H, 1])
            scale = np.linalg.norm(above[:2] / above[2] - ground[:2] / ground[2]) / PLAYER_H  # px por metro
            br = max(1.0, st.ball_radius_m * scale)
            ball_px = (q[0] / q[2], q[1] / q[2], br)

        def draw_ball() -> None:
            if ball_px and st.ball_visible:
                cv2.circle(img, (round(ball_px[0] * 8), round(ball_px[1] * 8)), round(ball_px[2] * 8), (250, 250, 250), -1, cv2.LINE_AA, 3)

        for i in order:
            if not ball_drawn and pts[i, 1] > ball[1]:
                draw_ball()
                ball_drawn = True
            if not ok[i]:
                continue
            x, y, h = *feet_px[i], hs[i]
            if x < -h or x > c.width_px + h or y < 0 or y - h > c.height_px:
                continue
            speed = float(np.linalg.norm(vel[i]))
            if i == 2 * n:
                shirt, shorts = st.referee, st.referee
            elif i in (0, n):
                shirt = st.keepers[0 if i == 0 else 1]
                shorts = shirt
            else:
                shirt, shorts = (st.home, st.home_shorts) if i < n else (st.away, st.away_shorts)
            self._figure(img, feet_px[i], h, shirt, shorts, t * (5 + speed * 1.6) + i, speed, 1 if vel[i, 0] >= 0 else -1)
            bw = h * (.34 + .16 * min(1, speed / 5))
            x0, y0, x1, y1 = x - bw / 2, y - h, x + bw / 2, y + h * .02
            cx0, cy0, cx1, cy1 = max(0, x0), max(0, y0), min(c.width_px, x1), min(c.height_px, y1)
            if cx1 - cx0 < 2 or cy1 - cy0 < 4:
                continue
            owner[int(cy0):int(np.ceil(cy1)), int(cx0):int(np.ceil(cx1))] = i
            boxes.append((cx0 / c.width_px, cy0 / c.height_px, (cx1 - cx0) / c.width_px, (cy1 - cy0) / c.height_px))
            ids.append(i)
            vis.append(((cx1 - cx0) * (cy1 - cy0)) / ((x1 - x0) * (y1 - y0)))
            fld.append(pts[i])
        if not ball_drawn:
            draw_ball()
        for j, i in enumerate(ids):  # fracción no tapada por jugadores más cercanos
            bx, by, bw_, bh = boxes[j]
            region = owner[int(by * c.height_px):int(np.ceil((by + bh) * c.height_px)), int(bx * c.width_px):int(np.ceil((bx + bw_) * c.width_px))]
            vis[j] *= float((region == i).mean()) if region.size else 0.0
        if st.brightness != 1:
            img = np.clip(img.astype(np.float32) * st.brightness, 0, 255).astype(np.uint8)
        if st.noise:
            self._n += 1
            img = cv2.addWeighted(img, 1, self._grain[self._n % 5], 1, -128)
        ball_box = None
        if ball_px and -5 < ball_px[0] < c.width_px + 5 and -5 < ball_px[1] < c.height_px + 5:
            bx, by, br = ball_px
            ball_box = ((bx - br) / c.width_px, (by - br) / c.height_px, 2 * br / c.width_px, 2 * br / c.height_px)
        norm = np.diag([1 / c.width_px, 1 / c.height_px, 1.0])
        h_norm = norm @ h_field
        return img, FrameTruth(t, h_norm / h_norm[2, 2], np.array(boxes, float).reshape(-1, 4), np.array(ids, int), np.array(vis, float),
                               ball_box, bool(ball_box and in_play and st.ball_visible), np.array(fld, float).reshape(-1, 2))
