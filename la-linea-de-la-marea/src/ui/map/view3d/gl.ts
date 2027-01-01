// Lo mínimo de WebGL2 que necesita el plano: programas, mallas y sus búferes.
export type Uniform = number | readonly number[] | Float32Array

export class Program {
  private readonly at = new Map<string, { loc: WebGLUniformLocation; type: number }>()
  readonly id: WebGLProgram
  constructor(private readonly gl: WebGL2RenderingContext, vertex: string, fragment: string, attributes: readonly string[]) {
    const make = (type: number, source: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, `#version 300 es\nprecision highp float;\nprecision highp int;\n${source}`)
      gl.compileShader(s)
      return s
    }
    const v = make(gl.VERTEX_SHADER, vertex), f = make(gl.FRAGMENT_SHADER, fragment)
    this.id = gl.createProgram()!
    gl.attachShader(this.id, v)
    gl.attachShader(this.id, f)
    attributes.forEach((name, i) => gl.bindAttribLocation(this.id, i, name))
    gl.linkProgram(this.id)
    // Preguntar por cada sombreador es lento: solo se mira si el conjunto ha fallado.
    if (!gl.getProgramParameter(this.id, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`WebGL: ${gl.getShaderInfoLog(v) || gl.getShaderInfoLog(f) || gl.getProgramInfoLog(this.id)}`)
    gl.deleteShader(v)
    gl.deleteShader(f)
    const n = (gl.getProgramParameter(this.id, gl.ACTIVE_UNIFORMS) as number | null) ?? 0
    for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(this.id, i)!, loc = gl.getUniformLocation(this.id, u.name); if (loc) this.at.set(u.name.replace('[0]', ''), { loc, type: u.type }) }
  }
  use(values: Record<string, Uniform>): this {
    const gl = this.gl
    gl.useProgram(this.id)
    for (const [name, v] of Object.entries(values)) {
      const u = this.at.get(name)
      if (!u) continue
      if (typeof v === 'number') gl.uniform1f(u.loc, v)
      else if (u.type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.loc, false, v)
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.loc, v)
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.loc, v)
      else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.loc, v)
      else gl.uniform1fv(u.loc, v)
    }
    return this
  }
}

/** Atributos entrelazados en un búfer. `divisor` 1 si van por copia y no por vértice. */
export interface Feed { sizes: readonly number[]; data: Float32Array; divisor?: 0 | 1 }

export class Mesh {
  readonly vao: WebGLVertexArrayObject
  private readonly buffers: { id: WebGLBuffer; room: number }[] = []
  constructor(private readonly gl: WebGL2RenderingContext, feeds: readonly Feed[], index?: WebGLBuffer) {
    this.vao = gl.createVertexArray()!
    gl.bindVertexArray(this.vao)
    let slot = 0
    for (const f of feeds) {
      const id = gl.createBuffer()!, stride = f.sizes.reduce((a, b) => a + b, 0) * 4
      gl.bindBuffer(gl.ARRAY_BUFFER, id)
      gl.bufferData(gl.ARRAY_BUFFER, f.data, f.data.length ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW)
      this.buffers.push({ id, room: f.data.length })
      let offset = 0
      for (const size of f.sizes) {
        gl.enableVertexAttribArray(slot)
        gl.vertexAttribPointer(slot, size, gl.FLOAT, false, stride, offset)
        if (f.divisor) gl.vertexAttribDivisor(slot, f.divisor)
        offset += size * 4
        slot++
      }
    }
    if (index) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index)
    gl.bindVertexArray(null)
  }
  /** Cambia el contenido de un búfer. Solo pide memoria nueva si no cabe. */
  fill(which: number, data: Float32Array): void {
    const gl = this.gl, b = this.buffers[which]!
    gl.bindBuffer(gl.ARRAY_BUFFER, b.id)
    if (data.length > b.room) { b.room = Math.ceil(data.length * 1.5); gl.bufferData(gl.ARRAY_BUFFER, b.room * 4, gl.DYNAMIC_DRAW) }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data)
  }
}

/** Índices para dibujar `n` cuadriláteros de cuatro vértices seguidos. */
export function quadIndex(gl: WebGL2RenderingContext, n: number): WebGLBuffer {
  const out = new Uint32Array(n * 6)
  for (let i = 0; i < n; i++) out.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6)
  return elements(gl, out)
}
export function elements(gl: WebGL2RenderingContext, data: Uint32Array): WebGLBuffer {
  const id = gl.createBuffer()!
  gl.bindVertexArray(null)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, id)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data, gl.STATIC_DRAW)
  return id
}
