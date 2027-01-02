import './style.css'
import { createScene } from './scene.js'
import { createSimulator } from './simulator.js'
import { clamp, LAST, SHOTS, storyAt } from './story.js'
import { pt, said } from './words.js'

const $ = (query, from = document) => from.querySelector(query)
const $$ = (query, from = document) => [...from.querySelectorAll(query)]
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const dark = matchMedia('(prefers-color-scheme: dark)')

const texts = $$('[data-t]').map((node) => ({ node, en: node.innerHTML, key: node.dataset.t }))
const numbers = $$('[data-n]').map((node) => ({ node, en: node.textContent }))
let language = 'en'
let refit = () => {}
const speak = (next) => {
  language = next
  document.documentElement.lang = next === 'pt' ? 'pt-BR' : 'en'
  for (const { node, en, key } of texts) node.innerHTML = next === 'pt' ? pt[key] ?? en : en
  for (const { node, en } of numbers) node.textContent = next === 'pt' ? en.replace(/[.,]/g, (mark) => (mark === '.' ? ',' : '.')) : en
  for (const button of $$('[data-language]')) button.setAttribute('aria-pressed', String(button.dataset.language === next))
  refreshCopies()
  refit()
}
const remembered = () => { try { return localStorage.getItem('language') } catch { return null } }
for (const button of $$('[data-language]')) button.addEventListener('click', () => {
  try { localStorage.setItem('language', button.dataset.language) } catch {}
  speak(button.dataset.language)
})

for (const group of $$('[data-tabs]')) {
  const tabs = $$('[role=tab]', group)
  const choose = (chosen) => tabs.forEach((tab) => {
    const on = tab === chosen
    tab.setAttribute('aria-selected', String(on))
    tab.tabIndex = on ? 0 : -1
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !on
  })
  tabs.forEach((tab, at) => {
    tab.addEventListener('click', () => choose(tab))
    tab.addEventListener('keydown', ({ key }) => {
      const move = { ArrowRight: 1, ArrowLeft: -1 }[key]
      if (!move) return
      const next = tabs[(at + move + tabs.length) % tabs.length]
      choose(next)
      next.focus()
    })
  })
}

const story = $('.story')
const steps = $$('.step', story)
const stage = $('.stage')
const layer = $('.tags')
const log = $('.log')
const buttons = $$('[data-copy]')

const tell = (name, what, about) => {
  const row = document.createElement('li')
  row.textContent = said[what](`${name}.shop`, about)
  log.append(row)
  while (log.children.length > 4) log.firstElementChild.remove()
}
const simulator = createSimulator(tell)
let used = false

function refreshCopies() {
  buttons.forEach((button, copy) => {
    const state = simulator.stateOf(copy)
    const words = said.states[language][state]
    const line = $('.state', button)
    if (line.textContent !== words) line.textContent = words
    button.dataset.state = state
  })
}

const areaOf = (step, { width, height }) => {
  const words = $('.words', steps[step])
  const { left, right } = words.getBoundingClientRect()
  const top = words.firstElementChild.offsetTop
  words.style.setProperty('--text-top', `${top}px`)
  if (width >= 900) return { left: right + 40, right: width - left / 2, top: 140, bottom: height - 64 }
  return { left: 66, right: width - 26, top: 112, bottom: Math.max(260, top - 30) }
}

const tags = new Map()
const showTags = (scene, list) => {
  const seen = new Set()
  const crowded = scene.size.width < 900 && list.filter(({ id, show }) => id.startsWith('process') && show > 0.01).length > 1
  for (const { id, point, lines, show, side } of list) {
    if (show <= 0.01) continue
    seen.add(id)
    if (!tags.has(id)) {
      const node = document.createElement('div')
      node.className = 'tag'
      layer.append(node)
      tags.set(id, { node, text: '' })
    }
    const made = tags.get(id)
    const text = crowded && id.startsWith('process') ? lines.at(-1) : lines.join('\n')
    if (made.text !== text) Object.assign(made, { text }, void (made.node.textContent = text))
    const { x, y } = scene.place(point)
    made.node.dataset.side = side
    made.node.style.opacity = show
    made.node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
  }
  for (const [id, { node }] of tags) if (!seen.has(id)) { node.remove(); tags.delete(id) }
}

const whereNow = () => {
  const middle = innerHeight / 2
  const at = steps.findIndex((step) => step.getBoundingClientRect().bottom > middle)
  const step = at < 0 ? LAST : at
  const { top, height } = steps[step].getBoundingClientRect()
  return step + clamp((middle - top) / height, 0, 0.9999)
}

const start = (scene) => {
  let place = null
  let drawn = ''
  let intro = calm.matches ? 1 : 0
  let before = 0
  let running = false
  let inView = false

  const frame = (time) => {
    if (!running) return
    const seconds = before ? (time - before) / 1000 : 0
    before = time
    const goal = whereNow()
    if (place === null || calm.matches || Math.abs(goal - place) > 2) place = goal
    else place += (goal - place) * (1 - Math.exp(-seconds * 9))
    if (Math.abs(goal - place) < 0.0004) place = goal
    if (intro < 1) intro = Math.min(1, intro + seconds / 4.6)

    const step = Math.min(LAST, Math.floor(place))
    const u = calm.matches ? 0.86 : place - step
    const playing = step === LAST && used
    if (used && !simulator.still()) {
      simulator.step(seconds)
      refreshCopies()
    }
    const key = `${place.toFixed(4)} ${step ? 1 : intro.toFixed(3)} ${playing && !simulator.still() ? time : ''} ${scene.size.width}x${scene.size.height} ${dark.matches}`
    if (key !== drawn) {
      drawn = key
      const state = storyAt(step, u, intro)
      const shown = playing ? { ...simulator.draw(), view: state.view } : state
      if (step === LAST && !used) shown.tags = simulator.draw().tags
      scene.draw(shown)
      showTags(scene, shown.tags)
    }
    requestAnimationFrame(frame)
  }

  const run = () => {
    const should = inView && !document.hidden
    if (should === running) return
    running = should
    before = 0
    if (running) requestAnimationFrame(frame)
  }

  new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; run() }).observe(stage)
  document.addEventListener('visibilitychange', run)
  refit = () => { scene.resize(); drawn = '' }
  new ResizeObserver(refit).observe(stage)
  document.fonts.ready.then(refit)
  dark.addEventListener('change', () => { scene.paint(); drawn = '' })
}

buttons.forEach((button, copy) => button.addEventListener('click', () => {
  used = true
  simulator.open(copy)
  refreshCopies()
}))

for (const button of $$('[data-copy-text]')) button.addEventListener('click', async () => {
  await navigator.clipboard.writeText(button.dataset.copyText)
  button.dataset.done = ''
  setTimeout(() => delete button.dataset.done, 1600)
})

speak(remembered() ?? (navigator.language?.toLowerCase().startsWith('pt') ? 'pt' : 'en'))

try {
  start(createScene($('canvas', stage), SHOTS, areaOf))
  document.documentElement.dataset.scene = 'on'
} catch {
  document.documentElement.dataset.scene = 'off'
}
