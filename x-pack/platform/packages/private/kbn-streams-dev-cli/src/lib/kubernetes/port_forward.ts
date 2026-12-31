/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Net from 'net';
import { spawn } from 'child_process';
import { setTimeout as sleep } from 'timers/promises';
import type { ToolingLog } from '@kbn/tooling-log';
import { createFailError } from '@kbn/dev-cli-errors';
import { tryExec } from '../shell/exec';
import type { StateStore } from '../state/state_store';

export interface PortForwardTarget {
  context: string;
  namespace: string;
  service: string;
  localPort: number;
  remotePort: number;
}

const PID_FILE = 'ingest_port_forward.pid';
const LOG_FILE = 'ingest_port_forward.log';
const STARTUP_ATTEMPTS = 40;
const STARTUP_POLL_MS = 250;

/** Whether something accepts TCP connections on a local port. */
export const isPortOpen = (port: number, host = '127.0.0.1'): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = Net.connect({ port, host });
    const finish = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(1000);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });

/** The arguments that tell one forward from every other process, kubectl's included. */
const getForwardArgs = ({
  context,
  namespace,
  service,
  localPort,
  remotePort,
}: PortForwardTarget) => [
  '--context',
  context,
  '-n',
  namespace,
  'port-forward',
  `service/${service}`,
  `${localPort}:${remotePort}`,
];

/** Process ids from `ps` output (`<pid> <command line>` per line) whose command is this forward. */
export const findForwardPids = (psOutput: string, target: PortForwardTarget): number[] => {
  const signature = `kubectl ${getForwardArgs(target).join(' ')}`;
  return psOutput
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter((match): match is RegExpMatchArray => match !== null && match[2].includes(signature))
    .map((match) => Number(match[1]));
};

/**
 * Keeps a `kubectl port-forward` running in the background. It is detached on purpose:
 * Kibana and anything the developer points at the endpoint need it long after `setup` exits.
 */
export class PortForward {
  constructor(
    private readonly target: PortForwardTarget,
    private readonly state: StateStore,
    private readonly log: ToolingLog
  ) {}

  /**
   * Starts the forward, replacing one this CLI started earlier. A forward dies with the pod
   * it is bound to, and a port held by a dead forward can look open, so it is never reused.
   */
  public async restart(): Promise<void> {
    await this.stop();

    const { service, localPort } = this.target;
    if (!(await this.waitForFreePort())) {
      throw createFailError(
        `Port ${localPort} is in use by another process. Free it, or pick another with --ingest-port.`
      );
    }

    const logFile = this.state.pathOf(LOG_FILE);
    const output = Fs.openSync(logFile, 'w');
    const child = spawn('kubectl', getForwardArgs(this.target), {
      detached: true,
      stdio: ['ignore', output, output],
    });
    child.unref();
    Fs.closeSync(output);

    if (child.pid === undefined) {
      throw createFailError('Could not start kubectl port-forward.');
    }
    this.state.write(PID_FILE, String(child.pid));

    for (let attempt = 0; attempt < STARTUP_ATTEMPTS; attempt++) {
      if (await isPortOpen(localPort)) {
        this.log.debug(`port-forward pid ${child.pid}: localhost:${localPort} -> ${service}`);
        return;
      }
      await sleep(STARTUP_POLL_MS);
    }
    throw createFailError(`The port-forward to ${service} did not come up. See ${logFile}`);
  }

  /**
   * A forward someone else started to a pod that was just replaced takes a moment to notice
   * and exit, so give the port a few seconds to come free before calling it taken.
   */
  private async waitForFreePort(): Promise<boolean> {
    for (let attempt = 0; attempt < STARTUP_ATTEMPTS; attempt++) {
      if (!(await isPortOpen(this.target.localPort))) {
        return true;
      }
      await sleep(STARTUP_POLL_MS);
    }
    return false;
  }

  /** Whether the forward this CLI started is still running and accepting connections. */
  public async isRunning(): Promise<boolean> {
    const pid = this.readPid();
    return (
      pid !== undefined &&
      (await this.findRunning()).includes(pid) &&
      (await isPortOpen(this.target.localPort))
    );
  }

  /** Stops the forward this CLI started, if any. */
  public async stop(): Promise<void> {
    // Found by command line, not by the recorded pid alone: a pid outlives its process in the
    // file and may belong to something else by now, and a forward outlives a deleted file.
    const pids = await this.findRunning();
    for (const pid of pids) {
      process.kill(pid, 'SIGTERM');
    }
    // Give the port back before a new forward tries to bind it.
    for (let attempt = 0; attempt < STARTUP_ATTEMPTS && pids.some(isProcessAlive); attempt++) {
      await sleep(STARTUP_POLL_MS);
    }
    this.state.remove(PID_FILE);
  }

  /** The running processes that are this forward: normally one, started by an earlier run. */
  private async findRunning(): Promise<number[]> {
    const { stdout } = await tryExec('ps', ['-axo', 'pid=,command=']);
    return findForwardPids(stdout, this.target);
  }

  private readPid(): number | undefined {
    const pid = Number(this.state.read(PID_FILE));
    return Number.isInteger(pid) && pid > 0 ? pid : undefined;
  }
}

const isProcessAlive = (pid: number): boolean => {
  try {
    // Signal 0 sends nothing; it only reports whether the process exists.
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
