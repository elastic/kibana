/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// On CI, test console output adds excessive log volume without diagnostic benefit.
const noop = (): void => {};
const targetConsole = Reflect.get(globalThis, 'console') as unknown as Record<string, unknown>;
Reflect.set(targetConsole, 'log', noop);
Reflect.set(targetConsole, 'error', noop);
Reflect.set(targetConsole, 'warn', noop);
