# one-dev-server

One address for every copy of your project. A copy wakes when you open it and sleeps when nobody looks.

Coding agents work in parallel, each one in its own worktree. Each worktree starts its own `next dev`, on its own port, and nobody turns it off. Ten agents later the computer has ten servers, most of them idle.

`one-dev-server` puts one small gate in front of all of them:

```
$ cd ~/shop            && ods up
http://main.shop.localhost:4400
$ cd ~/shop-new-cart   && ods up
http://shop-new-cart.shop.localhost:4400
```

`ods up` only gives the folder an address. The server starts when the address is opened.

## How it works

- **Wake on open.** The gate holds the first request, starts the server on a free port, and passes the request on.
- **One at a time.** Two copies never compile their first page together. The second waits for the first answer.
- **Sleep when quiet.** Two minutes after the last request the server is closed and all its memory goes back to the computer. With a page still open, it waits ten minutes without any edit or click.
- **Forgotten pages stay quiet.** When a copy sleeps, the gate keeps the live reload connection of the open page, so the page does not try to reconnect and wake it. When the copy opens again, the page is told to reconnect.
- **Never too many.** The number of awake copies has a limit, by the memory of the computer. The one unused for longest gives its place. A copy that is answering is never closed.
- **Nothing left behind.** Each server runs in its own process group and is closed as a whole. If the gate itself is killed, the next one ends what it left. A deleted worktree loses its address by itself.

## Install

Node 22 or newer. macOS or Linux.

It is not on npm yet, and the name `ods` there belongs to another package: do not run `npx ods`. Clone this repository at a tag and run `src/cli.mjs`, or link it as `ods`:

```
git clone --depth 1 --branch v0.1.3 https://github.com/arvoreeducacao/one-dev-server.git
npm install --global ./one-dev-server
```

## Commands

| Command | What it does |
| --- | --- |
| `ods up [--name <copy>]` | gives this folder an address and prints it |
| `ods ls` | shows every copy, awake or asleep, and its memory |
| `ods logs [<copy>]` | prints what the server said |
| `ods sleep [<copy>]` | puts a copy to sleep now |
| `ods rm [<copy>]` | forgets a copy |
| `ods stop` | closes every copy and the gate |

`--json` gives an answer for scripts. Run it from any folder inside the copy.

## Next.js

Nothing to configure. The gate runs the project's own `next dev`, with the disk cache that Turbopack keeps by default since Next.js 16.1, so opening again takes a few seconds.

## Any other server

Say how it starts, in `package.json` or in `one-dev-server.json`:

```json
{
  "oneDevServer": {
    "command": "nest start --watch",
    "env": { "PORT": "{port}", "PUBLIC_URL": "{url}" }
  }
}
```

The server must listen on `{port}`. If it needs a helper, name it, and it opens first and closes together:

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

The server does not receive the variables of the terminal that ran `ods up`. Put what it needs in the project's `.env` files or in `env`.

A server that runs jobs or reads a queue does that whenever it is awake. Do not put one behind an address if it talks to a real system.

## Settings

`~/.one-dev-server/settings.json`:

| Name | Default | Meaning |
| --- | --- | --- |
| `port` | 4400 | port of every address |
| `mostAwake` | one for each 4 GB of memory, from 2 to 8 | how many copies may be awake |
| `sleepAfterMinutes` | 2 | quiet time before sleep |
| `sleepWithTabMinutes` | 10 | the same, with a page open |

Run `ods stop` after a change.

## Good to know

- Chrome, Edge and Firefox open `*.localhost` without any setup. For a tool that does not, call `http://127.0.0.1:4400` with the header `Host: <copy>.<project>.localhost:4400`.
- When a copy wakes under an open page, Next.js reloads that page once.
- The server sees `localhost` and its own port. A redirect to that port is sent back to the address of the copy.
- A check like `location.hostname === 'localhost'` in the browser is false at these addresses. Use `hostname.endsWith('localhost')`.
- A page that asks for data on a timer keeps its copy awake.
- The package has no dependencies and runs nothing when it is installed.
- The gate listens only on this computer and answers only to `.localhost` addresses.

## Agents

`skills/one-dev-server/SKILL.md` teaches a coding agent to use the address instead of starting its own server.

## License

Apache-2.0
