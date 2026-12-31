import { openGate, VERSION } from './gate.mjs'

try {
  const gate = await openGate()
  console.log(`one-dev-server ${VERSION} listens on port ${gate.port}`)
  for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(name, () => void gate.close())
  await gate.closed
  process.exit(0)
} catch (error) {
  console.error(error.code === 'EADDRINUSE' ? `port ${error.port} is already in use. Choose another in settings.json: { "port": 4401 }` : error.message)
  process.exit(1)
}
