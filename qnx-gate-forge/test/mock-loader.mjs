// Points the Forge packages at the in-memory fakes, so src/index.js can be tested with plain Node.
import { register } from "node:module";

const fakes = {
  "@forge/api": new URL("./fake-forge.mjs", import.meta.url).href,
  "@forge/kvs": new URL("./fake-forge.mjs", import.meta.url).href,
  "@forge/resolver": new URL("./fake-resolver.mjs", import.meta.url).href,
};
const hooks = `
const fakes = ${JSON.stringify(fakes)};
export async function resolve(specifier, context, next) {
  if (fakes[specifier]) return { url: fakes[specifier], shortCircuit: true };
  return next(specifier, context);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));
