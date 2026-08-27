// $env/dynamic/private isn't resolvable outside a real SvelteKit build/dev
// context, so tests that import server modules using it (paths.ts, auth.ts)
// need this alias. Mirrors SvelteKit's real behavior: reads live
// process.env at call time, not just at import time.
export const env: Record<string, string | undefined> = process.env;
