// Keeps the defined resolver functions, so tests can call them: resolver.getPanelData({ context }).
export default class Resolver {
  constructor() {
    this.defs = {};
  }
  define(key, fn) {
    this.defs[key] = fn;
  }
  getDefinitions() {
    return this.defs;
  }
}
