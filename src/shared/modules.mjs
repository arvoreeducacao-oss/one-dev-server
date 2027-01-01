import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const base = pathToFileURL(join(process.env.ONE_DEV_SERVER_MODULES, 'package.json')).href
const PACKAGE = /^(?!node:)[\w@]/

registerHooks({
  resolve: (name, context, next) => {
    try {
      return next(name, context)
    } catch (error) {
      if (!PACKAGE.test(name)) throw error
      return next(name, { ...context, parentURL: base })
    }
  }
})
