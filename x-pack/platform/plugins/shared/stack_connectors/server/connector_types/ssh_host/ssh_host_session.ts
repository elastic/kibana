/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { Client, utils } from 'ssh2';
import type { ConnectConfig, ExecStream, SFTPWrapper } from 'ssh2';
import { AUTH_TYPE, pinnedHostKeyType } from '@kbn/connector-schemas/ssh_host';
import type { AuthType } from '@kbn/connector-schemas/ssh_host';

const MAX_BUFFER_BYTES = 100 * 1024 * 1024;
/** One exec may fill stdout and stderr to the per-stream cap, or one upload may hold the base64 body and the decoded copy. */
const DEFAULT_MAX_BUFFERED_BYTES = MAX_BUFFER_BYTES * 2;
const DEFAULT_LIMITS = {
  maxPooledSessions: 8,
  maxInFlight: 32,
  maxBufferedBytes: DEFAULT_MAX_BUFFERED_BYTES,
};
let limits = { ...DEFAULT_LIMITS };
/** Covers connect, channel open, exec, and SFTP. */
export const SSH_OPERATION_TIMEOUT_MS = 10 * 60 * 1000;
const CONNECT_TIMEOUT_MS = 10 * 1000;
const KEEPALIVE_INTERVAL_MS = 15 * 1000;
const KEEPALIVE_COUNT_MAX = 3;
/** Matches the previous OpenSSH ControlPersist window. */
export const SSH_SESSION_IDLE_MS = 10 * 1000;
const SSH_CLIENT_FAILURE_CODE = 255;
const SFTP_NO_SUCH_FILE = utils.sftp.STATUS_CODE.NO_SUCH_FILE;

export type SshLocalFailureKind = 'timeout' | 'output-limit' | 'aborted';

export class SshLocalFailure extends Error {
  public readonly kind: SshLocalFailureKind;

  constructor(kind: SshLocalFailureKind, message: string) {
    super(message);
    this.kind = kind;
    this.name = 'SshLocalFailure';
  }
}

export interface SshTarget {
  connectorId: string;
  hostname: string;
  port: number;
  username: string;
  authType: AuthType;
  password?: string;
  privateKey?: string;
  skipHostKeyVerification: boolean;
  /** Canonical base64 host-key blob. Present when verification is pinned. */
  hostKey?: string;
  allowLegacyAlgorithms: boolean;
  logger?: { info: (message: string) => void };
}

/**
 * ssh2 1.17 defaults with SHA-1 host keys, MACs, and key exchange removed.
 * Cipher order stays with ssh2 so it can follow the runtime's AES support.
 */
export const MODERN_SSH_ALGORITHMS: NonNullable<ConnectConfig['algorithms']> = {
  kex: [
    'curve25519-sha256',
    'curve25519-sha256@libssh.org',
    'ecdh-sha2-nistp256',
    'ecdh-sha2-nistp384',
    'ecdh-sha2-nistp521',
    'diffie-hellman-group-exchange-sha256',
    'diffie-hellman-group14-sha256',
    'diffie-hellman-group15-sha512',
    'diffie-hellman-group16-sha512',
    'diffie-hellman-group17-sha512',
    'diffie-hellman-group18-sha512',
  ],
  serverHostKey: [
    'ssh-ed25519',
    'ecdsa-sha2-nistp256',
    'ecdsa-sha2-nistp384',
    'ecdsa-sha2-nistp521',
    'rsa-sha2-512',
    'rsa-sha2-256',
  ],
  hmac: [
    'hmac-sha2-256-etm@openssh.com',
    'hmac-sha2-512-etm@openssh.com',
    'hmac-sha2-256',
    'hmac-sha2-512',
  ],
};

export interface RemoteExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

interface SshClientError extends Error {
  level?: string;
}

interface PooledSession {
  key: string;
  connectorId: string;
  client: Client;
  refs: number;
  dead: boolean;
  /** End the socket when the last in-flight caller releases a retired session. */
  endOnRelease?: boolean;
  password?: string;
  privateKey?: string;
  timer?: NodeJS.Timeout;
}

