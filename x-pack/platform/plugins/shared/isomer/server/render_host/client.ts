/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import type { Composition } from '@elastic/isomer-sdk';
import type { MapGeometry } from '@kbn/isomer-primitives-maps';
import type { Drawer } from '../drawing';
import type { DrawMessage, HostMemory, HostReply } from './protocol';

const entry = join(
  __dirname,
  'child',
  __filename.endsWith('.ts') ? 'main_src_harness.js' : 'main.js'
);

/** Few arenas and an early trim: glibc otherwise keeps freed raster buffers, and resident memory climbs draw over draw. */
const GLIBC_MALLOC = { MALLOC_ARENA_MAX: '2', MALLOC_TRIM_THRESHOLD_: '131072' };

export interface RenderHostOptions {
  /** Boundary files for the maps pack. Each is sent to the process once, with the first draw after it is set. */
  geometry?: MapGeometry;
  /** How long the process may sit idle before it exits. Defaults to a minute. */
  idleMs?: number;
  /** Keeps the process running while idle, so {@link RenderHost.start} forks it ahead of the first draw. */
  keepAlive?: boolean;
  /** The process's V8 old-space cap, in MB. Defaults to 256. */
  heapMb?: number;
  /** The process's V8 semi-space cap, in MB: a small one keeps resident memory near the live heap. Defaults to 2. */
  semiSpaceMb?: number;
  /** How long one draw may take, starting the process included, before it is killed. Defaults to a minute. */
  jobTimeoutMs?: number;
  /** Extra environment for the process, over Kibana's own and the glibc allocator defaults. */
  env?: NodeJS.ProcessEnv;
}

export interface RenderHost extends Drawer {
  /** Forks the process now, not on the first draw. A process that fails to start is forked again by the next draw. */
  start(): void;
  /** The running process's id, if one is running. */
  readonly pid: number | undefined;
  /** The process's memory as of its last drawing. */
  readonly memory: HostMemory | undefined;
  /** Stops the process; a draw after this rejects. */
  close(): Promise<void>;
}

interface Running {
  child: ChildProcess;
  ready: Promise<void>;
  /** The boundary files this process has. */
  sent: Set<string>;
}

type Job = DrawMessage extends infer Message
  ? Message extends DrawMessage
    ? Omit<Message, 'type' | 'id' | 'geometry'>
    : never
  : never;

/**
 * Draws in a forked render process that owns every drawing engine, one drawing at a time, so Kibana's process
 * neither loads them nor blocks on them. The process runs under a heap cap; a draw rejects if the process dies or
 * takes over `jobTimeoutMs`, and the next draw forks a new one.
 */
export const createRenderHost = ({
  geometry = {},
  idleMs = 60_000,
  keepAlive = false,
  heapMb = 256,
  semiSpaceMb = 2,
  jobTimeoutMs = 60_000,
  env,
}: RenderHostOptions = {}): RenderHost => {
  let running: Running | undefined;
  let idle: NodeJS.Timeout | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let nextId = 0;
  let closed = false;
  let memory: HostMemory | undefined;

  const stop = (child: ChildProcess) => {
    if (running?.child === child) {
      running = undefined;
    }
    child.kill('SIGKILL');
  };

  const start = (): Running => {
    const child = fork(entry, [], {
      execArgv: [
        '--disallow-code-generation-from-strings',
        `--max-old-space-size=${heapMb}`,
        `--max-semi-space-size=${semiSpaceMb}`,
      ],
      serialization: 'advanced',
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      env: { ...GLIBC_MALLOC, ...process.env, ...env },
    });
    child.on('exit', () => {
      if (running?.child === child) {
        running = undefined;
      }
    });
    const ready = new Promise<void>((resolve, reject) => {
      const onExit = (code: number | null, signal: string | null) =>
        reject(new Error(`the render process exited before it was ready (${signal ?? code})`));
      child.once('exit', onExit);
      child.once('message', (reply: HostReply) => {
        child.off('exit', onExit);
        if (reply.type === 'ready') {
          resolve();
        } else {
          stop(child);
          reject(new Error(reply.type === 'failed' ? reply.error : 'unexpected reply'));
        }
      });
    });
    // A draw awaits `ready`; a pre-forked process has no one waiting yet.
    ready.catch(() => undefined);
    return { child, ready, sent: new Set() };
  };

  const request = ({ child, sent }: Running, job: Job) =>
    new Promise<string | Uint8Array>((resolve, reject) => {
      nextId += 1;
      const id = nextId;
      const unsent = Object.fromEntries(Object.entries(geometry).filter(([key]) => !sent.has(key)));
      const onExit = (code: number | null, signal: string | null) =>
        reject(new Error(`the render process exited while drawing (${signal ?? code})`));
      const onMessage = (reply: HostReply) => {
        if (!('id' in reply) || reply.id !== id) {
          return;
        }
        child.off('exit', onExit);
        child.off('message', onMessage);
        if (reply.type === 'drawn') {
          memory = reply.memory;
          resolve(reply.output);
        } else {
          reject(new Error(reply.error));
        }
      };
      child.once('exit', onExit);
      child.on('message', onMessage);
      child.send({ type: 'draw', id, ...job, geometry: unsent } as DrawMessage, (error) => {
        if (error) {
          reject(error);
        }
      });
      Object.keys(unsent).forEach((key) => sent.add(key));
    });

  const draw = async (job: Job): Promise<string | Uint8Array> => {
    if (closed) {
      throw new Error('the render host is closed');
    }
    clearTimeout(idle);
    running ??= start();
    const current = running;
    const { child } = current;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        current.ready.then(() => request(current, job)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            stop(child);
            reject(new Error(`the render process took over ${jobTimeoutMs} ms`));
          }, jobTimeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (!keepAlive && running?.child === child) {
        idle = setTimeout(() => stop(child), idleMs);
        idle.unref();
      }
    }
  };

  const enqueue = (job: Job) => {
    const drawn = queue.then(() => draw(job));
    queue = drawn.catch(() => undefined);
    return drawn;
  };
  const bytes = async (job: Job) => {
    const output = (await enqueue(job)) as Uint8Array;
    return Buffer.from(output.buffer, output.byteOffset, output.byteLength);
  };

  return {
    start: () => {
      if (!closed) {
        running ??= start();
      }
    },
    drawHtml: async (composition: Composition, options = {}) =>
      (await enqueue({ format: 'html', composition, options })) as string,
    drawPng: (composition, options = {}) => bytes({ format: 'png', composition, options }),
    drawPdf: (composition, options = {}) => bytes({ format: 'pdf', composition, options }),
    get pid() {
      return running?.child.pid;
    },
    get memory() {
      return memory;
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
