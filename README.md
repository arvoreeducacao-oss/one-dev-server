# one-dev-server

One port for every worktree. A reverse proxy starts a dev server when you open its address, and stops it when nobody looks.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/arvoreeducacao-oss/one-dev-server/main/media/road-dark.webp">
  <img alt="Four worktrees each run their own server and use 4.3 GB. Then one process listens on port 4400, reads the Host header, starts next dev for the copy that was opened, passes the live reload through, and stops the server after two quiet minutes. Opened again from the disk cache, each copy uses half the memory." src="https://raw.githubusercontent.com/arvoreeducacao-oss/one-dev-server/main/media/road-light.webp" width="1100">
</picture>

**[See it step by step, in 3D](https://arvoreeducacao-oss.github.io/one-dev-server/)**

Coding agents work in parallel, each one in its own git worktree. Each worktree starts its own `next dev`, on its own port, and nobody turns it off. Ten agents later the computer has ten servers, most of them idle.

```
$ cd ~/shop            && one-dev-server up
http://main.shop.localhost:4400
$ cd ~/shop-new-cart   && one-dev-server up
http://shop-new-cart.shop.localhost:4400
```

`up` only gives the folder an address. The server starts when the address is opened.

## Install

Node 22 or newer, on macOS or Linux. It has no dependencies and runs nothing when it is installed.

```
npm install --global github:arvoreeducacao-oss/one-dev-server
```

## How it works

1. **One process listens on `127.0.0.1:4400`.** Names that end in `.localhost` already point to your own computer, so every address reaches it. The `Host` header says which folder you want.
2. **The request waits.** If that copy has no server, the gate asks the system for a free port and runs the project's own command in the folder. When the port accepts a connection, the request goes through and the answer streams back. Next.js is not patched: it is a normal child process.
3. **WebSockets pass through.** Live reload works as it does on `localhost:3000`.
4. **Two quiet minutes and the server stops.** `SIGTERM` goes to its whole process group and the memory goes back to the computer. With a page still open, it waits ten minutes without any edit or click.
5. **A forgotten page stays quiet.** The gate keeps the browser's side of the WebSocket open, so the page does not try to reconnect and wake the copy. When the copy opens again, the page is told to reconnect.
6. **Never too many.** Copies open one at a time, and the number of awake copies has a limit, by the memory of the computer. The one unused for longest gives its place. A copy that is answering is never closed.
7. **Nothing is left behind.** If the gate itself is killed, the next one ends what it left. A deleted worktree loses its address by itself.

## Why not one Node process for every copy?

We tried it. Measured with four copies of a real Next.js 16.5 app, on a Linux machine with 4 cores and 16 GB:

| | Memory |
| --- | --- |
| four processes, first open | 4,270 MB |
| one process, first open | 2,084 MB |
| one process, after closing and opening one copy three times | 3,739 MB |
| **four processes, opened again from the disk cache** | **2,045 MB** |

Next.js keeps state that belongs to the whole process. Closing one copy made the others answer 500 and did not give its memory back, and every copy shared one `process.env` and one working folder. A process that leaves gives everything back. The gate itself uses about 42 MB.

What the copies can share is the compiled work. Since Next.js 16.3 a new worktree can start from the cache of another one, with hard links:

```ts
// next.config.ts
experimental: {
  turbopackSeedCacheFromWorktree: true
}
```

In the same app, the first open of a new worktree went from 16.7 s to 5.1 s, and the processor time from 34.3 s to 9.4 s.

## Commands

| Command | What it does |
| --- | --- |
| `one-dev-server up [--name <copy>]` | gives this folder an address and prints it |
| `one-dev-server ls` | shows every copy, awake or asleep, and its memory |
| `one-dev-server logs [<copy>]` | prints what the server said |
| `one-dev-server sleep [<copy>]` | puts a copy to sleep now |
| `one-dev-server rm [<copy>]` | forgets a copy |
| `one-dev-server stop` | closes every copy and the gate |

`--json` gives an answer for scripts. Run it from any folder inside the copy.

## Next.js

Nothing to configure. The gate runs the project's own `next dev`, with the disk cache that Turbopack keeps by default since Next.js 16.1, so opening again takes a few seconds.

## Any other server

Say how it starts, in `package.json` or in `one-dev-server.json`:

```json
{
  "oneDevServer": { "command": "vite --port {port} --strictPort" }
}
```

The server must listen on `{port}`. The same number is in the variable `PORT`, so a server that reads it, as a NestJS app does, needs only its command:

```json
{
  "oneDevServer": { "command": "nest start --watch" }
}
```

If the server needs a helper, name it. It opens first and closes together:

```json
{
  "oneDevServer": {
    "services": { "api": "node mock-api.mjs --port {port}" },
    "command": "next dev --port {port}",
    "env": { "API_URL": "{api.url}" }
  }
}
```

| Word | Becomes |
| --- | --- |
| `{port}` | the port the server must listen on |
| `{url}`, `{host}` | the address of the copy |
| `{name}` | the name of the copy |
| `{api.port}`, `{api.url}` | where the helper `api` listens |

The server does not receive the variables of the terminal that ran `up`. Put what it needs in the project's `.env` files or in `env`.

A server that runs jobs or reads a queue does that whenever it is awake. Do not put one behind an address if it talks to a real system.

## Settings

`~/.one-dev-server/settings.json`:

| Name | Default | Meaning |
| --- | --- | --- |
| `port` | 4400 | port of every address |
| `mostAwake` | one for each 4 GB of memory, from 2 to 8 | how many copies may be awake |
| `sleepAfterMinutes` | 2 | quiet time before sleep |
| `sleepWithTabMinutes` | 10 | the same, with a page open |

Run `one-dev-server stop` after a change.

## Good to know

- Chrome, Edge and Firefox open `*.localhost` without any setup. For a tool that does not, call `http://127.0.0.1:4400` with the header `Host: <copy>.<project>.localhost:4400`.
- When a copy wakes under an open page, Next.js reloads that page once.
- The server sees `localhost` and its own port. A redirect to that port is sent back to the address of the copy.
- A check like `location.hostname === 'localhost'` in the browser is false at these addresses. Use `hostname.endsWith('localhost')`.
- A page that asks for data on a timer keeps its copy awake.
- The gate listens only on this computer and answers only to `.localhost` addresses.

## Agents

`skills/one-dev-server/SKILL.md` teaches a coding agent to use the address instead of starting its own server.

## Development

`npm test` runs the gate against small servers. `npm run test:next` and `npm run test:any` open real Next.js, NestJS and Vite projects in Chrome. The page lives in `site/` and runs behind its own gate: `cd site && npm ci --ignore-scripts && one-dev-server up`.

## License

Apache-2.0
