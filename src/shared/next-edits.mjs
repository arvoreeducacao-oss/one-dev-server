const HOT = 'dist/server/dev/hot-reloader-turbopack.js'
const ROUTES = 'dist/server/lib/router-utils/setup-dev-bundler.js'
const ISSUES = 'dist/shared/lib/turbopack/utils.js'
const PAGES = 'dist/server/dev/turbopack-utils.js'

const EDITS = [
  {
    file: HOT,
    from: [`const clientStates = new WeakMap();`],
    to: `const clientStates = new WeakMap();
    const shared = globalThis[Symbol.for('one-dev-server')];
    shared.entries = ()=>currentEntrypoints.app;
    const copyOfPage = (page)=>page.split('/')[1] || null;
    const { copyOfKey } = shared;
    const meets = (one, other)=>one === null || other === null || one === other;
    const seenBy = (copy, all = currentEntryIssues)=>[...all].filter(([key])=>meets(copy, copyOfKey(key))).map(([key, issues])=>[key, new Map([...issues].filter(([, issue])=>shared.concerns(copy, issue)))]);
    const changedCopies = new Set();
    const copiesToReload = new Set();`
  },
  {
    file: HOT,
    from: [`function notifyServerComponentChanges() { if (hasCompilationErrors()) return;`],
    to: `function notifyServerComponentChanges(copy = null) {
        if (hasCompilationErrors(copy)) return;
        if (copiesToReload.delete(copy)) {
            shared.reloaded(copy);
            for (const client of [...clientsWithoutHtmlRequestId, ...clientsByHtmlRequestId.values()]) {
                const state = clientStates.get(client);
                if (state && state.copy === copy) state.turbopackUpdates.length = 0;
            }
            sendHmr('moved', { type: _hotreloadertypes.HMR_MESSAGE_SENT_TO_BROWSER.RELOAD_PAGE, data: 'files of this copy moved' }, copy);
            return;
        }`
  },
  {
    file: HOT,
    from: [`type: _hotreloadertypes.HMR_MESSAGE_SENT_TO_BROWSER.SERVER_COMPONENT_CHANGES }); } // Each announcement`],
    to: `type: _hotreloadertypes.HMR_MESSAGE_SENT_TO_BROWSER.SERVER_COMPONENT_CHANGES
        }, copy);
    }
    // Each announcement`
  },
  {
    file: HOT,
    from: [
      `function handleServerComponentChanges() { pendingServerComponentChanges = true;`,
      `function handleServerComponentChanges() { if (updateInProgress) { pendingServerComponentChanges = true; } else { notifyServerComponentChanges(); }`
    ],
    to: [
      `function handleServerComponentChanges(copy = null, page = null) {
        if (page !== null && shared.hasMoved(copy, page)) copiesToReload.add(copy);
        pendingServerComponentChanges = true;
        changedCopies.add(copy);`,
      `function handleServerComponentChanges(copy = null, page = null) {
        if (page !== null && shared.hasMoved(copy, page)) copiesToReload.add(copy);
        if (updateInProgress) {
            pendingServerComponentChanges = true;
            changedCopies.add(copy);
        } else {
            notifyServerComponentChanges(copy);
        }`
    ]
  },
  {
    file: HOT,
    from: [`pendingServerComponentChanges = false; notifyServerComponentChanges();`],
    to: `pendingServerComponentChanges = false;
            const changed = changedCopies.has(null) ? [null] : [...changedCopies];
            changedCopies.clear();
            for (const copy of changed) notifyServerComponentChanges(copy);`
  },
  {
    file: HOT,
    from: [`function hasCompilationErrors() { for (const [, issueMap] of currentEntryIssues){`],
    to: `function hasCompilationErrors(copy = null) {
        for (const [, issueMap] of seenBy(copy)){`
  },
  {
    file: HOT,
    from: [`if (hasCompilationErrors()) { // During compilation errors we want to delay the HMR events until errors are fixed
            return; } for (const client of [`],
    to: `clients: for (const client of [`
  },
  {
    file: HOT,
    from: [`if (!state) { continue; } for (const [, issueMap] of state.clientIssues){`],
    to: `if (!state || hasCompilationErrors(state.copy)) {
                continue;
            }
            for (const [, issueMap] of seenBy(state.copy, state.clientIssues)){`
  },
  {
    file: HOT,
    from: [`// During compilation errors we want to delay the HMR events until errors are fixed
                    return; } } for (const message of state.messages.values()){`],
    to: `// During compilation errors we want to delay the HMR events until errors are fixed
                    continue clients;
                }
            }
            for (const message of state.messages.values()){`
  },
  {
    file: HOT,
    from: [`const payload = JSON.stringify(action); for (const client of [ ...clientsWithoutHtmlRequestId, ...clientsByHtmlRequestId.values() ]){ client.send(payload);`],
    to: `const payload = JSON.stringify(action);
            const { ADDED_PAGE, REMOVED_PAGE } = _hotreloadertypes.HMR_MESSAGE_SENT_TO_BROWSER;
            const copy = [ADDED_PAGE, REMOVED_PAGE].includes(action.type) ? copyOfPage(action.data[0]) : null;
            for (const client of [...clientsWithoutHtmlRequestId, ...clientsByHtmlRequestId.values()]) {
                if (!meets(copy, clientStates.get(client)?.copy ?? null)) continue;
                client.send(payload);`
  },
  { file: HOT, from: [`const sendHmr = (id, message)=>{`], to: `const sendHmr = (id, message, copy = copyOfKey(id))=>{` },
  {
    file: HOT,
    from: [`var _clientStates_get; (_clientStates_get = clientStates.get(client)) == null ? void 0 : _clientStates_get.messages.set(id, message);`],
    to: `const state = clientStates.get(client);
            if (state && meets(copy, state.copy)) state.messages.set(id, message.hmrVersion === undefined ? message : { ...message, hmrVersion: shared.versionOf(state.copy) });`
  },
  {
    file: HOT,
    from: [`function markClientHmrChange() { if (!clientHmrEventHappened) { clientHmrVersion++; clientHmrEventHappened = true; } }`],
    to: `function markClientHmrChange(copy) {
        shared.changed(copy);
    }`
  },
  {
    file: HOT,
    from: [`// Pages already observes client output before a browser subscribes.
            markClientHmrChange();`],
    to: `markClientHmrChange(copy);`
  },
  {
    file: HOT,
    from: [`markClientHmrChange(); message.hmrVersion = String(clientHmrVersion);`],
    to: `markClientHmrChange(copy);
            message.hmrVersion = shared.versionOf(copy);`
  },
  {
    file: HOT,
    from: [`// still receive ordinary CSS/JS HMR through their chunk subscriptions.
                    markClientHmrChange();`],
    to: `markClientHmrChange(copyOfKey(key));`
  },
  { file: HOT, from: [`function sendTurbopackMessage(payload) {`], to: `function sendTurbopackMessage(payload, copy) {` },
  {
    file: HOT,
    from: [`var _clientStates_get; (_clientStates_get = clientStates.get(client)) == null ? void 0 : _clientStates_get.turbopackUpdates.push(payload); } markClientHmrChange();`],
    to: `const state = clientStates.get(client);
            if (state && meets(copy, state.copy)) state.turbopackUpdates.push(payload);
        }
        markClientHmrChange(copy);`
  },
  { file: HOT, from: [`const initial = await subscription.next();`], to: `const initial = await shared.subscribes(state.page, subscription.next());` },
  { file: HOT, from: [`clientStates.delete(client);`], to: `shared.closes(clientStates.get(client)?.page);
                    clientStates.delete(client);` },
  { file: HOT, from: [`sendTurbopackMessage(initial.value.value);`], to: `sendTurbopackMessage(initial.value.value, state.copy);` },
  { file: HOT, from: [`sendTurbopackMessage(data.value);`], to: `sendTurbopackMessage(data.value, state.copy);` },
  { file: HOT, from: [`data: state.turbopackUpdates, hmrVersion: String(clientHmrVersion)`], to: `data: state.turbopackUpdates, hmrVersion: shared.versionOf(state.copy)` },
  { file: HOT, from: [`parsedData.hmrVersion !== String(clientHmrVersion)`], to: `shared.isStale(clientStates.get(client).page, parsedData.hmrVersion)` },
  { file: HOT, from: [`sessionId, hmrVersion: String(clientHmrVersion)`], to: `sessionId, hmrVersion: shared.versionOf(clientStates.get(client)?.copy)` },
  { file: HOT, from: [`return String(clientHmrVersion);`], to: `return shared.renderedAs(shared.asking());` },
  { file: HOT, from: [`hmrEventHappened = false; } clientHmrEventHappened = false;`], to: `hmrEventHappened = false;
                        }
                        shared.settled();` },
  { file: HOT, from: [`case 'start': { updateInProgress = true;`], to: `case 'start':
                    {
                        updateInProgress = true;
                        shared.starts();` },
  {
    file: HOT,
    from: [`clientStates.set(client, { clientIssues,`],
    to: `const copy = req.headers['x-one-dev-copy'] ?? null;
                clientStates.set(client, {
                    copy,
                    page: shared.opens(copy, ()=>sendToClient(client, { type: _hotreloadertypes.HMR_MESSAGE_SENT_TO_BROWSER.RELOAD_PAGE, data: 'an edit came while this page opened' })),
                    clientIssues,`
  },
  {
    file: HOT,
    from: [`const errors = []; for (const entryIssues of currentEntryIssues.values()){ for (const issue of entryIssues.values()){`],
    to: `const errors = [];
                for (const [, entryIssues] of seenBy(copy)){
                    for (const issue of entryIssues.values()){`
  },
  {
    file: HOT,
    from: [`for (const entryIssues of currentEntryIssues.values()){ for (const issue of entryIssues.values()){ if (issue.severity !== 'warning') { const message =`],
    to: `const copy = currentEntrypoints.app.size > 0 && !page.startsWith('/_') ? copyOfPage(page) : null;
            for (const [, entryIssues] of seenBy(copy)){
                for (const issue of entryIssues.values()){
                    if (issue.severity !== 'warning') {
                        const message =`
  },
  {
    file: HOT,
    from: [`handleServerComponentChanges,`],
    to: `handleServerComponentChanges: ()=>isInsideAppDir ? handleServerComponentChanges(copyOfPage(page), page) : handleServerComponentChanges(),`
  },
  { file: HOT, from: [`addErrors(errors, currentEntryIssues);`], to: `` },
  {
    file: HOT,
    from: [`const clientErrors = new Map(errors);`],
    to: `const clientErrors = new Map(errors);
                            addErrors(clientErrors, new Map(seenBy(state.copy)));`
  },
  { file: HOT, from: [`addErrors(clientErrors, state.clientIssues);`], to: `addErrors(clientErrors, new Map(seenBy(state.copy, state.clientIssues)));` },
  {
    file: ROUTES,
    from: [`const knownFiles = wp.getTimeInfoEntries();`],
    to: `const knownFiles = wp.getTimeInfoEntries();
            globalThis[Symbol.for('one-dev-server')].lookAgain(appDir, knownFiles);`
  },
  {
    file: ROUTES,
    from: [`const { appFiles, pageFiles, staticMetadataFiles } = opts.fsChecker; appFiles.clear(); pageFiles.clear(); staticMetadataFiles.clear();`],
    to: `const { pageFiles } = opts.fsChecker;
            const appFiles = new Set();
            const staticMetadataFiles = new Map();
            pageFiles.clear();`
  },
  {
    file: ROUTES,
    from: [`opts.fsChecker.dynamicRoutes = sortedRoutes.map(`],
    to: `opts.fsChecker.appFiles.clear();
                for (const one of appFiles) opts.fsChecker.appFiles.add(one);
                opts.fsChecker.staticMetadataFiles.clear();
                for (const [key, value] of staticMetadataFiles) opts.fsChecker.staticMetadataFiles.set(key, value);
                opts.fsChecker.dynamicRoutes = sortedRoutes.map(`
  },
  { file: ROUTES, from: [`let enabledTypeScript = await verifyTypeScript(opts);`], to: `let enabledTypeScript = true;` },
  { file: ROUTES, from: [`if (enabledTypeScript) { var _nextConfig_experimental;`], to: `if (false) { var _nextConfig_experimental;` },
  {
    file: ROUTES,
    from: [`wp.watch({`],
    to: `globalThis[Symbol.for('one-dev-server')].readRoutes = ()=>Promise.all(wp.listeners('aggregated').map((one)=>one()));
        wp.watch({`
  },
  {
    file: ISSUES,
    from: [`for (const issue of result.issues){ if (issue.severity !== 'error' && issue.severity !== 'fatal'`],
    to: `const shared = globalThis[Symbol.for('one-dev-server')];
    for (const issue of result.issues){
        if (shared && !shared.concerns(shared.copyOfKey(key), issue)) continue;
        if (issue.severity !== 'error' && issue.severity !== 'fatal'`
  },
  {
    file: PAGES,
    from: [`if (change.issues.some((issue)=>issue.severity === 'error')) {`],
    to: `const { concerns, copyOfKey } = globalThis[Symbol.for('one-dev-server')];
                        if (change.issues.some((issue)=>issue.severity === 'error' && concerns(copyOfKey(key), issue))) {`
  }
]

export const EDITED = [HOT, ROUTES, ISSUES, PAGES]

const shapeOf = (text) => new RegExp(text.trim().split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g')

export const editNext = (file, source) => EDITS.filter((edit) => edit.file === file).reduce((text, { from, to }) => {
  const at = from.findIndex((one) => [...text.matchAll(shapeOf(one))].length === 1)
  if (at < 0) throw new Error(`no single place for "${from[0].trim().replace(/\s+/g, ' ').slice(0, 70)}"`)
  return text.replace(shapeOf(from[at]), () => (Array.isArray(to) ? to[at] : to))
}, source)
