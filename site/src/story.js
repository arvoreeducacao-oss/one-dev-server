import { anchors, bounds, COPIES } from './scene.js'

export const NAMES = ['main', 'new-cart', 'fix-login', 'dark-mode']
export const PORTS = [63114, 63886, 64303, 64551]
export const APART = 1362
export const FIRST = 1731
export const TOGETHER = 1698

export const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value))
export const ramp = (u, from, to) => {
  const t = clamp((u - from) / (to - from))
  return t * t * (3 - 2 * t)
}
const mix = (a, b, t) => a + (b - a) * t
const ONE_PLACE = { minimumFractionDigits: 1, maximumFractionDigits: 1 }
const numbers = { en: new Intl.NumberFormat('en-US', ONE_PLACE), 'pt-BR': new Intl.NumberFormat('pt-BR', ONE_PLACE) }
export const size = (memory) => `${(numbers[document.documentElement.lang] ?? numbers.en).format(memory / 1000)} GB`

const ALL = [0, 1, 2, 3]
const apart = [...bounds.gate(), ...ALL.flatMap(bounds.pane), ...ALL.flatMap(bounds.plate), ...ALL.flatMap((copy) => bounds.process(copy, APART))]
const together = [...bounds.gate(), ...ALL.flatMap(bounds.pane), ...ALL.flatMap(bounds.plate), ...bounds.host(FIRST)]
const files = [...bounds.gate(), ...[1, 2, 3].flatMap(bounds.pane), ...ALL.flatMap(bounds.plate), ...bounds.host(FIRST)]
export const SHOTS = [together, apart, apart, together, files, files, together, together]

export const blank = () => ({
  gate: 1,
  merge: 1,
  host: { plate: 1, memory: 0, fresh: 0 },
  copies: Array.from({ length: COPIES }, () => ({ pane: 1, memory: 0, slide: 0, page: 0, near: 0, far: 0, serve: 0, files: 1, edit: 0, held: 0, direct: 0, flash: 0 })),
  packets: [],
  tags: [],
  view: { from: 0, to: 0, amount: 1 }
})

export const tag = (id, point, lines, show, side = 'up') => ({ id, point, lines, show, side })

const everyCopy = (state, values) => state.copies.forEach((one) => Object.assign(one, values))

const answer = (copy, t, shared) => [0, 0.09, 0.18].map((late) => {
  const at = 1 - (t * 1.18 - late)
  return { copy, shared, at, size: at < 1 && at > 0.02 ? 0.72 : 0 }
})

const paneTags = (show = 1) => NAMES.map((name, copy) => tag(`pane-${copy}`, anchors.pane(copy), [name], show, 'pane'))
const portTag = (show = 1) => tag('port', anchors.port(), ['127.0.0.1:4400'], show)
export const hostTag = (memory, show = 1, what = `next dev --port ${PORTS[0]}`) => tag('host', anchors.host(memory), [what, size(memory)], show)
const fileTag = (memory, version, show) => tag('file', anchors.host(memory), [`v/${version}/app/page.tsx`], show)

const running = () => {
  const state = blank()
  state.host.memory = TOGETHER
  everyCopy(state, { page: 1, near: 1, serve: 1 })
  state.tags = [...paneTags(), portTag()]
  return state
}

const hero = (u, intro) => {
  const state = blank()
  state.host.memory = TOGETHER * ramp(intro, 0.14, 0.46)
  state.copies.forEach((one, copy) => {
    const t = clamp((intro - [1, 0, 2, 3][copy] * 0.07) / 0.79)
    one.near = ramp(t, 0.66, 0.8)
    one.serve = ramp(t, 0.58, 0.7)
    one.page = ramp(t, 0.84, 0.97)
    if (t > 0.005 && t < 0.66) state.packets.push({ copy, shared: true, at: mix(ramp(t, 0, 0.2) * 0.6, 1, ramp(t, 0.52, 0.64)), size: 1 })
    if (t >= 0.66 && t < 1) state.packets.push(...answer(copy, (t - 0.66) / 0.32, true))
  })
  state.tags = [...paneTags(), portTag(), hostTag(state.host.memory, ramp(intro, 0.2, 0.3))]
  return state
}

const problem = (u) => {
  const state = running()
  const away = ramp(u, 0, 0.22)
  Object.assign(state, { gate: 1 - away, merge: 1 - away, host: { plate: 1 - away, memory: TOGETHER * (1 - away), fresh: 0 } })
  state.tags = []
  state.copies.forEach((one, copy) => {
    const late = copy * 0.06
    Object.assign(one, { near: 1 - away, serve: 1 - away, files: 1 - away })
    one.memory = APART * ramp(u, 0.14 + late, 0.38 + late)
    one.direct = ramp(u, 0.12 + late, 0.34 + late)
    state.tags.push(tag(`process-${copy}`, anchors.process(copy, one.memory), [`next dev --port ${3000 + copy}`, size(one.memory)], ramp(u, 0.2 + late, 0.32 + late)))
  })
  return state
}

