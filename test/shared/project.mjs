import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const FILES = {
  'AGENTS.md': '<!-- BEGIN:nextjs-agent-rules -->\n\nRules that Next.js writes\n\n<!-- END:nextjs-agent-rules -->\n\nRules of the project\n',
  '.gitignore': 'node_modules\n.next\nnext-env.d.ts\n*.tsbuildinfo\npublic/made.txt\n',
  'tsconfig.json': '{\n  // comments are allowed here\n  "compilerOptions": {\n    "target": "ES2022", "lib": ["dom", "esnext"], "module": "esnext", "moduleResolution": "bundler", "jsx": "react-jsx", "strict": true, "noEmit": true, "allowJs": true, "skipLibCheck": true, "esModuleInterop": true, "resolveJsonModule": true, "isolatedModules": true, "incremental": true,\n    "plugins": [{ "name": "next" }],\n    "paths": { "@/*": ["./src/*"] },\n  },\n  "include": ["**/*.ts", "**/*.tsx"],\n  "exclude": ["node_modules"]\n}\n',
  'next.config.ts': `import { resolve } from 'node:path'
import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'
import { BASE_PATH } from './src/lib/base-path'

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')
const config: NextConfig = {
  basePath: BASE_PATH,
  outputFileTracingRoot: resolve(import.meta.dirname),
  redirects: async () => [{ source: '/old', destination: '/other', permanent: false }],
  rewrites: async () => [{ source: '/hidden/:path*', destination: '/missing' }]
}

export default withNextIntl(config)
`,
  'postcss.config.mjs': "export default { plugins: ['@tailwindcss/postcss'] }\n",
  'scripts/setup.mjs': "import { writeFileSync } from 'node:fs'\nimport { createRequire } from 'node:module'\nimport 'react'\ncreateRequire(import.meta.url).resolve('react/package.json')\nwriteFileSync('public/made.txt', 'made by the setup')\n",
  'scripts/engine.mjs': "import { createServer } from 'node:http'\nimport { version } from 'react'\ncreateServer((request, response) => response.end(`the engine of ${process.argv[3]} ${version.split('.')[0]}`)).listen(Number(process.argv[2]), 'localhost')\n",
  'public/dot.png': PNG,
  'public/word.txt': 'the common word\n',
  'messages/en.json': '{ "home": { "greeting": "hello" } }\n',
  'src/lib/base-path.ts': "export const BASE_PATH = '/shop'\n",
  'src/i18n/request.ts': `import { getRequestConfig } from 'next-intl/server'

export default getRequestConfig(async () => {
  const locale = 'en'
  return { locale, messages: (await import(\`../../messages/\${locale}.json\`)).default }
})
`,
  'src/instrumentation.ts': "export const register = () => { globalThis.started = (globalThis.started ?? 0) + 1 }\n",
  'src/instrumentation-client.ts': "import { word } from '@/lib/client-word'\nwindow.clientWord = word\n",
  'src/lib/client-word.ts': "export const word = 'common client'\n",
  'src/proxy.ts': `import { NextResponse, type NextRequest } from 'next/server'
import { mark } from '@/lib/mark'

export const proxy = (request: NextRequest) => {
  const response = NextResponse.next()
  response.headers.set('x-mark', \`\${mark} \${request.nextUrl.pathname}\`)
  return response
}

export const config = { matcher: ['/((?!_next/|.*\\\\.(?:png|txt|ico)$).*)'] }
`,
  'src/lib/mark.ts': "export const mark = 'common mark'\n",
  'src/app/favicon.ico': PNG,
  'src/app/manifest.ts': "export default () => ({ name: 'demo', start_url: '/shop' })\n",
  'src/app/globals.css': '@import "tailwindcss";\n@import "./more.css";\n@theme { --color-brand: #102030; }\n',
  'src/app/more.css': '.framed { border: 3px solid rgb(1, 2, 3) }\n',
  'src/app/layout.tsx': `import type { Metadata } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { Shell } from '@/parts/shell'
import './globals.css'

export const metadata: Metadata = { title: 'demo' }

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><NextIntlClientProvider><Shell>{children}</Shell></NextIntlClientProvider></body></html>
}
`,
  'src/app/not-found.tsx': "export default function NotFound() { return <h1>our own missing page</h1> }\n",
  'src/app/page.tsx': `import { getTranslations } from 'next-intl/server'
import { Counter } from '@/parts/counter'
import { Name } from '@/parts/name'

async function save() {
  'use server'
  return 'yes'
}

export default async function Page() {
  const words = await getTranslations('home')
  const engine = await (await fetch(process.env.ENGINE_URL!, { cache: 'no-store' })).text()
  return <main><h1 id="name" className="text-brand framed"><Name /></h1><p id="greeting">{words('greeting')}</p><p id="engine">{engine}</p><p id="address">{process.env.APP_URL}</p><p id="started">{String((globalThis as any).started)}</p><Counter save={save} /></main>
}
`,
  'src/app/other/page.tsx': `import Link from 'next/link'
import { Name } from '@/parts/name'

export default function Other() { return <main><h1 id="name">other <Name /></h1><Link id="home" href="/">home</Link></main> }
`,
  'src/app/late/page.tsx': `import { getTranslations } from 'next-intl/server'

export default async function Late() { return <h1 id="name">late {(await getTranslations('home'))('greeting')}</h1> }
`,
  'src/app/items/[id]/page.tsx': "export default async function Item({ params }: { params: Promise<{ id: string }> }) { return <h1 id=\"name\">item {(await params).id}</h1> }\n",
  'src/app/api/who/route.ts': "export const GET = (request: Request) => Response.json({ host: request.headers.get('host'), url: request.url })\n",
  'src/parts/name.tsx': "export const Name = () => <>common name</>\n",
  'src/parts/shell.tsx': "export const Shell = ({ children }: { children: React.ReactNode }) => <div id=\"shell\" data-shell=\"common\">{children}</div>\n",
  'src/parts/counter.tsx': `'use client'
import { useState } from 'react'
import { step } from './step'

export const Counter = ({ save }: { save: () => Promise<string> }) => {
  const [count, setCount] = useState(0)
  const [saved, setSaved] = useState('')
  return <><button id="count" type="button" onClick={() => setCount(count + step)}>count {count}</button><button id="save" type="button" onClick={async () => setSaved(await save())}>saved {saved}</button></>
}
`,
  'src/parts/step.ts': 'export const step = 1\n',
  'src/parts/step.test.ts': "import './not-there'\n"
}

export const makeProject = (dir) => {
  for (const [path, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), body)
  }
}
