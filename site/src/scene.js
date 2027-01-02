import {
  AmbientLight, Box3, BoxGeometry, CatmullRomCurve3, Color, CubicBezierCurve3, CurvePath, DirectionalLight,
  Group, InstancedMesh, LineCurve3, Mesh, MeshStandardMaterial, Object3D,
  PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, ShadowMaterial, TorusGeometry, TubeGeometry, Vector3, WebGLRenderer
} from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

export const COPIES = 4
export const SLAB_MB = 128
const MOST_SLABS = 14
const SLAB = 0.17
const PITCH = 0.215
const PLATE_TOP = 0.14
const SPACING = 2.15
const PANE_X = -5.7
const ROAD = 0.47
const GATE_X = -1.35
const PORT = new Vector3(-2.45, ROAD + 0.06, 0)
const OUT_X = -0.35
const PROCESS_X = 3.05
const CACHE_X = 4.75
const HOST_X = 1.85
const PLATE_X = 3.85
const PLATE_WIDE = 3.9
const MOST_PACKETS = 24
const AZIMUTH = 0.56
const ELEVATION = 0.6
const FOV = 22

const at = (x, y, z) => new Vector3(x, y, z)
export const laneOf = (copy) => (copy - (COPIES - 1) / 2) * SPACING
export const topOf = (memory) => PLATE_TOP + (memory / SLAB_MB) * PITCH

export const anchors = {
  pane: (copy) => at(PANE_X, 1.24, laneOf(copy)),
  port: () => at(PORT.x - 0.1, 1.08, 0),
  out: (copy) => at(OUT_X + 0.25, 0.62, laneOf(copy)),
  process: (copy, memory) => at(PROCESS_X, topOf(Math.max(memory, 60)) + 0.12, laneOf(copy)),
  host: (memory) => at(HOST_X, topOf(Math.max(memory, 60)) + 0.12, 0),
  files: (copy) => at(CACHE_X + 0.1, 0.5, laneOf(copy)),
  folder: (copy) => at(CACHE_X + 0.1, 0, laneOf(copy) + 0.92)
}

export const bounds = {
  pane: (copy) => [-0.75, 0.75].flatMap((x) => [0, 1.3].map((y) => at(PANE_X + x, y, laneOf(copy) - x))),
  plate: (copy) => [-1.95, 1.95].flatMap((x) => [-0.86, 0.86].map((z) => at(PLATE_X + x, 0, laneOf(copy) + z))),
  process: (copy, memory) => [-0.65, 0.65].flatMap((x) => [-0.62, 0.62].map((z) => at(PROCESS_X + x, topOf(memory), laneOf(copy) + z))),
  host: (memory) => [-0.65, 0.65].flatMap((x) => [-0.62, 0.62].map((z) => at(HOST_X + x, topOf(memory), z))),
  gate: () => [-1, 1].flatMap((x) => [-3.95, 3.95].map((z) => at(GATE_X + x, 0, z)))
}

const routes = Array.from({ length: COPIES }, (_, copy) => {
  const z = laneOf(copy)
  const near = new CubicBezierCurve3(at(PANE_X + 0.25, 0.8, z), at(-4.2, 0.8, z), at(-3.8, ROAD, 0), PORT)
  const inside = new CurvePath()
  inside.add(new LineCurve3(PORT, at(GATE_X, ROAD, 0)))
  inside.add(new LineCurve3(at(GATE_X, ROAD, 0), at(GATE_X, ROAD, z + 0.0001)))
  inside.add(new LineCurve3(at(GATE_X, ROAD, z), at(OUT_X, ROAD, z)))
  const far = new LineCurve3(at(OUT_X, ROAD, z), at(PROCESS_X - 0.66, ROAD, z))
  const direct = new CubicBezierCurve3(at(PANE_X + 0.25, 0.8, z), at(-4, 0.8, z), at(-1, ROAD, z), at(PROCESS_X - 0.66, ROAD, z))
  const serve = new CubicBezierCurve3(at(OUT_X, ROAD, z), at(OUT_X + 0.9, ROAD, z), at(HOST_X - 1.5, ROAD, 0), at(HOST_X - 0.66, ROAD, 0))
  const files = new CubicBezierCurve3(at(CACHE_X - 0.38, 0.34, z), at(CACHE_X - 1.2, 0.34, z), at(HOST_X + 1.7, ROAD, 0), at(HOST_X + 0.66, ROAD, 0))
  return { near, inside, far, serve, files, direct }
})

