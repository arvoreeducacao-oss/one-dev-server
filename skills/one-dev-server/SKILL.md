---
name: one-dev-server
description: Open a project's dev server through one shared address instead of starting another server. Use before running next dev, nest start, vite or any dev server, when a port is busy, when you work in a worktree, or when somebody asks to see the page you changed.
---

# One dev server

Other agents work on this computer too. Do not run `next dev`, `npm run dev` or another dev server yourself: each one stays in memory after you leave.

1. In the folder of your copy, run `one-dev-server up`. It prints the address of this copy and starts nothing.
2. Open that address. The server wakes on the first request. The first page of a new copy can take 20 seconds or more, because it compiles.
3. Edit the files. The open page changes by itself.
4. When you finish, leave. The copy sleeps alone.

If the page does not open, run `one-dev-server logs`. If the answer says that the server did not open, fix the reason and open the address again.

If the command does not exist, install it with `npm install --global @arvoretech/one-dev-server`, or ask how the team installs it. Do not run `npx one-dev-server`: the package is `@arvoretech/one-dev-server`, and the short name on npm is not ours.

Useful:

- `one-dev-server ls` shows every copy and the server that it uses. Do not close a copy that is not yours.
- `one-dev-server sleep` closes the server of this folder now. Use it after you change `.env`, `next.config` or the dependencies, then open the address again. In a shared server it takes out only this copy.
- With `curl`, use a long limit: `curl --max-time 180 <address>`.

If the project has `"shared": true` in `oneDevServer`, one Next.js process serves all the copies:

- Do not install the dependencies in your copy if they are the same as in the main folder. The server uses the ones that are there. Install them only if you changed `package.json` or the lockfile, or if `one-dev-server ls` says that no copy has them: then one copy installs, and the others use it.
- An error, a reload or an edit of another copy does not reach your page. Look for the cause of an error in your own files first.
- The logs of the server show the lines of all the copies. The paths have the form `.one-dev-server/<key>/v/<version>/src/...`: the file to edit is `src/...` in your copy, never the one inside `.one-dev-server`.

Without `shared`, install the dependencies in the copy before you open the address.

If `one-dev-server up` says the folder is not a Next.js project, the project must say how it starts. Read its `package.json` first: a server that runs jobs, reads queues or talks to a production system must not go behind an address without the owner's word.
