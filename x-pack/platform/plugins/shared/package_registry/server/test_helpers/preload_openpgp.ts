/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Loads openpgp for a Jest test that runs with a `document`, as the jsdom presets define one.
 * openpgp's Node build resolves its own path against `document.baseURI` when `document` exists,
 * and fails. Loading it once without `document` caches the Node build for the rest of the test
 * file, including the signature checks this plugin runs. Call it in `beforeAll`.
 */
export const preloadOpenpgp = async (): Promise<void> => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  if (descriptor === undefined) {
    await import('openpgp');
    return;
  }
  Reflect.deleteProperty(globalThis, 'document');
  try {
    await import('openpgp');
  } finally {
    Object.defineProperty(globalThis, 'document', descriptor);
  }
};