interface OpeningSession {
  promise: Promise<PooledSession>;
  password?: string;
  privateKey?: string;
}

const sessions = new Map<string, PooledSession>();
const opening = new Map<string, OpeningSession>();
const openingByConnector = new Map<string, number>();
const inFlightByConnector = new Map<string, number>();
const bufferedBytesByConnector = new Map<string, number>();

/** Lowers a cap for tests. Restored by `resetSshHostSessionsForTests`. */
export const setSshHostLimitsForTests = (overrides: Partial<typeof DEFAULT_LIMITS>): void => {
  limits = { ...limits, ...overrides };
};

const adjustCount = (counts: Map<string, number>, connectorId: string, delta: number): void => {
  const next = (counts.get(connectorId) ?? 0) + delta;
  if (next <= 0) {
    counts.delete(connectorId);
    return;
  }
  counts.set(connectorId, next);
};

const liveSessionCount = (connectorId: string): number => {
  let count = openingByConnector.get(connectorId) ?? 0;
  for (const session of sessions.values()) {
    if (session.connectorId === connectorId && !session.dead) {
      count += 1;
    }
  }
  return count;
};

const reserveBytes = (connectorId: string, amount: number): void => {
  if (amount <= 0) {
    return;
  }
  const used = bufferedBytesByConnector.get(connectorId) ?? 0;
  if (used + amount > limits.maxBufferedBytes) {
    throw new SshLocalFailure(
      'output-limit',
      `ssh buffered data exceeded ${limits.maxBufferedBytes} bytes`
    );
  }
  bufferedBytesByConnector.set(connectorId, used + amount);
};

const releaseBytes = (connectorId: string, amount: number): void => {
  if (amount <= 0) {
    return;
  }
  adjustCount(bufferedBytesByConnector, connectorId, -amount);
};

/** Decoded bytes plus the base64 body still held by the request. */
const uploadMemoryBytes = (decodedLength: number): number =>
  decodedLength + 4 * Math.ceil(decodedLength / 3);

const sessionKey = (target: SshTarget): string =>
  createHash('sha256')
    .update(
      [
        target.connectorId,
        target.username,
        target.hostname,
        String(target.port),
        target.authType,
        target.skipHostKeyVerification ? '1' : '0',
        target.hostKey ?? '',
        target.allowLegacyAlgorithms ? '1' : '0',
      ].join('\0')
    )
    .digest('hex');

/** Equal-length compare so a different secret cannot reuse a pooled login. */
const sameSecret = (
  current: { password?: string; privateKey?: string },
  target: SshTarget
): boolean => {
  const leftPassword = Buffer.from(current.password ?? '');
  const rightPassword = Buffer.from(target.password ?? '');
  const leftKey = Buffer.from(current.privateKey ?? '');
  const rightKey = Buffer.from(target.privateKey ?? '');
  if (leftPassword.length !== rightPassword.length || leftKey.length !== rightKey.length) {
    return false;
  }
  return timingSafeEqual(leftPassword, rightPassword) && timingSafeEqual(leftKey, rightKey);
};

/** Compares the key the server presents with the pinned blob. Runs before user authentication. */
const pinnedHostKeyMatches = (target: SshTarget, key: Buffer): boolean => {
  if (!target.hostKey) {
    return false;
  }
  const pinned = Buffer.from(target.hostKey, 'base64');
  if (pinned.length !== key.length) {
    return false;
  }
  return timingSafeEqual(pinned, key);
};

const normalizePrivateKey = (key: string): string => `${key.replace(/\r/g, '').trimEnd()}\n`;

/** Host-key algorithms that present the pinned key. RSA uses the SHA-2 signature names. */
const serverHostKeyForPin = (hostKey: string | undefined): string[] | undefined => {
  const type = pinnedHostKeyType(hostKey);
  if (!type) {
    return undefined;
  }
  if (type === 'ssh-rsa') {
    return ['rsa-sha2-512', 'rsa-sha2-256'];
  }
  return [type];
};

