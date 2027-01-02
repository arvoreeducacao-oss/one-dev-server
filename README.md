# one-dev-server

One port for every worktree, and one Next.js process for all of them. A reverse proxy gives each worktree its own address. It starts the server when somebody opens the address, and stops it when nobody looks.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/arvoreeducacao-oss/one-dev-server/main/media/road-dark.webp">
  <img alt="Four worktrees each run their own next dev and use 5.4 GB. Then one process listens on port 4400, reads the Host header and passes every worktree to one next dev that uses 1.7 GB. Files that are equal in the worktrees are compiled once, an edit makes one new version and reloads only its worktree, and after two quiet minutes the server stops." src="https://raw.githubusercontent.com/arvoreeducacao-oss/one-dev-server/main/media/road-light.webp" width="1100">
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
npm install --global @arvoretech/one-dev-server
```

## How it works

1. **One process listens on `127.0.0.1:4400`.** Names that end in `.localhost` already point to your own computer, so every address reaches it. The `Host` header says which folder you want.
2. **The request waits.** If that copy has no server, the gate asks the system for a free port and runs the project's own command in the folder. When the port accepts a connection, the request goes through and the answer streams back. The project starts as a normal child process.
3. **WebSockets pass through.** Live reload works as it does on `localhost:3000`.
4. **Two quiet minutes and the server stops.** `SIGTERM` goes to its whole process group and the memory goes back to the computer. With a page still open, it waits ten minutes without any edit or click.
5. **A forgotten page stays quiet.** The gate keeps the browser's side of the WebSocket open, so the page does not try to reconnect and wake the copy. When the copy opens again, the page is told to reconnect.
6. **Never too many.** Copies open one at a time, and the number of awake copies has a limit, by the memory of the computer. The one unused for longest gives its place. A copy that is answering is never closed.
7. **Nothing is left behind.** If the gate itself is killed, the next one ends what it left. A deleted worktree loses its address by itself.

## One Next.js process for every worktree

Worktrees of one project are almost the same files. Ten of them still start ten `next dev`, and each one compiles and keeps the whole project in memory. With one line, they share a single `next dev`:

```json
{
  "oneDevServer": { "shared": true }
}
```

Each worktree keeps its own address, its own files and its own live reload. Only the first one needs `node_modules`: a worktree with the same dependencies opens without installing anything.

### How it works

1. **Every file is named by its content and by everything it imports.** It is what git does with a folder. Two worktrees with the same file, and with the same files under it, have the same name for it.
2. **The same name becomes one file.** The files of all the worktrees are written in one folder, `.one-dev-server/<key>/v/`, once for each name. The imports inside them point to the right version. Turbopack sees one project and compiles each version once.
3. **Each worktree has its own routes.** `app/<copy>/` holds only links to the route files of that worktree. The gate adds a header with the name of the copy, and a rewrite sends the request to the right routes. Your addresses do not change.
4. **An edit makes a new version of that file, and of the files that import it.** The rest stays shared, so Turbopack compiles only those. Back to the same content, back to the shared version.

`next`, its config, the dependencies and the `.env` files belong to the process. Worktrees where one of them is different get another process, by themselves.

### What it changes in Next.js

Nothing in `node_modules`, and nothing in your code. When this server starts, a few lines of four files of Next.js change in memory: an error, a reload or a new route of one worktree stays in the tabs of that worktree. Each change is tested with a list of versions, and it applies only when it finds exactly the code that it knows. With another version, `one-dev-server ls` says why, and each worktree goes back to its own server. Your build and your production never see any of this.

### When a worktree has its own server

It happens by itself, and `one-dev-server ls` gives the reason:

- the project has its own `command`, uses the Pages Router, or has no `app` folder;
- a dependency comes from a folder beside the project (`workspace:`, `file:`, `link:`);
- Tailwind CSS 3, Windows, or Node older than 22.15;
- a version of Next.js that we did not test yet;
- the shared process did not start, or could not take this worktree. It tries again after ten minutes.

Remove `"shared": true` and everything goes back to one server for each worktree.

### Good to know about it

- The first edit of a file that every page uses, like the root layout or the global styles, makes a new version of all the files above it. The open pages of that worktree compile once more, and the next edits of the same file are quick again.
- The first edit of a file that worktrees still share can reload the page of that worktree once. The next edits change it in place.
- When many worktrees save at the same moment, one process does the work of all of them. Each edit takes longer than it would in a server of its own.
- What a module keeps in memory, like a cache in a variable, is shared by the worktrees that use the same version of that file.
- The helpers in `services`, and the values of `env` with words like `{url}` and `{api.url}`, belong to each worktree. The code reads them from `process.env` while it answers a request.
- `setup` runs once before the process starts: `"setup": "node scripts/copy-assets.mjs"`.
- Git already ignores `.one-dev-server`. Add it to your `.gitignore` too, for the tools that read only that file.

## Commands

| Command | What it does |
| --- | --- |
| `one-dev-server up [--name <copy>]` | gives this folder an address and prints it |
| `one-dev-server ls` | shows every copy, awake or asleep, the server that it uses and the memory |
| `one-dev-server logs [<copy>]` | prints what the server said |
| `one-dev-server sleep [<copy>]` | puts a copy to sleep now. The others of a shared server stay awake |
| `one-dev-server rm [<copy>]` | forgets a copy |
| `one-dev-server stop` | closes every copy and the gate |

`--json` gives an answer for scripts. Run it from any folder inside the copy.

## Next.js

Nothing to configure. The gate runs the project's own `next dev`, with the disk cache that Turbopack keeps by default since Next.js 16.1, so opening again takes a few seconds.

To give all the worktrees the same process, add [`"shared": true`](#one-nextjs-process-for-every-worktree). Tested with Next.js 16.4.5 and 16.5.3.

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
| `leaveAfterMinutes` | 30 | how long a worktree that nobody opens stays in a shared server |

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

`npm test` runs the gate against small servers. `npm run test:shared`, `npm run test:next` and `npm run test:any` open real Next.js, NestJS and Vite projects in Chrome. The page lives in `site/` and runs behind its own gate: `cd site && npm ci --ignore-scripts && one-dev-server up`.

## License

Apache-2.0
