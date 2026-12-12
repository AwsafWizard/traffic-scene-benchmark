// Lets offline benchmark scripts import src/server modules: "server-only" throws
// outside Next's server build, so resolve it to a harmless built-in instead.
// Use: npx tsx --import ./scripts/bench/server-only.mjs scripts/bench/<script>.mts
import { registerHooks } from "node:module";

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "server-only" ? { url: "node:path", shortCircuit: true } : next(specifier, context),
});