const connectConfig = (target: SshTarget): ConnectConfig => {
  const config: ConnectConfig = {
    host: target.hostname,
    port: target.port,
    username: target.username,
    readyTimeout: CONNECT_TIMEOUT_MS,
    keepaliveInterval: KEEPALIVE_INTERVAL_MS,
    keepaliveCountMax: KEEPALIVE_COUNT_MAX,
  };

  const serverHostKey = target.skipHostKeyVerification
    ? undefined
    : serverHostKeyForPin(target.hostKey);
  if (!target.allowLegacyAlgorithms) {
    config.algorithms = serverHostKey
      ? { ...MODERN_SSH_ALGORITHMS, serverHostKey }
      : MODERN_SSH_ALGORITHMS;
  } else if (serverHostKey) {
    config.algorithms = { serverHostKey };
  }

  if (!target.skipHostKeyVerification) {
    config.hostVerifier = (key) => pinnedHostKeyMatches(target, key);
  }

  if (target.authType === AUTH_TYPE.Password) {
    config.password = target.password;
    return config;
  }

  config.privateKey = normalizePrivateKey(target.privateKey ?? '');
  return config;
};

const markDead = (session: PooledSession): void => {
  session.dead = true;
  if (session.timer) {
    clearTimeout(session.timer);
    session.timer = undefined;
  }
  if (sessions.get(session.key) === session) {
    sessions.delete(session.key);
  }
};

const abortError = (): SshLocalFailure => new SshLocalFailure('aborted', 'SSH operation aborted');

const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) {
    throw abortError();
  }
};

/** Rejects when `signal` aborts without cancelling `operation`. */
const raceAbort = async <T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal) {
    return operation;
  }
  throwIfAborted(signal);
  return await new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
};

const openClient = (target: SshTarget, key: string, signal?: AbortSignal): Promise<PooledSession> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const client = new Client();
    let settled = false;
    let detachAbort: () => void = () => undefined;
    const fail = (error: unknown) => {
      if (settled) {
        return;
      }
      settled = true;
      detachAbort();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    let closedByAbort = false;
    const onAbort = () => {
      closedByAbort = true;
      try {
        client.end();
      } catch {
        // The socket is already closed.
      }
      fail(abortError());
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
      detachAbort = () => signal.removeEventListener('abort', onAbort);
    }
    // One listener for the life of the client. A second error before ready must not crash the process.
    let session: PooledSession | undefined;
    const onDisconnect = () => {
      if (session) {
        markDead(session);
        return;
      }
      fail(closedByAbort ? abortError() : new Error('SSH connection closed'));
    };
    client.on('error', (error: Error) => {
      if (session) {
        markDead(session);
        return;
      }
      fail(error);
    });
    client.on('close', onDisconnect);
    client.on('end', onDisconnect);
    client.once('ready', () => {
      if (settled) {
        return;
      }
      settled = true;
      detachAbort();
      session = {
        key,
        connectorId: target.connectorId,
        client,
        refs: 0,
        dead: false,
        password: target.password,
        privateKey: target.privateKey,
      };
      sessions.set(key, session);
      resolve(session);
    });

    target.logger?.info(
      `SSH connector [${target.connectorId}] host key verification ${
        target.skipHostKeyVerification ? 'skipped' : 'pinned'
      }`
    );

    try {
      client.connect(connectConfig(target));
    } catch (error) {
      fail(error);
    }
  });

/** Drops a pooled login so a changed secret cannot keep using it. */
const retireForSecretChange = (session: PooledSession): void => {
  markDead(session);
  if (session.refs <= 0) {
    try {
      session.client.end();
    } catch {
      // The socket is already closed.
    }
    return;
  }
  session.endOnRelease = true;
};

const claim = (session: PooledSession): PooledSession => {
  if (session.dead) {
    const error = new Error('SSH connection closed') as SshClientError;
    error.level = 'client-socket';
    throw error;
  }
  session.refs += 1;
  if (session.timer) {
    clearTimeout(session.timer);
    session.timer = undefined;
  }
  return session;
};

