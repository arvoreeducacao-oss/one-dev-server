import { anchors, bounds, COPIES } from './scene.js'

export const NAMES = ['main', 'new-cart', 'fix-login', 'dark-mode']
export const PORTS = [63114, 63886, 64303, 64551]
export const FIRST = 1070
export const AGAIN = 511
export const SEEDED = 777

export const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value))
export const ramp = (u, from, to) => {
  const t = clamp((u - from) / (to - from))
  return t * t * (3 - 2 * t)
}
const mix = (a, b, t) => a + (b - a) * t
const numbers = { en: new Intl.NumberFormat('en-US'), 'pt-BR': new Intl.NumberFormat('pt-BR') }
export const megabytes = (memory) => `${(numbers[document.documentElement.lang] ?? numbers.en).format(Math.round(memory))} MB`

const ALL = [0, 1, 2, 3]
const shot = (panes, plates, memory) => [
  ...bounds.gate(), ...panes.flatMap(bounds.pane), ...plates.flatMap(bounds.plate), ...plates.flatMap((copy) => bounds.process(copy, memory))
]
const single = shot([2], [2], FIRST)
export const SHOTS = [
  shot(ALL, ALL, AGAIN), shot(ALL, ALL, FIRST), shot(ALL, ALL, 0),
  single, single, single,
  shot(ALL, ALL, FIRST), shot([3], ALL, SEEDED), shot(ALL, ALL, SEEDED)
]

export const blank = () => ({
  gate: 1,
  copies: Array.from({ length: COPIES }, () => ({ plate: 1, pane: 1, cache: 1, memory: 0, page: 0, near: 0, far: 0, held: 0, direct: 0, ghost: 0, ghostMemory: FIRST, flash: 0, link: 0 })),
  packets: [],
  tags: [],
  view: { from: 0, to: 0, amount: 1 }
})

const tag = (id, point, lines, show, side = 'up') => ({ id, point, lines, show, side })

const alone = (state, copy, amount) => state.copies.forEach((one, other) => {
  if (other !== copy) Object.assign(one, { pane: 1 - amount, plate: 1 - amount })
})

const answer = (copy, t) => [0, 0.09, 0.18].map((late) => {
  const at = 1 - (t * 1.18 - late)
  return { copy, at, size: at < 1 && at > 0.02 ? 0.72 : 0 }
})

const paneTags = (state, show = () => 1) => NAMES.map((name, copy) => tag(`pane-${copy}`, anchors.pane(copy), [name], show(copy) * state.copies[copy].pane, 'pane'))

const processTag = (state, copy, show = 1) => {
  const { memory } = state.copies[copy]
  return tag(`process-${copy}`, anchors.process(copy, memory), [`next dev --port ${PORTS[copy]}`, megabytes(memory)], show)
}

const openCopy = (state, copy, t, memory) => {
  const one = state.copies[copy]
  const go = ramp(t, 0, 0.2)
  const through = ramp(t, 0.55, 0.66)
  one.memory = memory * ramp(t, 0.22, 0.56)
  one.near = ramp(t, 0.66, 0.8)
  one.far = ramp(t, 0.6, 0.72)
  one.page = ramp(t, 0.84, 0.97)
  const at = mix(go * 0.6, 1, through)
  if (t > 0.005 && t < 0.68) state.packets.push({ copy, at, size: 1 })
  if (t >= 0.68 && t < 1) state.packets.push(...answer(copy, (t - 0.68) / 0.3))
}

const hero = (u, intro) => {
  const state = blank()
  openCopy(state, 1, intro, AGAIN)
  state.tags = [
    ...paneTags(state),
    tag('port', anchors.port(), ['localhost:4400'], 1),
    processTag(state, 1, ramp(intro, 0.3, 0.4))
  ]
  return state
}

const problem = (u) => {
  const state = blank()
  const away = ramp(u, 0, 0.22)
  state.gate = 1 - away
  state.copies.forEach((one, copy) => {
    const late = copy * 0.06
    one.memory = mix(copy === 1 ? AGAIN : 0, FIRST, ramp(u, 0.1 + late, 0.34 + late))
    one.direct = ramp(u, 0.08 + late, 0.3 + late)
    one.page = copy === 1 ? 1 : ramp(u, 0.24 + late, 0.38 + late)
    one.near = copy === 1 ? 1 - away : 0
    one.far = one.near
    state.tags.push(tag(`process-${copy}`, anchors.process(copy, one.memory), [`next dev --port ${3000 + copy}`, megabytes(one.memory)], ramp(u, 0.16 + late, 0.28 + late)))
  })
  return state
}

const onePort = (u) => {
  const state = blank()
  state.gate = ramp(u, 0.06, 0.28)
  state.copies.forEach((one, copy) => {
    one.memory = FIRST * (1 - ramp(u, copy * 0.02, 0.16 + copy * 0.02))
    one.direct = 1 - ramp(u, 0, 0.14)
    one.page = one.direct
    const order = [2, 0, 3, 1].indexOf(copy)
    const from = 0.26 + order * 0.07
    const at = ramp(u, from, from + 0.26) * 0.6
    const leaves = copy === 2 ? 1 : 1 - ramp(u, 0.86, 0.96)
    if (u > from) state.packets.push({ copy, at, size: ramp(u, from, from + 0.03) * leaves })
  })
  state.tags = [
    ...paneTags(state, () => ramp(u, 0.14, 0.24)),
    tag('port', anchors.port(), ['127.0.0.1:4400'], ramp(u, 0.2, 0.3)),
    ...NAMES.map((name, copy) => tag(`out-${copy}`, anchors.out(copy), [`Host: ${name}.shop`], ramp(u, 0.5 + copy * 0.02, 0.6 + copy * 0.02) * (1 - ramp(u, 0.88, 0.97)), 'right'))
  ]
  return state
}

