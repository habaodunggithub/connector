// What an old tape makes of a drawing: full of light, soft, in short streaks, its colours a little apart. The pictures of the
// ASCII theme went through the same steps once; the model of the network goes through them each time it moves.
export const MARGIN = 16  // room for the light round the drawing

/** A generator that gives the same row every time. */
function dice(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Marble: light and dark patches of several sizes, on a square that repeats. UNIT dots of it go to one unit of the model. */
const SIDE = 256
export const UNIT = 64
function marble() {
  const c = document.createElement('canvas').getContext('2d')
  c.canvas.width = c.canvas.height = SIDE
  const image = c.createImageData(SIDE, SIDE)
  const rnd = dice(7)
  const sum = new Float32Array(SIDE * SIDE)
  for (const [cells, part] of [[8, .3], [18, .3], [43, .25], [96, .15]]) {
    const knots = Float32Array.from({ length: cells * cells }, rnd)
    const ease = t => t * t * (3 - 2 * t)
    for (let y = 0, i = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++, i++) {
      const [u, v] = [x / SIDE * cells, y / SIDE * cells]
      const [a, b] = [u | 0, v | 0]
      const at = (p, q) => knots[(b + q) % cells * cells + (a + p) % cells]
      const [s, t] = [ease(u - a), ease(v - b)]
      sum[i] += part * ((at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t)
    }
  }
  sum.forEach((v, i) => {
    const k = Math.max(-1, Math.min(1, (v - .5) * 5.5))
    image.data.set(k > 0 ? [255, 255, 255, k * 110] : [0, 0, 0, -k * 150], i * 4)
  })
  c.putImageData(image, 0, 0)
  return c.createPattern(c.canvas, 'repeat')
}
let stone

/** Draws plain SVG shapes on a canvas. Text and what is not a shape stay out. */
function trace(c, node, alpha) {
  const own = alpha * (node.getAttribute('opacity') ?? 1)
  if (own <= 0) return
  if (node.tagName === 'g') {
    for (const child of node.children) trace(c, child, own)
    return
  }
  const get = name => node.getAttribute(name)
  let path
  if (node.tagName === 'circle') {
    path = new Path2D()
    path.arc(get('cx'), get('cy'), get('r'), 0, 7)
  } else if (get('points')) path = new Path2D('M' + get('points') + (node.tagName === 'polygon' ? 'Z' : ''))
  else return
  c.globalAlpha = own
  if (get('fill') !== 'none') {
    c.fillStyle = get('fill')
    c.fill(path)
    // The light comes from the upper left, so no side is one flat grey.
    if (get('data-from')) {
      const [x, y, u, v] = get('data-from').split(' ')
      const fall = c.createLinearGradient(x, y, u, v)
      fall.addColorStop(0, '#ffffff4d')
      fall.addColorStop(.45, '#ffffff00')
      fall.addColorStop(.46, '#00000000')
      fall.addColorStop(1, '#00000094')
      c.fillStyle = fall
      c.fill(path)
      // The marble lies in the plane of the side, so it turns with it.
      stone ||= marble()
      stone.setTransform(new DOMMatrix(get('data-plane').split(' ').map(Number)))
      c.fillStyle = stone
      c.fill(path)
    }
  }
  if (get('stroke') && get('stroke') !== 'none') {
    c.strokeStyle = get('stroke')
    c.lineWidth = get('stroke-width') || 1
    c.lineCap = get('stroke-linecap') || 'butt'
    c.lineJoin = 'round'
    c.setLineDash(get('stroke-dasharray')?.split(' ').map(Number) || [])
    c.stroke(path)
  }
}

/* First the drawing goes onto the tape, one point of the tape after the other. Contrast: what is bright burns out, what is dark is
   lost. Every row is made of short streaks that hold a point for a moment and are a little too light or too dark, most in between. */
const RECORD = `#version 300 es
precision highp float;
uniform sampler2D plate, faults;
uniform vec2 points;
out vec4 mark;
float light(float x) {
  float v = clamp((texture(plate, vec2(x, points.y - gl_FragCoord.y) / points).r - .04) / .86, 0., 1.);
  return v * v * (3. - 2. * v) * .75 + v * .25;
}
void main() {
  vec4 fault = texelFetch(faults, ivec2(gl_FragCoord.x, points.y - gl_FragCoord.y) % 512, 0);
  float own = light(gl_FragCoord.x);
  float held = mix(own, light(gl_FragCoord.x - floor(fault.a * 255. + .5)), .55);
  float gain = .4 + 1.2 * fault.r;
  mark = vec4(held * 1.18 * (gain + (1. - gain) * own * own) / 2., fault.g, fault.b, 1);
}`
/* The light round what is bright, on a coarse grid, for it is soft anyway. The smaller copies of a texture are its blurs. */
const COARSE = 4
const GLOW = `#version 300 es
precision highp float;
uniform sampler2D tape;
uniform vec2 points, size;
out vec4 light;
float spread(vec2 at, float far, float level) {
  float sum = 0., all = 0.;
  for (int i = 0; i < 14; i++) {
    float r = sqrt((float(i) + .5) / 14.), a = float(i) * 2.39996, k = exp(-2. * r * r);
    sum += k * textureLod(tape, (at + r * far * vec2(cos(a), sin(a))) / points, level).r * 2.;
    all += k;
  }
  return sum / all;
}
void main() {
  vec2 share = gl_FragCoord.xy / size, at = share * points;
  light = vec4(.85 * (1. - exp(-1.9 * (textureLod(tape, share, 2.).r * .4 + spread(at, 20., 3.) * .46 + spread(at, 52., 4.6) * .66))));
}`
/* Then the tape is played: soft, in rows, with that light over it. */
const PLAY = `#version 300 es
precision highp float;
uniform sampler2D tape, glow;
uniform vec2 points, size;
uniform float margin;
out vec4 color;
float soft(vec2 at) { return min(1., (textureLod(tape, (at + vec2(-.35, .4)) / points, 0.).r + textureLod(tape, (at + vec2(.35, -.4)) / points, 0.).r)); }
void main() {
  vec2 share = gl_FragCoord.xy / size, at = share * points;
  vec2 edge = min(gl_FragCoord.xy, size - gl_FragCoord.xy);
  float rim = clamp(min(edge.x, edge.y) / margin, 0., 1.);
  float glare = texture(glow, share).r * rim;
  vec2 fault = textureLod(tape, share, 0.).gb;
  float dark = 1. - glare * (.8 + .4 * fault.y) * min(1., glare / .09);
  float row = .87 + .13 * cos(at.y * 6.28318 / 3.), m = soft(at);
  vec3 c = 1. - (1. - vec3(soft(at - vec2(1, 0)), m, soft(at + vec2(1, 0))) * row) * dark;
  // Between light and dark the colours come apart, to green and to violet. What is brightest stays white.
  float t = (fault.x - .5) * min(1., m * 2.2) * (1. - m * m * .75);
  c *= t > 0. ? vec3(1. - .75 * t, 1, 1. - .5 * t) : vec3(1. + .1 * t, 1. + 1.05 * t, 1);
  c *= vec3(.8 + .185 * m, .9 + .1 * m, 1);
  color = vec4(c, max(c.r, max(c.g, c.b)));
}`

/** `again` draws the picture once more after the graphics chip has lost it. */
export function createTape(again) {
  const canvas = document.createElement('canvas')
  const plate = document.createElement('canvas').getContext('2d')
  let gl, record, light, play, reel, last

  function thread() {
    const program = code => {
      const made = gl.createProgram()
      for (const [type, text] of [[gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID % 2, gl_VertexID / 2) * 4. - 1., 0, 1); }'], [gl.FRAGMENT_SHADER, code]]) {
        const shader = gl.createShader(type)
        gl.shaderSource(shader, text)
        gl.compileShader(shader)
        gl.attachShader(made, shader)
      }
      gl.linkProgram(made)
      if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made))
      const places = {}
      return { made, at: name => places[name] ??= gl.getUniformLocation(made, name) }
    }
    const texture = (unit, near, far, wrap) => {
      const made = gl.createTexture()
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, made)
      for (const [key, value] of [[gl.TEXTURE_MAG_FILTER, near], [gl.TEXTURE_MIN_FILTER, far], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, key, value)
      return made
    }
    record = program(RECORD)
    light = program(GLOW)
    play = program(PLAY)
    texture(0, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE)
    // The faults of the tape stay where they are while the picture moves under them.
    texture(1, gl.NEAREST, gl.NEAREST, gl.REPEAT)
    const rnd = dice(41)
    const faults = new Uint8Array(512 * 512 * 4)
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512;) {
      const [n, gain, t] = [1 + Math.floor(rnd() ** 2 * 5), rnd() * 255, rnd()]
      for (let i = 0; i < n && x < 512; i++, x++) faults.set([gain, t < .36 ? 255 : t < .62 ? 0 : 128, rnd() * 255, i], (y * 512 + x) * 4)
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 512, 512, 0, gl.RGBA, gl.UNSIGNED_BYTE, faults)
    // Two that are drawn on: the tape in unit 2 and the light in unit 3
    reel = [[2, gl.LINEAR_MIPMAP_LINEAR], [3, gl.LINEAR]].map(([unit, far]) => ({ unit, image: texture(unit, gl.LINEAR, far, gl.CLAMP_TO_EDGE), frame: gl.createFramebuffer() }))
    last = ''
  }

  function start() {
    try {
      gl = canvas.getContext('webgl2', { antialias: false, depth: false })
      if (gl) thread()
    } catch (error) {
      console.error(error)
      gl = null
    }
    gl ||= null
  }
  canvas.addEventListener('webglcontextlost', event => event.preventDefault())
  canvas.addEventListener('webglcontextrestored', () => {
    start()
    again()
  })

  /** `shapes` is a group of SVG in a drawing of width x height, `point` the size of one point of the tape. False when this computer cannot. */
  function show(shapes, width, height, point) {
    if (gl === undefined) start()
    if (!gl) return false
    if (gl.isContextLost()) return true
    const [w, h] = [width + 2 * MARGIN, height + 2 * MARGIN]
    const density = Math.min(2, Math.max(1, devicePixelRatio))
    const size = [w, h].map(v => Math.round(v * density))
    const points = [w, h].map(v => Math.round(v / point))
    const coarse = points.map(v => Math.ceil(v / COARSE))
    if (last !== [size, points].join()) {
      last = [size, points].join()
      ;[canvas.width, canvas.height] = size
      canvas.style.width = w + 'px'
      canvas.style.height = h + 'px'
      ;[plate.canvas.width, plate.canvas.height] = points
      reel.forEach(({ unit, image, frame }, i) => {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ...(i ? coarse : points), 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, image, 0)
      })
    }
    plate.setTransform(1, 0, 0, 1, 0, 0)
    plate.globalAlpha = 1
    plate.fillStyle = '#000'
    plate.fillRect(0, 0, ...points)
    plate.setTransform(points[0] / w, 0, 0, points[1] / h, MARGIN * points[0] / w, MARGIN * points[1] / h)
    for (const shape of shapes.children) trace(plate, shape, 1)

    const run = ({ made, at }, frame, area, units) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
      gl.viewport(0, 0, ...area)
      gl.useProgram(made)
      for (const [name, unit] of Object.entries(units)) gl.uniform1i(at(name), unit)
      gl.uniform2f(at('points'), ...points)
      gl.uniform2f(at('size'), ...area)
      gl.uniform1f(at('margin'), MARGIN * density)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, plate.canvas)
    run(record, reel[0].frame, points, { plate: 0, faults: 1 })
    gl.activeTexture(gl.TEXTURE2)
    gl.generateMipmap(gl.TEXTURE_2D)
    run(light, reel[1].frame, coarse, { tape: 2 })
    run(play, null, size, { tape: 2, glow: 3 })
    return true
  }
  return { canvas, show }
}