const acquire = async (target: SshTarget, signal?: AbortSignal): Promise<PooledSession> => {
  throwIfAborted(signal);
  const key = sessionKey(target);
  const current = sessions.get(key);
  if (current && !current.dead) {
    if (sameSecret(current, target)) {
      return claim(current);
    }
    retireForSecretChange(current);
  }

  const pending = opening.get(key);
  if (pending) {
    if (sameSecret(pending, target)) {
      // A later abort of a caller that did not open the socket must not close it for the owner.
      return claim(await raceAbort(pending.promise, signal));
    }
    try {
      retireForSecretChange(await raceAbort(pending.promise, signal));
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
    }
    return acquire(target, signal);
  }

  if (liveSessionCount(target.connectorId) >= limits.maxPooledSessions) {
    throw new Error('Too many SSH sessions for this connector');
  }
  adjustCount(openingByConnector, target.connectorId, 1);
  const record: OpeningSession = {
    password: target.password,
    privateKey: target.privateKey,
    promise: openClient(target, key, signal).finally(() => {
      opening.delete(key);
      adjustCount(openingByConnector, target.connectorId, -1);
    }),
  };
  opening.set(key, record);
  return claim(await record.promise);
};

const release = (session: PooledSession): void => {
  if (session.dead && !session.endOnRelease) {
    return;
  }
  session.refs -= 1;
  if (session.dead) {
    if (session.refs <= 0) {
      try {
        session.client.end();
      } catch {
        // The socket is already closed.
      }
    }
    return;
  }
  if (session.refs > 0) {
    return;
  }
  session.timer = setTimeout(() => {
    if (session.dead || session.refs > 0) {
      return;
    }
    markDead(session);
    try {
      session.client.end();
    } catch {
      // The socket is already closed.
    }
  }, SSH_SESSION_IDLE_MS);
  session.timer.unref?.();
};

const withSession = async <T>(
  target: SshTarget,
  signal: AbortSignal | undefined,
  run: (client: Client, signal: AbortSignal) => Promise<T>
): Promise<T> => {
  const inFlight = inFlightByConnector.get(target.connectorId) ?? 0;
  if (inFlight >= limits.maxInFlight) {
    throw new Error('Too many in-flight SSH operations for this connector');
  }
  adjustCount(inFlightByConnector, target.connectorId, 1);

  const deadline = new AbortController();
  let callerAborted = signal?.aborted ?? false;
  const onCallerAbort = () => {
    callerAborted = true;
    deadline.abort();
  };
  if (callerAborted) {
    deadline.abort();
  } else {
    signal?.addEventListener('abort', onCallerAbort);
  }
  const timer = setTimeout(() => deadline.abort(), SSH_OPERATION_TIMEOUT_MS);
  timer.unref?.();

  try {
    const session = await acquire(target, deadline.signal);
    try {
      throwIfAborted(deadline.signal);
      return await run(session.client, deadline.signal);
    } finally {
      release(session);
    }
  } catch (error) {
    if (deadline.signal.aborted && !callerAborted) {
      throw new SshLocalFailure(
        'timeout',
        `ssh timed out after ${SSH_OPERATION_TIMEOUT_MS / 1000} seconds`
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
    adjustCount(inFlightByConnector, target.connectorId, -1);
  }
};

const remoteCommand = (): string =>
  "sh -c 'f=$(mktemp) || exit 1; " +
  'if command -v base64 >/dev/null 2>&1; then base64 -d > "$f" || exit 1; else openssl base64 -d -A > "$f" || exit 1; fi; ' +
  'bash "$f"; rc=$?; rm -f "$f"; exit $rc\'';

const execOnClient = (
  client: Client,
  script: string,
  connectorId: string,
  signal?: AbortSignal
): Promise<RemoteExecResult> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let heldBytes = 0;
    let settled = false;
    let aborted = false;
    let stream: ExecStream | undefined;
    let detachAbort: () => void = () => undefined;

    const finish = (settle: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      detachAbort();
      releaseBytes(connectorId, heldBytes);
      heldBytes = 0;
      settle();
    };
    const fail = (failure: Error) => {
      aborted = true;
      stream?.destroy();
      finish(() => reject(failure));
    };
    if (signal) {
      const onAbort = () => fail(abortError());
      signal.addEventListener('abort', onAbort, { once: true });
      detachAbort = () => signal.removeEventListener('abort', onAbort);
    }

    const take = (chunks: Buffer[], bytes: number, chunk: Buffer): number => {
      if (settled) {
        return bytes;
      }
      const next = bytes + chunk.length;
      if (next > MAX_BUFFER_BYTES) {
        fail(new SshLocalFailure('output-limit', `ssh output exceeded ${MAX_BUFFER_BYTES} bytes`));
        return bytes;
      }
      try {
        reserveBytes(connectorId, chunk.length);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
        return bytes;
      }
      heldBytes += chunk.length;
      chunks.push(chunk);
      return next;
    };

    client.exec(remoteCommand(), (error, execStream) => {
      if (settled) {
        execStream?.destroy();
        return;
      }
      if (signal?.aborted) {
        execStream?.destroy();
        fail(abortError());
        return;
      }
      if (error || !execStream) {
        finish(() => reject(error ?? new Error('Failed to start remote command')));
        return;
      }
      stream = execStream;

      execStream.on('data', (chunk: Buffer) => {
        stdoutBytes = take(stdoutChunks, stdoutBytes, chunk);
      });
      execStream.stderr.on('data', (chunk: Buffer) => {
        stderrBytes = take(stderrChunks, stderrBytes, chunk);
      });
      execStream.on('error', (streamError: Error) => {
        if (!aborted) {
          finish(() => reject(streamError));
        }
      });
      execStream.on('close', (code: number | null) => {
        if (aborted) {
          return;
        }
        finish(() =>
          resolve({
            stdout: Buffer.concat(stdoutChunks).toString('utf8'),
            stderr: Buffer.concat(stderrChunks).toString('utf8'),
            code: typeof code === 'number' ? code : SSH_CLIENT_FAILURE_CODE,
          })
        );
      });

      execStream.end(Buffer.from(script).toString('base64'));
    });
  });

