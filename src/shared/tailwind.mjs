const ENTRY = /@import\s+(['"])tailwindcss(?:\/(?:index|utilities)(?:\.css)?)?\1[^;]*;|@tailwind\s+utilities\b[^;]*;/
const ROOT = /\s+source\(\s*(?:none|(['"])([^'"\n]+)\1)\s*\)/

export const isTailwindEntry = (path, body) => path.endsWith('.css') && ENTRY.test(body)

export const scannedFrom = (text) => {
  const root = text.match(ENTRY)[0].match(ROOT)
  return root ? root[2] : ''
}

export const withSources = (text, { sources, within }) => {
  const [line] = text.match(ENTRY)
  const root = line.match(ROOT)
  if (root && root[2] === undefined) return text
  const found = root ? within(root[2]) : sources
  const named = `${line.replace(ROOT, '').slice(0, -1).trimEnd()} source(none);`
  return `${text.replace(line, () => named)}\n${found.map((way) => `@source "${way}";`).join('\n')}\n`
}
