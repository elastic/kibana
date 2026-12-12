/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { vi, type Mocked } from 'vitest';
type Agent = import('elastic-apm-node').Agent;
type Transaction = import('elastic-apm-node').Transaction;

const transaction: Mocked<Transaction> = {
  addLabels: vi.fn().mockReturnValue(true),
  addLink: vi.fn(),
  addLinks: vi.fn(),
  ensureParentId: vi.fn().mockReturnValue(''),
  setLabel: vi.fn().mockReturnValue(true),
  setOutcome: vi.fn(),
  setType: vi.fn(),
  startSpan: vi.fn().mockReturnValue(null),
  end: vi.fn(),
  ids: {
    'trace.id': '00000000000000000000000000000000',
    'transaction.id': '0000000000000000',
  },
  traceparent: '00-00000000000000000000000000000000-0000000000000000-00',
  name: 'Mock Transaction',
  result: '',
  outcome: 'unknown',
  type: null,
} as unknown as Mocked<Transaction>;

/**
 * `elastic-apm-node` patches the runtime at import time, so unit tests
 * resolve it to this lightweight Vitest mock instead.
 */
const agent: Mocked<Agent> = {
  start: vi.fn().mockImplementation(() => agent),
  isStarted: vi.fn().mockReturnValue(false),
  getServiceName: vi.fn().mockReturnValue('mock-service'),
  getServiceVersion: vi.fn().mockReturnValue('1.0'),
  getServiceEnvironment: vi.fn().mockReturnValue('env'),
  getServiceNodeName: vi.fn().mockReturnValue('mock-node-name'),
  setFramework: vi.fn(),
  addPatch: vi.fn(),
  removePatch: vi.fn(),
  clearPatches: vi.fn(),
  lambda: vi.fn(),
  handleUncaughtExceptions: vi.fn(),
  captureError: vi.fn(),
  currentTraceparent: null,
  currentTraceIds: {},
  startTransaction: vi.fn().mockReturnValue(transaction),
  setTransactionName: vi.fn(),
  endTransaction: vi.fn(),
  currentTransaction: null,
  startSpan: vi.fn(),
  currentSpan: null,
  setLabel: vi.fn().mockReturnValue(false),
  setGlobalLabel: vi.fn(),
  addLabels: vi.fn().mockReturnValue(false),
  setUserContext: vi.fn(),
  setCustomContext: vi.fn(),
  addFilter: vi.fn(),
  addErrorFilter: vi.fn(),
  addSpanFilter: vi.fn(),
  addTransactionFilter: vi.fn(),
  addMetadataFilter: vi.fn(),
  flush: vi.fn(),
  destroy: vi.fn().mockResolvedValue(undefined),
  registerMetric: vi.fn(),
  setTransactionOutcome: vi.fn(),
  setSpanOutcome: vi.fn(),
  middleware: {
    connect: vi.fn().mockReturnValue(vi.fn()),
  },
  logger: {
    fatal: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
  },
} as unknown as Mocked<Agent>;

export default agent;