const waits = (u) => {
  const state = blank()
  const one = state.copies[2]
  alone(state, 2, ramp(u, 0, 0.14))
  one.memory = FIRST * ramp(u, 0.16, 0.48)
  one.far = ramp(u, 0.5, 0.58)
  one.near = ramp(u, 0.6, 0.74)
  one.page = ramp(u, 0.74, 0.82)
  const through = ramp(u, 0.52, 0.62)
  if (u < 0.63) state.packets.push({ copy: 2, at: mix(0.6, 1, through), size: 1 })
  else state.packets.push(...answer(2, clamp((u - 0.63) / 0.2)))
  state.tags = [
    tag('port', anchors.port(), ['127.0.0.1:4400'], 1),
    tag('out-2', anchors.out(2), ['GET / (waiting)'], ramp(u, 0.02, 0.1) * (1 - ramp(u, 0.5, 0.55)), 'left'),
    processTag(state, 2, ramp(u, 0.2, 0.28)),
    tag('folder-2', anchors.folder(2), ['~/wt/fix-login'], ramp(u, 0.1, 0.2), 'under')
  ]
  return state
}

const live = (u) => {
  const state = blank()
  const one = state.copies[2]
  alone(state, 2, 1)
  Object.assign(one, { memory: FIRST, near: 1, far: 1, page: 1 })
  const push = clamp((u - 0.4) / 0.24)
  if (push > 0 && push < 1) state.packets.push({ copy: 2, at: 1 - push, size: 0.72 })
  one.flash = ramp(u, 0.62, 0.66) * (1 - ramp(u, 0.74, 0.84))
  state.tags = [
    tag('folder-2', anchors.folder(2), ['~/wt/fix-login/app/page.tsx'], ramp(u, 0.22, 0.3), 'under'),
    processTag(state, 2, 1),
    tag('port', anchors.port(), ['WebSocket'], ramp(u, 0.1, 0.2))
  ]
  return state
}

const sleeps = (u) => {
  const state = blank()
  const one = state.copies[2]
  alone(state, 2, 1)
  Object.assign(one, { near: 1, page: 1, far: 1 - ramp(u, 0.24, 0.34), held: ramp(u, 0.28, 0.4) })
  one.memory = FIRST * (1 - ramp(u, 0.3, 0.56))
  state.tags = [
    tag('port', anchors.port(), ['WebSocket'], 1),
    tag('process-2', anchors.process(2, one.memory), [u < 0.3 ? `next dev --port ${PORTS[2]}` : 'SIGTERM', megabytes(one.memory)], 1),
    tag('cache-2', anchors.cache(2), ['.next'], ramp(u, 0.5, 0.6))
  ]
  return state
}

const again = (u) => {
  const state = blank()
  alone(state, 2, 1 - ramp(u, 0, 0.14))
  state.copies.forEach((one, copy) => {
    const t = clamp((u - 0.04 - [1, 2, 0, 3][copy] * 0.05) / 0.5)
    openCopy(state, copy, t, AGAIN)
    if (copy === 2) Object.assign(one, { page: 1, near: 1, held: 1 - ramp(t, 0.6, 0.75) })
    one.ghost = ramp(u, 0.56, 0.68) * 0.8
    state.tags.push(tag(`process-${copy}`, anchors.process(copy, one.memory), [megabytes(one.memory)], ramp(t, 0.3, 0.45)))
  })
  return state
}

const shares = (u) => {
  const state = blank()
  const down = ramp(u, 0, 0.14)
  state.copies.forEach((one, copy) => {
    one.memory = AGAIN * (1 - down)
    one.page = 1 - down
    one.near = 1 - down
    one.far = 1 - down
    one.ghost = 0.8 * (1 - down)
    one.pane = 1 - down
  })
  const fresh = state.copies[3]
  const made = ramp(u, 0.2, 0.3)
  fresh.plate = u < 0.17 ? 1 - ramp(u, 0.08, 0.16) : made
  fresh.pane = fresh.plate
  fresh.cache = u < 0.17 ? 1 - ramp(u, 0.04, 0.12) : ramp(u, 0.4, 0.52)
  fresh.link = ramp(u, 0.3, 0.44)
  if (u > 0.5) {
    openCopy(state, 3, clamp((u - 0.5) / 0.36), SEEDED)
    fresh.ghost = ramp(u, 0.76, 0.86) * 0.8
  }
  state.tags = [
    tag('cache-0', anchors.cache(0), ['.next'], ramp(u, 0.12, 0.2)),
    tag('cache-3', anchors.under(3), ['.next'], ramp(u, 0.46, 0.54), 'under'),
    tag('folder-3', anchors.folder(3), ['~/wt/dark-mode'], ramp(u, 0.24, 0.32), 'under'),
    processTag(state, 3, ramp(u, 0.56, 0.64))
  ]
  return state
}

const handsOn = (u) => {
  const state = blank()
  const back = ramp(u, 0, 0.2)
  for (const copy of [0, 1, 2]) state.copies[copy].pane = back
  Object.assign(state.copies[3], { memory: SEEDED * (1 - back), page: 1 - back, near: 1 - back, far: 1 - back })
  return state
}

const STEPS = [hero, problem, onePort, waits, live, sleeps, again, shares, handsOn]
export const LAST = STEPS.length - 1

export const storyAt = (step, u, intro) => {
  const state = STEPS[step](u, intro)
  state.view = { from: Math.max(0, step - 1), to: step, amount: step ? ramp(u, 0, 0.3) : 1 }
  return state
}
