/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import type { DrawHtml } from '../drawing';
import type { DrawMessage, DrawReply, DrawRequest, HostReply } from './protocol';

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
  /** How many draws may be running or waiting; a draw past this rejects. */
  maxPending?: number;
}

export interface RenderHost {
  drawHtml: DrawHtml;
  /** The running process's id, if one is running. */
  readonly pid: number | undefined;
  /** Stops the process; a draw after this rejects. */
  close(): Promise<void>;
}

interface Running {
  child: ChildProcess;
  /** Resolves once the process can draw. */
  ready: Promise<void>;
  /** Rejects when the process exits or can't be reached. */
  gone: Promise<never>;
}

/**
 * Draws in a forked process that alone loads the chart engine, one drawing at a time. A draw rejects when the
 * process dies or takes too long, and the next draw forks a new one.
 */
export const createRenderHost = ({
  heapMb = 256,
  timeoutMs = 60_000,
  idleMs = 60_000,
  maxPending = 8,
}: RenderHostOptions = {}): RenderHost => {
  let running: Running | undefined;
  let idle: NodeJS.Timeout | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let pending = 0;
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
    // A failed fork or send is an `error` event, which throws when nothing listens.
    const gone = new Promise<never>((_, reject) => {
      child.on('error', reject);
      child.once('exit', (code, signal) => {
        if (running?.child === child) {
          running = undefined;
        }
        reject(new Error(`the render process exited (${signal ?? code})`));
      });
    });
    gone.catch(() => undefined);
    const ready = new Promise<void>((resolve, reject) => {
      child.once('message', (reply: HostReply) =>
        reply.type === 'ready'
          ? resolve()
          : reject(new Error(reply.type === 'failed' ? reply.error : 'unexpected reply'))
      );
    });
    return { child, ready, gone };
  };

  const request = ({ child }: Running, job: DrawRequest) =>
    new Promise<DrawReply>((resolve, reject) => {
      const id = ++nextId;
      const onMessage = (reply: HostReply) => {
        if ('id' in reply && reply.id === id) {
          child.off('message', onMessage);
          resolve(reply);
        }
      };
      child.on('message', onMessage);
      const message: DrawMessage = { id, ...job };
      child.send(message, (error) => {
        if (error) {
          child.off('message', onMessage);
          reject(error);
        }
      });
    });

  const draw = async (job: DrawRequest): Promise<string> => {
    if (closed) {
      throw new Error('the render host is closed');
    }
    clearTimeout(idle);
    running ??= start();
    const current = running;
    let timer: NodeJS.Timeout | undefined;
    let reply: DrawReply;
    try {
      reply = await Promise.race([
        current.ready.then(() => request(current, job)),
        current.gone,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`the render process took over ${timeoutMs} ms`)),
            timeoutMs
          );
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
    // The process is healthy when it can't draw one composition, so it stays.
    if (reply.type === 'error') {
      throw new Error(reply.error);
    }
    return reply.output;
  };

  return {
    drawHtml: async (composition, options = {}) => {
      if (pending >= maxPending) {
        throw new Error('the render host is busy');
      }
      pending++;
      const drawn = queue.then(() => draw({ composition, options }));
      queue = drawn.catch(() => undefined);
      try {
        return await drawn;
      } finally {
        pending--;
      }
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
