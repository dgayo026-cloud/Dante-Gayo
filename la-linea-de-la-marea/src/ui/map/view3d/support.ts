// Qué puede hacer este navegador con el plano en 3D. Preguntarlo cuesta crear un lienzo: basta con una vez.
let known: { able: boolean; soft: boolean } | null = null
function ask() {
  if (known) return known
  known = { able: false, soft: false }
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (gl) {
      let name = String(gl.getParameter(gl.RENDERER))
      const more = /webkit/i.test(name) ? gl.getExtension('WEBGL_debug_renderer_info') : null
      if (more) name = String(gl.getParameter(more.UNMASKED_RENDERER_WEBGL))
      known = { able: true, soft: /swiftshader|llvmpipe|softpipe|basic render|software/i.test(name) }
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  } catch { /* sin 3D */ }
  return known
}
export const canDo3d = (): boolean => ask().able
/** No hay tarjeta gráfica y dibuja el procesador: se quitan los adornos y se baja la definición al moverse. */
export const isSoft = (): boolean => ask().soft
