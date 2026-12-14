/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Vitest forked workers run with Node/V8's native `--disallow-code-generation-from-strings` flag
 * (the same flag Kibana runs with in production), blocking `eval()`, `new Function()`, function
 * constructors, `AsyncFunction`, and `GeneratorFunction` at the engine level without a JS shim.
 *
 * Also sets `globalThis.__zod_globalConfig.jitless = true` so Zod v4 skips its JIT probe
 * deterministically regardless of import order.
 */
const globalRecord = globalThis as Record<PropertyKey, unknown>;
const existingZodConfig = (globalRecord.__zod_globalConfig ?? {}) as Record<string, unknown>;
globalRecord.__zod_globalConfig = Object.assign(existingZodConfig, { jitless: true });
