/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

describe('parseSources', () => {
  afterEach(() => {
    jest.resetModules();
    jest.dontMock('worker_threads');
  });

  it('returns sources from the worker', async () => {
    const { parseSources, stopParseWorker } = await import('./parse_worker');
    expect((await parseSources('FROM a, b | LIMIT 1'))?.sources).toEqual(['a', 'b']);
    stopParseWorker();
  });

  it('resolves undefined when the worker cannot be created', async () => {
    jest.doMock('worker_threads', () => ({
      Worker: jest.fn(() => {
        throw new Error('boom');
      }),
    }));
    const { parseSources } = await import('./parse_worker');
    const issues: string[] = [];
    expect(await parseSources('FROM a', (m) => issues.push(m))).toBeUndefined();
    expect(issues).toHaveLength(1);
  });

  it('resolves undefined when the worker exits before it is ready', async () => {
    jest.doMock('worker_threads', () => {
      const { EventEmitter } = jest.requireActual('events');
      return {
        Worker: class extends EventEmitter {
          constructor() {
            super();
            setImmediate(() => this.emit('exit', 1));
          }
          unref() {}
          postMessage() {}
          terminate() {
            return Promise.resolve(1);
          }
        },
      };
    });
    const { parseSources } = await import('./parse_worker');
    expect(await parseSources('FROM a')).toBeUndefined();
  });
});
