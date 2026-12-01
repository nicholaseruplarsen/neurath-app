// Values of modules that aren't part of this release (see the stubs that import this).

export function removed(name: string): any {
  const inert = (path: string): any =>
    new Proxy(function () {}, {
      get: (_t, key) => (typeof key === 'symbol' || key === 'then' || key === 'toJSON' ? undefined : key === 'toString' ? () => '' : inert(`${path}.${String(key)}`)),
      set: () => true,
      apply: () => undefined,
      construct: () =>
        new Proxy({}, { get: (_t, key) => (typeof key === 'symbol' || key === 'then' || key === 'toJSON' ? undefined : inert(`${path}#${String(key)}`)), set: () => true })
    })
  return inert(name)
}
