/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import type { Drawer } from '../drawing';
import type { DrawMessage, DrawRequest, HostReply } from './protocol';

const entry = join(
  __dirname,
  'child',
  __filename.endsWith('.ts') ? 'main_src_harness.js' : 'main.js'
);

export interface RenderHostOptions {
  /** The process's V8 heap cap, in MB. */
  heapMb?: number;
  /** How long one draw may take, starting the process included, before the process is killed. */
  timeoutMs?: number;
  /** How long the process may sit idle before it exits. */
  idleMs?: number;
}

export interface RenderHost extends Drawer {
  /** The running process's id, if one is running. */
  readonly pid: number | undefined;
  /** Stops the process; a draw after this rejects. */
  close(): Promise<void>;
}

interface Running {
  child: ChildProcess;
  ready: Promise<void>;
}

/**
 * Draws in a forked process that alone loads the chart engine, one drawing at a time. A draw rejects when the
 * process dies or takes too long, and the next draw forks a new one.
 */
export const createRenderHost = ({
  heapMb = 256,
  timeoutMs = 60_000,
  idleMs = 60_000,
}: RenderHostOptions = {}): RenderHost => {
  let running: Running | undefined;
  let idle: NodeJS.Timeout | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let nextId = 0;
  let closed = false;

  const stop = (child: ChildProcess) => {
    if (running?.child === child) {
      running = undefined;
    }
    child.kill('SIGKILL');
  };

  const start = (): Running => {
    const child = fork(entry, [], {
      execArgv: ['--disallow-code-generation-from-strings', `--max-old-space-size=${heapMb}`],
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    child.on('exit', () => {
      if (running?.child === child) {
        running = undefined;
      }
    });
    const ready = new Promise<void>((resolve, reject) => {
      child.once('exit', (code, signal) =>
        reject(new Error(`the render process exited before it was ready (${signal ?? code})`))
      );
      child.once('message', (reply: HostReply) =>
        reply.type === 'ready'
          ? resolve()
          : reject(new Error(reply.type === 'failed' ? reply.error : 'unexpected reply'))
      );
    });
    return { child, ready };
  };

  const request = ({ child }: Running, job: DrawRequest) =>
    new Promise<string>((resolve, reject) => {
      const id = ++nextId;
      const onExit = (code: number | null, signal: string | null) =>
        reject(new Error(`the render process exited while drawing (${signal ?? code})`));
      const onMessage = (reply: HostReply) => {
        if (!('id' in reply) || reply.id !== id) {
          return;
        }
        child.off('exit', onExit);
        child.off('message', onMessage);
        if (reply.type === 'drawn') {
          resolve(reply.output);
        } else {
          reject(new Error(reply.error));
        }
      };
      child.once('exit', onExit);
      child.on('message', onMessage);
      const message: DrawMessage = { type: 'draw', id, ...job };
      child.send(message);
    });

  const draw = async (job: DrawRequest): Promise<string> => {
    if (closed) {
      throw new Error('the render host is closed');
    }
    clearTimeout(idle);
    running ??= start();
    const current = running;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        current.ready.then(() => request(current, job)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            stop(current.child);
            reject(new Error(`the render process took over ${timeoutMs} ms`));
          }, timeoutMs);
        }),
      ]);
    } catch (error) {
      stop(current.child);
      throw error;
    } finally {
      clearTimeout(timer);
      if (running === current) {
        idle = setTimeout(() => stop(current.child), idleMs);
        idle.unref();
      }
    }
  };

  return {
    drawHtml: (composition, options = {}) => {
      const drawn = queue.then(() => draw({ format: 'html', composition, options }));
      queue = drawn.catch(() => undefined);
      return drawn;
    },
    get pid() {
      return running?.child.pid;
    },
    close: async () => {
      closed = true;
      clearTimeout(idle);
      const child = running?.child;
      running = undefined;
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((resolve) => child.once('exit', resolve));
        child.kill('SIGKILL');
        await exited;
      }
    },
  };
};
