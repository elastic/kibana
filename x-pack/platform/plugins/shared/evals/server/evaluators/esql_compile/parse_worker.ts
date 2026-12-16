/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Worker } from 'worker_threads';

export interface ParsedSources {
  sources: string[];
  hasErrors: boolean;
}

// The ES|QL parser is synchronous and can take seconds on adversarial input, so it runs in a
// worker that is terminated at the cut-off. The body is plain JS (no TS or Kibana setup, so it
// boots in ~50 ms in source, dist and jest) and loads the package by absolute path.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('worker_threads');
const { Parser, Walker } = require(workerData.esqlPath);
parentPort.on('message', ({ id, query }) => {
  try {
    const { root, errors } = Parser.parse(query);
    const sources = [];
    Walker.walk(root, { visitSource: (node) => sources.push(node.name) });
    parentPort.postMessage({ id, sources, hasErrors: errors.length > 0 });
  } catch (e) {
    parentPort.postMessage({ id, failed: true });
  }
});
parentPort.postMessage({ ready: true });
`;

const STARTUP_TIMEOUT_MS = 5000;
export const PARSE_TIMEOUT_MS = 200;

interface Reply {
  ready?: boolean;
  id?: number;
  failed?: boolean;
  sources?: string[];
  hasErrors?: boolean;
}

interface Slot {
  worker: Worker;
  ready: Promise<boolean>;
  dispose: () => void;
}

let slot: Slot | undefined;
let nextId = 0;
// Settles the request in flight when the worker dies or is terminated.
let failPending: (() => void) | undefined;

const createSlot = (): Slot => {
  const worker = new Worker(WORKER_SOURCE, {
    eval: true,
    workerData: { esqlPath: require.resolve('@elastic/esql') },
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32 },
  });
  worker.unref();
  let onReady: (ok: boolean) => void = () => {};
  const ready = new Promise<boolean>((resolve) => {
    onReady = resolve;
  });
  const timer = setTimeout(() => onReady(false), STARTUP_TIMEOUT_MS);
  const dispose = () => {
    clearTimeout(timer);
    if (slot?.worker === worker) slot = undefined;
    failPending?.();
    worker.removeAllListeners();
    worker.on('error', () => {});
    worker.terminate().catch(() => {});
  };
  worker.once('message', (m: Reply) => {
    clearTimeout(timer);
    onReady(Boolean(m.ready));
  });
  worker.on('error', () => {
    onReady(false);
    dispose();
  });
  worker.on('exit', () => {
    onReady(false);
    dispose();
  });
  return { worker, ready, dispose };
};

/**
 * Parses in the worker; resolves undefined when the worker fails to start, crashes or misses
 * the cut-off (the worker is then terminated and the next call boots a fresh one).
 */
export const parseSources = async (
  query: string,
  onIssue: (message: string) => void = () => {}
): Promise<ParsedSources | undefined> => {
  try {
    slot = slot ?? createSlot();
    const current = slot;
    if (!(await current.ready)) {
      onIssue('ES|QL parse worker did not start');
      current.dispose();
      return undefined;
    }
    const id = nextId++;
    return await new Promise<ParsedSources | undefined>((resolve) => {
      const finish = (value?: ParsedSources) => {
        clearTimeout(timer);
        current.worker.off('message', onMessage);
        failPending = undefined;
        resolve(value);
      };
      const onMessage = (m: Reply) => {
        if (m.id !== id) return;
        finish(
          m.failed ? undefined : { sources: m.sources ?? [], hasErrors: Boolean(m.hasErrors) }
        );
      };
      const timer = setTimeout(() => {
        onIssue(`ES|QL parse exceeded ${PARSE_TIMEOUT_MS} ms; query skipped`);
        finish(undefined);
        current.dispose();
      }, PARSE_TIMEOUT_MS);
      failPending = () => finish(undefined);
      current.worker.on('message', onMessage);
      current.worker.postMessage({ id, query });
    });
  } catch (err) {
    onIssue(`ES|QL parse worker failed: ${(err as Error).message}`);
    slot?.dispose();
    return undefined;
  }
};

/** Stops the shared worker (used by tests to simulate a cold start). */
export const stopParseWorker = (): void => slot?.dispose();
