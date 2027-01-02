import Module from 'node:module'

export const editModules = (edit) => {
  const { _compile: compile } = Module.prototype
  Module.prototype._compile = function (text, path, ...rest) {
    return compile.call(this, edit(path, text) ?? text, path, ...rest)
  }
}
