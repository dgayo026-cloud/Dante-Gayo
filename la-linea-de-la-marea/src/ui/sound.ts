// Efectos breves sintetizados al vuelo: no hay ficheros de audio. Si el navegador no deja sonar, no pasa nada.
let ctx: AudioContext | null = null
let enabled = true
export const setSound = (on: boolean): void => { enabled = on }

function audio(): AudioContext | null {
  if (!enabled) return null
  try { ctx ??= new AudioContext(); if (ctx.state === 'suspended') void ctx.resume(); return ctx } catch { return null }
}
function tone(freq: number, to: number, time: number, gain: number, type: OscillatorType = 'sine', delay = 0): void {
  const a = audio()
  if (!a) return
  const t = a.currentTime + delay, o = a.createOscillator(), g = a.createGain()
  o.type = type
  o.frequency.setValueAtTime(freq, t)
  o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + time)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008)
  g.gain.exponentialRampToValueAtTime(0.0001, t + time)
  o.connect(g).connect(a.destination)
  o.start(t)
  o.stop(t + time + 0.02)
}
function hiss(time: number, gain: number, from: number, to: number, delay = 0): void {
  const a = audio()
  if (!a) return
  const t = a.currentTime + delay, n = Math.floor(a.sampleRate * time), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0)
  let last = 0
  for (let i = 0; i < n; i++) { last = last * 0.92 + (Math.random() * 2 - 1) * 0.08; d[i] = last * 6 }
  const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain()
  src.buffer = buf
  f.type = 'bandpass'
  f.frequency.setValueAtTime(from, t)
  f.frequency.exponentialRampToValueAtTime(to, t + time)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(gain, t + time * 0.35)
  g.gain.linearRampToValueAtTime(0.0001, t + time)
  src.connect(f).connect(g).connect(a.destination)
  src.start(t)
}

export const sound = {
  /** Relé: elegir algo. */
  select: () => tone(1500, 900, 0.035, 0.05, 'square'),
  order: () => { tone(620, 620, 0.05, 0.06, 'triangle'); tone(930, 930, 0.07, 0.05, 'triangle', 0.055) },
  undo: () => tone(700, 420, 0.09, 0.05, 'triangle'),
  refuse: () => { tone(170, 150, 0.12, 0.09, 'square'); tone(150, 130, 0.14, 0.07, 'square', 0.11) },
  /** Juntas de los raíles. */
  rails: () => { for (let i = 0; i < 4; i++) { hiss(0.05, 0.22, 500, 260, i * 0.23); hiss(0.05, 0.16, 460, 240, i * 0.23 + 0.075) } },
  gate: () => { tone(95, 38, 0.42, 0.28, 'sawtooth'); hiss(0.35, 0.2, 320, 90) },
  board: () => { tone(880, 880, 0.09, 0.05); tone(1175, 1175, 0.14, 0.05, 'sine', 0.1) },
  safe: () => { tone(660, 660, 0.1, 0.06); tone(880, 880, 0.1, 0.06, 'sine', 0.09); tone(1320, 1320, 0.22, 0.05, 'sine', 0.18) },
  tide: () => hiss(0.95, 0.3, 240, 700),
  alarm: () => { tone(520, 390, 0.2, 0.08, 'triangle'); tone(520, 390, 0.2, 0.08, 'triangle', 0.26) },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.28, 0.06, 'triangle', i * 0.12)),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, f * 0.98, 0.42, 0.07, 'triangle', i * 0.22)),
}
