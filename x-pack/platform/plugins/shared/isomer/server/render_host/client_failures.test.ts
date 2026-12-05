/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventEmitter } from 'node:events';
import { fork } from 'node:child_process';
import type { Composition } from '@elastic/isomer-sdk';
import { createRenderHost } from './client';

jest.mock('node:child_process', () => ({ fork: jest.fn() }));

const composition: Composition = { type: 'view', body: [] };

/** A child whose events the test drives, as a real one's `error` event throws when nothing listens. */
const forkChild = (script: (child: EventEmitter & { send: jest.Mock }) => void) => {
  const child = Object.assign(new EventEmitter(), {
    pid: 1,
    exitCode: null,
    signalCode: null,
    kill: jest.fn(),
    send: jest.fn(),
  });
  jest.mocked(fork).mockReturnValueOnce(child as never);
  setImmediate(() => script(child));
  return child;
};

describe('createRenderHost when its process cannot be reached', () => {
  it('rejects, rather than throws, when the fork fails', async () => {
    forkChild((child) => child.emit('error', new Error('spawn ENOMEM')));
    const host = createRenderHost();
    await expect(host.drawHtml(composition)).rejects.toThrow('spawn ENOMEM');
    expect(host.pid).toBeUndefined();
  });

  it('rejects, rather than throws, when the process is gone before the draw is sent', async () => {
    const child = forkChild(() => child.emit('message', { type: 'ready' }));
    child.send.mockImplementation((_message, callback) =>
      callback(Object.assign(new Error('Channel closed'), { code: 'ERR_IPC_CHANNEL_CLOSED' }))
    );
    const host = createRenderHost();
    await expect(host.drawHtml(composition)).rejects.toThrow('Channel closed');
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
  });
});