const GATE_IN = 0.42
const GATE_OUT = 0.62

const pointOn = ({ copy, at: t, shared, file }) => {
  const route = routes[copy]
  const p = Math.min(1, Math.max(0, t))
  if (file) return route.files.getPointAt(p)
  if (p <= GATE_IN) return route.near.getPointAt(p / GATE_IN)
  if (p <= GATE_OUT) return route.inside.getPointAt((p - GATE_IN) / (GATE_OUT - GATE_IN))
  return (shared ? route.serve : route.far).getPointAt((p - GATE_OUT) / (1 - GATE_OUT))
}

const readColors = () => {
  const style = getComputedStyle(document.documentElement)
  return (name) => new Color(style.getPropertyValue(`--${name}`).trim())
}

export const createScene = (canvas, shots, areaOf) => {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 1, 200)
  const ambient = new AmbientLight('#ffffff', 1.75)
  const sun = new DirectionalLight('#ffffff', 1.85)
  sun.position.set(-5, 13, 7)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.radius = 5
  Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 9, bottom: -9, near: 1, far: 40 })
  scene.add(ambient, sun)

  const paints = {
    plate: new MeshStandardMaterial({ roughness: 0.85 }),
    slab: new MeshStandardMaterial({ roughness: 0.6 }),
    gate: new MeshStandardMaterial({ roughness: 0.55 }),
    trace: new MeshStandardMaterial({ roughness: 0.7 }),
    pane: new MeshStandardMaterial({ roughness: 0.8, emissiveIntensity: 0.34 }),
    cache: new MeshStandardMaterial({ roughness: 0.7 }),
    packet: new MeshStandardMaterial({ roughness: 0.5, emissiveIntensity: 0.35 })
  }
  const shade = new ShadowMaterial({ opacity: 0.16 })
  const floor = new Mesh(new PlaneGeometry(80, 80), shade)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  const box = (w, h, d, paint, radius = 0.05) => {
    const one = new Mesh(new RoundedBoxGeometry(w, h, d, 3, radius), paint)
    one.castShadow = true
    one.receiveShadow = true
    return one
  }

  const gate = new Group()
  const base = box(2, 0.34, 7.9, paints.gate, 0.07)
  base.position.set(GATE_X, 0.17, 0)
  gate.add(base)
  const trace = (w, d, x, z) => {
    const one = new Mesh(new BoxGeometry(w, 0.02, d), paints.trace)
    one.position.set(x, 0.345, z)
    gate.add(one)
  }
  trace(1.02, 0.07, GATE_X - 0.5, 0)
  trace(0.07, laneOf(COPIES - 1) - laneOf(0) + 0.07, GATE_X, 0)
  for (let copy = 0; copy < COPIES; copy++) trace(1, 0.07, GATE_X + 0.5, laneOf(copy))
  const socket = new Mesh(new TorusGeometry(0.33, 0.075, 16, 48), paints.packet)
  socket.rotation.y = Math.PI / 2
  socket.position.copy(PORT)
  socket.castShadow = true
  gate.add(socket)
  scene.add(gate)

  const dummy = new Object3D()
  const slabs = new InstancedMesh(new RoundedBoxGeometry(1.3, SLAB, 1.25, 2, 0.04), paints.slab, (COPIES + 1) * MOST_SLABS)
  slabs.castShadow = true
  slabs.receiveShadow = true
  slabs.frustumCulled = false
  const packets = new InstancedMesh(new RoundedBoxGeometry(0.25, 0.25, 0.25, 2, 0.05), paints.packet, MOST_PACKETS)
  packets.castShadow = true
  packets.frustumCulled = false
  scene.add(slabs, packets)

  const tube = (curve, width = 0.03) => {
    const paint = new MeshStandardMaterial({ roughness: 0.6 })
    const one = new Mesh(new TubeGeometry(curve, 64, width, 8), paint)
    one.castShadow = true
    scene.add(one)
    return one
  }

  const host = new Group()
  const hostPlate = box(1.8, PLATE_TOP, 1.72, paints.plate, 0.05)
  hostPlate.position.set(HOST_X, PLATE_TOP / 2, 0)
  host.add(hostPlate)
  const fresh = box(1.3, SLAB, 1.25, paints.packet, 0.04)
  fresh.position.set(HOST_X, 0, 0)
  scene.add(host, fresh)

  const copies = routes.map((route, copy) => {
    const z = laneOf(copy)
    const plate = new Group()
    const floorPlate = box(PLATE_WIDE, PLATE_TOP, 1.72, paints.plate, 0.05)
    floorPlate.position.set(PLATE_X, PLATE_TOP / 2, z)
    plate.add(floorPlate)
    const cache = new Group()
    for (let i = 0; i < 3; i++) {
      const sheet = box(0.95, 0.07, 1.05, i === 2 ? paints.cache.clone() : paints.cache, 0.025)
      sheet.position.set(0, 0.05 + i * 0.095, 0)
      cache.add(sheet)
    }
    cache.position.set(CACHE_X + 0.1, PLATE_TOP, z)
    plate.add(cache)
    scene.add(plate)

    const pane = new Group()
    const sheet = box(1.75, 1.15, 0.07, paints.pane, 0.035)
    sheet.position.y = 0.72
    const bar = new Mesh(new BoxGeometry(1.55, 0.13, 0.02), paints.cache)
    bar.position.set(0, 1.17, 0.045)
    const content = new Group()
    const ink = new MeshStandardMaterial({ roughness: 0.8, transparent: true })
    for (const [w, h, x, y] of [[0.62, 0.62, -0.46, 0.7], [0.78, 0.13, 0.36, 0.945], [0.78, 0.13, 0.36, 0.72], [0.5, 0.13, 0.22, 0.495]]) {
      const block = new Mesh(new BoxGeometry(w, h, 0.02), ink)
      block.position.set(x, y, 0.045)
      content.add(block)
    }
    pane.add(sheet, bar, content)
    pane.position.set(PANE_X, 0, z)
    pane.rotation.y = 0.86
    scene.add(pane)

    return { plate, floorPlate, top: cache.children[2].material, pane, ink, near: tube(route.near), inside: tube(new CatmullRomCurve3(route.inside.getSpacedPoints(60), false, 'catmullrom', 0.01)), far: tube(route.far), serve: tube(route.serve), files: tube(route.files, 0.022), direct: tube(route.direct) }
  })

  const shown = { live: new Color(), still: new Color(), page: new Color(), flash: new Color(), file: new Color() }

  const paint = () => {
    const color = readColors()
    paints.plate.color = color('scene-plate')
    paints.slab.color = color('scene-slab')
    paints.gate.color = color('scene-gate')
    paints.trace.color = color('scene-trace')
    paints.pane.color = color('scene-pane')
    paints.pane.emissive = color('scene-pane')
    paints.cache.color = color('scene-cache')
    paints.packet.color = color('accent')
    paints.packet.emissive = color('accent')
    shown.live = color('accent')
    shown.still = color('scene-still')
    shown.page = color('scene-page')
    shown.file = color('scene-cache')
    shade.opacity = Number(getComputedStyle(document.documentElement).getPropertyValue('--scene-shadow'))
  }

  const size = { width: 1, height: 1 }
  const spot = new Vector3()
  const place = (point) => {
    spot.copy(point).project(camera)
    return { x: ((spot.x + 1) / 2) * size.width, y: ((1 - spot.y) / 2) * size.height }
  }

  const look = ({ x, y, z, far, right, down }) => {
    camera.aspect = size.width / size.height
    camera.position.set(x + far * Math.sin(AZIMUTH) * Math.cos(ELEVATION), y + far * Math.sin(ELEVATION), z + far * Math.cos(AZIMUTH) * Math.cos(ELEVATION))
    camera.lookAt(x, y, z)
    camera.setViewOffset(size.width, size.height, -right, -down, size.width, size.height)
    camera.updateMatrixWorld()
  }

  const fit = (points, area) => {
    const middle = new Box3().setFromPoints(points).getCenter(new Vector3())
    const view = { x: middle.x, y: middle.y, z: middle.z, far: 30, right: 0, down: 0 }
    for (let round = 0; round < 8; round++) {
      look(view)
      const spots = points.map(place)
      const [left, right] = [Math.min(...spots.map((one) => one.x)), Math.max(...spots.map((one) => one.x))]
      const [top, bottom] = [Math.min(...spots.map((one) => one.y)), Math.max(...spots.map((one) => one.y))]
      view.far *= Math.max((right - left) / (area.right - area.left), (bottom - top) / (area.bottom - area.top))
      view.right += (area.left + area.right - left - right) / 2
      view.down += (area.top + area.bottom - top - bottom) / 2
    }
    return view
  }

  let views = []
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    Object.assign(size, { width, height })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setSize(width, height, false)
    views = shots.map((points, step) => fit(points, areaOf(step, size)))
  }

  const between = ({ from, to, amount }) =>
    Object.fromEntries(Object.entries(views[to]).map(([key, value]) => [key, views[from][key] + (value - views[from][key]) * amount]))

  const drawLine = (line, amount, color) => {
    line.visible = amount > 0.001
    if (!line.visible) return
    line.geometry.setDrawRange(0, Math.round((line.geometry.index.count / 48) * amount) * 48)
    line.material.color.copy(color)
  }

  const draw = (state) => {
    gate.position.y = (state.gate - 1) * 1.05
    gate.visible = state.gate > 0.01
    socket.visible = gate.visible

    host.visible = state.host.plate > 0.01
    host.position.y = (state.host.plate - 1) * 0.5
    fresh.visible = state.host.fresh > 0.01
    fresh.position.y = topOf(state.host.memory) + SLAB / 2 + 0.02 + (1 - state.host.fresh) * 0.4
    fresh.scale.setScalar(Math.max(0.001, state.host.fresh))

    const stack = (row, memory, { x, y, z }) => {
      for (let i = 0; i < MOST_SLABS; i++) {
        const here = Math.min(1, Math.max(0, memory / SLAB_MB - i))
        dummy.position.set(x, y + PLATE_TOP + i * PITCH + SLAB / 2 + 0.02 + (1 - here) * 0.5, z)
        dummy.scale.setScalar(here > 0.02 ? Math.max(0.001, Math.sqrt(here)) : 0.0001)
        dummy.updateMatrix()
        slabs.setMatrixAt(row * MOST_SLABS + i, dummy.matrix)
      }
    }
    stack(COPIES, state.host.memory, { x: HOST_X, y: 0, z: 0 })

    state.copies.forEach((one, copy) => {
      const made = copies[copy]
      const narrow = state.merge * 0.5
      made.floorPlate.scale.x = 1 - narrow
      made.floorPlate.position.x = PLATE_X + (PLATE_WIDE * narrow) / 2
      made.top.color.copy(shown.file).lerp(shown.live, one.edit)
      made.pane.visible = one.pane > 0.01
      made.pane.position.y = (one.pane - 1) * 1.6
      made.ink.opacity = one.page
      made.ink.color.copy(shown.page).lerp(shown.live, one.flash)
      const line = shown.flash.copy(shown.live).lerp(shown.still, one.held).clone()
      drawLine(made.near, one.near, line)
      drawLine(made.inside, Math.max(0, one.near * 2 - 1) * (1 - one.held), line)
      drawLine(made.far, one.far, shown.live)
      drawLine(made.serve, one.serve, shown.live)
      drawLine(made.files, one.files, shown.still)
      drawLine(made.direct, one.direct, shown.still)
      stack(copy, one.memory, { x: PROCESS_X + (HOST_X - PROCESS_X) * one.slide, y: Math.sin(Math.PI * one.slide) * 0.5, z: laneOf(copy) * (1 - one.slide) })
    })
    slabs.instanceMatrix.needsUpdate = true

    for (let i = 0; i < MOST_PACKETS; i++) {
      const packet = state.packets[i]
      dummy.scale.setScalar(packet ? Math.max(0.0001, packet.size ?? 1) : 0.0001)
      if (packet) dummy.position.copy(pointOn(packet))
      dummy.updateMatrix()
      packets.setMatrixAt(i, dummy.matrix)
    }
    packets.instanceMatrix.needsUpdate = true
    look(between(state.view))
    renderer.render(scene, camera)
  }

  paint()
  resize()
  return { draw, place, paint, resize, size }
}