const onePort = (u) => {
  const state = running()
  Object.assign(state, { gate: ramp(u, 0.06, 0.26), merge: 0, host: { plate: 0, memory: 0, fresh: 0 } })
  state.copies.forEach((one, copy) => {
    Object.assign(one, { memory: APART, serve: 0, files: 0, direct: 1 - ramp(u, 0, 0.16), near: ramp(u, 0.3, 0.44), far: ramp(u, 0.4, 0.52) })
    const t = (u - 0.4 - [2, 0, 3, 1].indexOf(copy) * 0.05) / 0.3
    if (t > 0 && t < 1) state.packets.push({ copy, at: t, size: ramp(t, 0, 0.1) * (1 - ramp(t, 0.92, 1)) })
  })
  state.tags = [
    ...paneTags(ramp(u, 0.14, 0.24)),
    portTag(ramp(u, 0.2, 0.3)),
    ...NAMES.map((name, copy) => tag(`out-${copy}`, anchors.out(copy), [`Host: ${name}.shop`], ramp(u, 0.5 + copy * 0.02, 0.6 + copy * 0.02) * (1 - ramp(u, 0.9, 0.98)), 'right'))
  ]
  return state
}

const merges = (u) => {
  const state = running()
  state.merge = ramp(u, 0.1, 0.34)
  state.host = { plate: ramp(u, 0.1, 0.3), memory: TOGETHER * ramp(u, 0.36, 0.56), fresh: 0 }
  state.copies.forEach((one, copy) => {
    const late = copy * 0.03
    Object.assign(one, { memory: APART * (1 - ramp(u, 0.36 + late, 0.5 + late)), slide: ramp(u, 0.14 + late, 0.46 + late), far: 1 - ramp(u, 0.06, 0.2), serve: ramp(u, 0.5, 0.66), files: ramp(u, 0.56, 0.72) })
  })
  state.tags = [...paneTags(), portTag(), hostTag(state.host.memory, ramp(u, 0.48, 0.58))]
  return state
}

const oneFile = (u) => {
  const state = running()
  const landed = ramp(u, 0.5, 0.58)
  for (const copy of ALL) {
    const t = (u - 0.24) / 0.3
    if (t > 0 && t < 1) state.packets.push({ copy, file: true, at: ramp(t, 0, 1), size: 0.9 })
    state.copies[copy].edit = ramp(u, 0.1, 0.18) * (1 - ramp(u, 0.56, 0.66))
  }
  state.host.fresh = landed * (1 - ramp(u, 0.9, 1))
  state.tags = [
    portTag(),
    tag('folder-0', anchors.files(0), ['~/shop'], ramp(u, 0.06, 0.14)),
    tag('folder-3', anchors.folder(3), ['~/wt/dark-mode'], ramp(u, 0.06, 0.14), 'under'),
    fileTag(TOGETHER + 128, 'Kq3xT9', landed)
  ]
  return state
}

const edits = (u) => {
  const state = running()
  const one = state.copies[3]
  one.edit = ramp(u, 0.14, 0.2)
  const t = (u - 0.24) / 0.18
  if (t > 0 && t < 1) state.packets.push({ copy: 3, file: true, at: ramp(t, 0, 1), size: 0.9 })
  state.host.fresh = ramp(u, 0.42, 0.5)
  const back = (u - 0.52) / 0.2
  if (back > 0 && back < 1) state.packets.push(...answer(3, back, true))
  one.flash = ramp(u, 0.7, 0.74)
  state.tags = [
    ...paneTags(),
    tag('folder-3', anchors.folder(3), ['~/wt/dark-mode/app/page.tsx'], ramp(u, 0.1, 0.16), 'under'),
    fileTag(TOGETHER + 128, 'p8Lm2c', state.host.fresh)
  ]
  return state
}

const sleeps = (u) => {
  const state = running()
  const off = ramp(u, 0.3, 0.56)
  everyCopy(state, { serve: 1 - ramp(u, 0.24, 0.34), held: ramp(u, 0.28, 0.4) })
  Object.assign(state.copies[3], { flash: 1 - ramp(u, 0, 0.1), edit: 1 - ramp(u, 0, 0.1) })
  state.host.memory = TOGETHER * (1 - off)
  state.tags = [...paneTags(), tag('port', anchors.port(), ['WebSocket'], 1), hostTag(state.host.memory, 1, u < 0.3 ? undefined : 'SIGTERM')]
  return state
}

const handsOn = (u) => {
  const state = blank()
  const back = ramp(u, 0, 0.2)
  everyCopy(state, { page: 1 - back, near: 1 - back, held: 1 })
  return state
}

const STEPS = [hero, problem, onePort, merges, oneFile, edits, sleeps, handsOn]
export const LAST = STEPS.length - 1

export const storyAt = (step, u, intro) => {
  const state = STEPS[step](u, intro)
  state.view = { from: Math.max(0, step - 1), to: step, amount: step ? ramp(u, 0, 0.3) : 1 }
  return state
}