const openSftp = (client: Client): Promise<SFTPWrapper> =>
  new Promise((resolve, reject) => {
    client.sftp((error, sftp) => {
      if (error || !sftp) {
        reject(error ?? new Error('Failed to start SFTP'));
        return;
      }
      resolve(sftp);
    });
  });

const sftpStat = (sftp: SFTPWrapper, remotePath: string, signal?: AbortSignal): Promise<number> =>
  raceAbort(
    new Promise((resolve, reject) => {
      sftp.stat(remotePath, (error, stats) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stats.size);
      });
    }),
    signal
  );

const pathExists = async (
  sftp: SFTPWrapper,
  remotePath: string,
  signal?: AbortSignal
): Promise<boolean> => {
  try {
    await sftpStat(sftp, remotePath, signal);
    return true;
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code === SFTP_NO_SUCH_FILE) {
      return false;
    }
    throw error;
  }
};

const sftpMkdir = (sftp: SFTPWrapper, remotePath: string, signal?: AbortSignal): Promise<void> =>
  raceAbort(
    new Promise((resolve, reject) => {
      sftp.mkdir(remotePath, (error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    }),
    signal
  );

const ensureRemoteDir = async (
  sftp: SFTPWrapper,
  remoteDir: string,
  signal?: AbortSignal
): Promise<void> => {
  const absolute = remoteDir.startsWith('/');
  const parts = remoteDir.split('/').filter((part) => part.length > 0 && part !== '.');
  let current = '';

  for (const part of parts) {
    current = current === '' ? (absolute ? `/${part}` : part) : `${current}/${part}`;
    try {
      if (await pathExists(sftp, current, signal)) {
        continue;
      }
      await sftpMkdir(sftp, current, signal);
    } catch (error) {
      if (error instanceof SshLocalFailure) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to create remote directory ${current}: ${message}`);
    }
  }
};

const sftpRead = (
  sftp: SFTPWrapper,
  remotePath: string,
  maxBytes: number,
  connectorId: string,
  signal?: AbortSignal
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    let heldBytes = 0;
    let settled = false;
    let detachAbort: () => void = () => undefined;
    const finish = (settle: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      detachAbort();
      releaseBytes(connectorId, heldBytes);
      heldBytes = 0;
      settle();
    };
    let aborted = false;
    const stream = sftp.createReadStream(remotePath);
    const failAborted = () => {
      aborted = true;
      stream.destroy();
      finish(() => reject(abortError()));
    };
    if (signal) {
      signal.addEventListener('abort', failAborted, { once: true });
      detachAbort = () => signal.removeEventListener('abort', failAborted);
    }
    stream.on('data', (chunk: Buffer) => {
      if (aborted) {
        return;
      }
      total += chunk.length;
      if (total > maxBytes) {
        stream.destroy();
        finish(() =>
          reject(
            new Error(
              `Remote file exceeds max-step-size (${total} bytes > ${maxBytes} bytes). Increase max-step-size on this step or download a smaller file.`
            )
          )
        );
        return;
      }
      try {
        reserveBytes(connectorId, chunk.length);
      } catch (error) {
        stream.destroy();
        finish(() => reject(error instanceof Error ? error : new Error(String(error))));
        return;
      }
      heldBytes += chunk.length;
      chunks.push(chunk);
    });
    stream.on('error', (error: Error) => {
      if (aborted) {
        finish(() => reject(abortError()));
        return;
      }
      finish(() => reject(error));
    });
    stream.on('end', () => {
      if (aborted) {
        finish(() => reject(abortError()));
        return;
      }
      finish(() => resolve(Buffer.concat(chunks)));
    });
  });

const sftpCall = (
  signal: AbortSignal | undefined,
  run: (callback: (error: Error | null | undefined) => void) => void
): Promise<void> =>
  raceAbort(
    new Promise((resolve, reject) => {
      run((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    }),
    signal
  );

const sftpUnlink = (sftp: SFTPWrapper, remotePath: string, signal?: AbortSignal): Promise<void> =>
  sftpCall(signal, (callback) => sftp.unlink(remotePath, callback));

const sftpRename = (
  sftp: SFTPWrapper,
  source: string,
  destination: string,
  signal?: AbortSignal
): Promise<void> => sftpCall(signal, (callback) => sftp.rename(source, destination, callback));

/** OpenSSH refuses a plain rename over an existing file. POSIX rename replaces it. */
const replaceUploadedFile = (
  sftp: SFTPWrapper,
  source: string,
  destination: string,
  signal?: AbortSignal
): Promise<void> => {
  if (sftp.ext_openssh_rename) {
    return sftpCall(signal, (callback) => sftp.ext_openssh_rename!(source, destination, callback));
  }
  return sftpRename(sftp, source, destination, signal);
};

/** Writes beside the destination, then renames, so a failed transfer does not truncate the live file. */
const sftpWrite = async (
  sftp: SFTPWrapper,
  remotePath: string,
  bytes: Buffer,
  signal?: AbortSignal
): Promise<void> => {
  throwIfAborted(signal);
  const tempPath = `${remotePath}.wf-upload-${randomBytes(8).toString('hex')}`;
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let detachAbort: () => void = () => undefined;
      const finish = (settle: () => void) => {
        if (settled) {
          return;
        }
        settled = true;
        detachAbort();
        settle();
      };
      let aborted = false;
      const stream = sftp.createWriteStream(tempPath);
      const failAborted = () => {
        aborted = true;
        stream.destroy();
        finish(() => reject(abortError()));
      };
      if (signal) {
        signal.addEventListener('abort', failAborted, { once: true });
        detachAbort = () => signal.removeEventListener('abort', failAborted);
      }
      stream.on('error', (error: Error) => {
        if (aborted) {
          finish(() => reject(abortError()));
          return;
        }
        finish(() => reject(new Error(`Failed to upload file to ${remotePath}: ${error.message}`)));
      });
      stream.on('close', () => {
        if (aborted) {
          finish(() => reject(abortError()));
          return;
        }
        finish(() => resolve());
      });
      stream.end(bytes);
    });
    await replaceUploadedFile(sftp, tempPath, remotePath, signal);
  } catch (error) {
    await sftpUnlink(sftp, tempPath, signal).catch(() => undefined);
    throw error;
  }
};

const sizeLimitMessage = (size: number, maxBytes: number): string =>
  `Remote file exceeds max-step-size (${size} bytes > ${maxBytes} bytes). Increase max-step-size on this step or download a smaller file.`;

export const isSshClientFailure = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error instanceof SshLocalFailure) {
    return false;
  }
  const level = (error as SshClientError).level;
  if (
    level === 'client-socket' ||
    level === 'client-timeout' ||
    level === 'client-authentication' ||
    level === 'protocol' ||
    level === 'handshake'
  ) {
    return true;
  }
  return /authentication methods failed|Host denied \(verification failed\)|ECONN|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|ETIMEDOUT/i.test(
    error.message
  );
};

/** Maps ssh2 client errors onto the messages ssh.run already treats as permanent. */
export const normalizeClientError = (error: unknown): Error => {
  const err = error instanceof Error ? error : new Error(String(error));
  const level = (err as SshClientError).level;
  if (
    level === 'client-authentication' ||
    /all configured authentication methods failed/i.test(err.message)
  ) {
    return new Error(`Permission denied (${err.message})`);
  }
  if (/host denied \(verification failed\)/i.test(err.message)) {
    return new Error(`Host key verification failed: ${err.message}`);
  }
  return err;
};

export const execRemote = async (
  target: SshTarget,
  script: string,
  signal?: AbortSignal
): Promise<RemoteExecResult> =>
  withSession(target, signal, (client, operationSignal) =>
    execOnClient(client, script, target.connectorId, operationSignal)
  );

export const downloadRemote = async (
  target: SshTarget,
  remotePath: string,
  maxBytes: number,
  signal?: AbortSignal
): Promise<Buffer> =>
  withSession(target, signal, async (client, operationSignal) => {
    const sftp = await raceAbort(openSftp(client), operationSignal);
    try {
      throwIfAborted(operationSignal);
      let size: number;
      try {
        size = await sftpStat(sftp, remotePath, operationSignal);
      } catch (error) {
        if (error instanceof SshLocalFailure) {
          throw error;
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to stat remote file ${remotePath}: ${message}`);
      }
      if (size > maxBytes) {
        throw new Error(sizeLimitMessage(size, maxBytes));
      }
      return await sftpRead(sftp, remotePath, maxBytes, target.connectorId, operationSignal);
    } finally {
      sftp.end();
    }
  });

