import { dirname, join } from 'node:path'

const IN_CODE = /(?:^|[;\n}])[^\S\n]*(?:import|export)\b\s*(type\s+(?!from\b|,))?((?:[\w*$\s,{}]|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*?)\s*(?:\bfrom\s*)?(['"])([^'"\n]+)\3|\b(?:import|require)\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*(['"])([^'"\n]+)\5\s*[,)]|\bnew URL\(\s*(['"])(\.[^'"\n]+)\7\s*,\s*import\.meta\.url|\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*`([^`\n]+)`\s*\)|\b(?:src|path)\s*:\s*(['"])(\.[^'"\n]+\.(?:woff2?|ttf|otf))\10/dg
const IN_STYLES = /@(import|plugin|config|reference|use|forward|source)\s+(?:not\s+)?(?:url\(\s*)?(['"])([^'"\n]+)\2|\burl\(\s*(['"]?)(?!data:|https?:|\/|#)([^'")\s]+)\4\s*\)|\bcomposes\s*:[^;{}]*?\bfrom\s+(['"])([^'"\n]+)\6/dg
const CODE_GROUPS = [4, 6, 8, 9, 11]
const TEMPLATE_GROUP = 9
const STYLE_GROUPS = [3, 5, 7]

export const IS_STYLE = /\.(css|scss|sass|less)$/
export const HAS_IMPORTS = /\.(tsx?|jsx?|mts|cts|mjs|cjs|css|scss|sass|less|mdx?)$/

const onlyTypes = (names) => {
  const inner = names.match(/^\s*\{([^}]*)\}\s*$/)
  const all = inner && inner[1].split(',').map((one) => one.trim()).filter(Boolean)
  return !!all?.length && all.every((one) => one.startsWith('type '))
}

const aimOf = (spec, path, aliases, isStyle) => {
  if (/^\.\.?(\/|$)/.test(spec)) return { aim: join(dirname(path), spec), known: true }
  for (const { start, end, to } of aliases) {
    if (spec.length >= start.length + end.length && spec.startsWith(start) && spec.endsWith(end)) {
      const middle = spec.slice(start.length, spec.length - end.length)
      return { aim: join(to.replace('*', () => middle)), known: start !== '' }
    }
  }
  return isStyle ? { aim: join(dirname(path), spec), known: false } : null
}

export const importsOf = (text, path, aliases = []) => {
  const isStyle = IS_STYLE.test(path)
  const all = []
  for (const found of text.matchAll(isStyle ? IN_STYLES : IN_CODE)) {
    if (!isStyle && found[3] && (found[1] || onlyTypes(found[2]))) continue
    const group = (isStyle ? STYLE_GROUPS : CODE_GROUPS).find((one) => found[one] !== undefined)
    const aim = aimOf(found[group], path, aliases, isStyle)
    if (!aim) continue
    const kind = isStyle ? (found[1] === 'source' ? 'source' : 'style') : group === TEMPLATE_GROUP ? 'template' : 'code'
    all.push({ spec: found[group], ...aim, at: found.indices[group], kind })
  }
  return all
}

const CODE_ENDS = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '.mts', '.cts', '.cjs', '.css', '/index.tsx', '/index.ts', '/index.jsx', '/index.js', '/index.mjs']
const AS_TYPESCRIPT = [[/\.js$/, ['.ts', '.tsx']], [/\.jsx$/, ['.tsx']], [/\.mjs$/, ['.mts']], [/\.cjs$/, ['.cts']]]
const partialOf = (aim) => join(dirname(aim), `_${aim.split('/').at(-1)}`)

const choices = ({ aim, kind }) => {
  if (kind === 'style') return [aim, ...['.css', '.scss', '.sass', '.less'].flatMap((end) => [`${aim}${end}`, `${partialOf(aim)}${end}`]), partialOf(aim), `${aim}/_index.scss`, `${aim}/index.scss`, `${aim}.ts`, `${aim}.js`, `${aim}.mjs`]
  return [...CODE_ENDS.map((end) => aim + end), ...AS_TYPESCRIPT.flatMap(([from, to]) => (from.test(aim) ? to.map((end) => aim.replace(from, end)) : []))]
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const targetsOf = (one, names) => {
  if (one.kind === 'source') return []
  if (one.kind === 'template') {
    const shape = new RegExp(`^${one.aim.split(/\$\{[^}]*\}/).map(escape).join('.+')}$`)
    return [...names].filter((name) => shape.test(name))
  }
  const hit = choices(one).find((name) => names.has(name))
  return hit === undefined ? [] : [hit]
}