export const uploadRemote = async (
  target: SshTarget,
  remotePath: string,
  bytes: Buffer,
  signal?: AbortSignal
): Promise<void> => {
  const held = uploadMemoryBytes(bytes.length);
  reserveBytes(target.connectorId, held);
  try {
    await withSession(target, signal, async (client, operationSignal) => {
      const sftp = await raceAbort(openSftp(client), operationSignal);
      try {
        throwIfAborted(operationSignal);
        const remoteDir = remotePath.includes('/')
          ? remotePath.slice(0, remotePath.lastIndexOf('/'))
          : '';
        if (remoteDir) {
          await ensureRemoteDir(sftp, remoteDir, operationSignal);
        }
        throwIfAborted(operationSignal);
        await sftpWrite(sftp, remotePath, bytes, operationSignal);
      } finally {
        sftp.end();
      }
    });
  } finally {
    releaseBytes(target.connectorId, held);
  }
};

export const resetSshHostSessionsForTests = (): void => {
  for (const session of sessions.values()) {
    if (session.timer) {
      clearTimeout(session.timer);
    }
    session.dead = true;
    try {
      session.client.end();
    } catch {
      // already closed
    }
  }
  sessions.clear();
  opening.clear();
  openingByConnector.clear();
  inFlightByConnector.clear();
  bufferedBytesByConnector.clear();
  limits = { ...DEFAULT_LIMITS };
};
