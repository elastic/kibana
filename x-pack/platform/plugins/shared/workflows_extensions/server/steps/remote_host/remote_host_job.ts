/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VerifiedSshIdentity } from '@kbn/connector-schemas/ssh_host';
import type { ConnectorCallContext } from './execute_in_connector';
import {
  describeVerifiedIdentity,
  execScript,
  RemoteJobOutcomeUnknownError,
  SSH_IDENTITY_UNKNOWN_MESSAGE,
} from './execute_in_connector';

export { RemoteJobOutcomeUnknownError };

/** Each SSH login gets its own private root, so connectors using different accounts do not collide. */
const REMOTE_HOST_JOB_ROOT_PATTERN = /^\/tmp\/wf_remote_host_\d+$/;
const REMOTE_HOST_JOB_ROOT_EXPRESSION = '/tmp/wf_remote_host_$(id -u)';

/** The SSH connector reports a client failure as exit code 255. The status script does not. */
const SSH_CLIENT_FAILURE_CODE = 255;
const SSH_PERMANENT_FAILURE_PATTERN =
  /permission denied|host key verification failed|remote host identification has changed|no matching host key|too many authentication failures|no supported authentication methods/i;

/** Job directories older than this are removed when a new job is prepared. Terminal state is kept until then, but env.sh and script.sh are removed as soon as the job ends. */
const STALE_JOB_DIR_DAYS = 2;

/** Matches the ssh2 exec buffer cap. Each remote stream stops growing at this size. */
export const REMOTE_STREAM_CAP_BYTES = 100 * 1024 * 1024;

/** Enforced on the remote host, so the command stops even if Kibana is no longer polling. */
export const REMOTE_JOB_MAX_RUNTIME_MS = 24 * 60 * 60 * 1000;
const REMOTE_JOB_MAX_RUNTIME_SEC = REMOTE_JOB_MAX_RUNTIME_MS / 1000;

const UNCERTAIN_LAUNCH_MESSAGE =
  'A previous launch for this step did not record a process, so the remote job outcome is unknown.';
const MISSING_PIN_MESSAGE =
  'The SSH connector has no pinned host key, so the remote job outcome is unknown.';
const MISSING_DIRECTORY_MESSAGE = 'The remote job directory is gone, so its outcome is unknown.';
const CANCELLED_LAUNCH_MESSAGE =
  'The launch was cancelled before its outcome was recorded, and Kibana could not confirm that the remote command stopped.';
const CANCEL_CLEANUP_TIMEOUT_MS = 30_000;

export class RemoteHostUnreachableError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'RemoteHostUnreachableError';
  }
}

interface RemoteHostJobState {
  jobId: string;
  stdoutOffset: number;
  stderrOffset: number;
}

export interface RemoteHostJobStatus {
  status: 'running' | 'terminated' | 'lost';
  stdout: string;
  stderr: string;
  stdoutOffset: number;
  stderrOffset: number;
  exitCode: number;
  output?: string;
  pid?: number;
  stdoutTruncated?: boolean;
  stderrTruncated?: boolean;
}

interface JobStatusPayload {
  status: 'running' | 'terminated' | 'lost' | 'unknown';
  exitCode: number;
  stdout: string;
  stderr: string;
  stdoutOffset: number;
  stderrOffset: number;
  output: string;
  pid?: number | null;
  stdoutTruncated?: boolean;
  stderrTruncated?: boolean;
  probe?: 'prepare' | 'unknown';
  root?: string;
}

/** Shell expression for the job directory. Expands inside double quotes on the remote host. */
export const getWorkdir = (jobId: string): string => `${REMOTE_HOST_JOB_ROOT_EXPRESSION}/${jobId}`;

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

export const wrapUserScript = (code: string, hasEnv: boolean, cwd?: string): string =>
  `
#!/bin/bash
export STEP_OUTPUT="$WORKDIR/output.txt"
touch "$STEP_OUTPUT"
${hasEnv ? '. "$WORKDIR/env.sh"\nrm -f "$WORKDIR/env.sh"' : ''}
${cwd ? `cd ${shellQuote(cwd)} || exit 1` : ''}
export FORCE_COLOR=1 TERM=xterm-256color
${code}
`.trim();

export const parseScriptOutput = (raw: string | undefined): unknown => {
  if (raw === undefined || raw === '') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

export const parseJobStatus = (stdout: string): RemoteHostJobStatus => {
  const jsonLine = stdout.trim().split('\n').at(-1);
  if (!jsonLine) {
    throw new Error('Remote job status script returned empty stdout');
  }

  let payload: JobStatusPayload;
  try {
    payload = JSON.parse(jsonLine) as JobStatusPayload;
  } catch {
    throw new Error(`Remote job status script returned invalid JSON: ${jsonLine}`);
  }

  const isUtf8Continuation = (byte: number): boolean => byte >= 0x80 && byte < 0xc0;

  const decode = (value: string): string =>
    value ? Buffer.from(value, 'base64').toString('utf-8') : '';

  // A poll can split a multibyte character. Keep the incomplete tail for the next read.
  const decodeChunk = (value: string, reportedEnd: number): { text: string; end: number } => {
    if (!value) {
      return { text: '', end: reportedEnd };
    }
    const buf = Buffer.from(value, 'base64');
    let index = buf.length;
    let continuations = 0;
    while (index > 0 && continuations < 3 && isUtf8Continuation(buf[index - 1])) {
      index--;
      continuations++;
    }
    let consumed = buf.length;
    if (index > 0) {
      const lead = buf[index - 1];
      const expected = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
      if (expected > 1 && continuations + 1 < expected) {
        consumed = index - 1;
      }
    }
    return {
      text: buf.subarray(0, consumed).toString('utf8'),
      end: reportedEnd - (buf.length - consumed),
    };
  };

  if (payload.status === 'unknown' || payload.probe === 'unknown') {
    throw new RemoteJobOutcomeUnknownError(MISSING_DIRECTORY_MESSAGE);
  }

  const output = decode(payload.output);
  const stdoutChunk = decodeChunk(payload.stdout, payload.stdoutOffset);
  const stderrChunk = decodeChunk(payload.stderr, payload.stderrOffset);
  const status =
    payload.status === 'terminated' || payload.status === 'lost' ? payload.status : 'running';
  const pid =
    typeof payload.pid === 'number' && Number.isFinite(payload.pid) && payload.pid > 0
      ? payload.pid
      : undefined;

  return {
    status,
    stdout: stdoutChunk.text,
    stderr: stderrChunk.text,
    stdoutOffset: stdoutChunk.end,
    stderrOffset: stderrChunk.end,
    exitCode: payload.exitCode,
    output: output === '' ? undefined : output,
    ...(pid != null ? { pid } : {}),
    ...(payload.stdoutTruncated === true ? { stdoutTruncated: true } : {}),
    ...(payload.stderrTruncated === true ? { stderrTruncated: true } : {}),
  };
};

/** Raw bytes of each stream returned by one status call. The rest is picked up by the next poll. */
const MAX_STREAM_CHUNK_BYTES = 1024 * 1024;

const BASH_STATUS_HELPERS = `_b64_from() {
  local off="$1" len="$2" f="$3"
  tail -c +$(( off + 1 )) "$f" 2>/dev/null | head -c "$len" 2>/dev/null | base64 -w 0 2>/dev/null \\
    || tail -c +$(( off + 1 )) "$f" 2>/dev/null | head -c "$len" 2>/dev/null | openssl base64 -A 2>/dev/null \\
    || echo ''
}
_fsize() { wc -c < "$1" 2>/dev/null | tr -d ' ' || echo '0'; }
_take() {
  local n=$(( $2 - $1 ))
  [ "$n" -lt 0 ] && n=0
  [ "$3" -gt 0 ] && [ "$n" -gt "$3" ] && n="$3"
  echo "$n"
}`;

/**
 * Reads from a size snapshot, so the returned offset matches the bytes read.
 * Each call reads at most one chunk per stream. A finished job that still has a backlog
 * reports running so the next poll continues, instead of base64-encoding the whole file.
 */
const readStreamsScript = (
  stdoutFile: string,
  stderrFile: string,
  stdoutOffset: number,
  stderrOffset: number,
  chunkLimit: number = MAX_STREAM_CHUNK_BYTES
): string => `STDOUT_SIZE=$(_fsize "${stdoutFile}")
STDERR_SIZE=$(_fsize "${stderrFile}")
STDOUT_N=$(_take ${stdoutOffset} "$STDOUT_SIZE" ${chunkLimit})
STDERR_N=$(_take ${stderrOffset} "$STDERR_SIZE" ${chunkLimit})
STDOUT=$(_b64_from ${stdoutOffset} "$STDOUT_N" "${stdoutFile}")
STDERR=$(_b64_from ${stderrOffset} "$STDERR_N" "${stderrFile}")
STDOUT_END=$(( ${stdoutOffset} + STDOUT_N ))
STDERR_END=$(( ${stderrOffset} + STDERR_N ))`;

const truncationFlags = (workdir: string): string => `STDOUT_TRUNCATED=false
STDERR_TRUNCATED=false
if [ -f "${workdir}/stdout.truncated" ] || [ "\${STDOUT_SIZE:-0}" -ge ${REMOTE_STREAM_CAP_BYTES} ]; then STDOUT_TRUNCATED=true; fi
if [ -f "${workdir}/stderr.truncated" ] || [ "\${STDERR_SIZE:-0}" -ge ${REMOTE_STREAM_CAP_BYTES} ]; then STDERR_TRUNCATED=true; fi`;

const printTerminatedStatus = (
  workdir: string,
  stdoutOffset: number,
  stderrOffset: number,
  maxBytes: number
): string => {
  const stdoutFile = `${workdir}/stdout.txt`;
  const stderrFile = `${workdir}/stderr.txt`;
  const codeFile = `${workdir}/code.txt`;
  const outputFile = `${workdir}/output.txt`;
  const sizeGuard =
    maxBytes > 0
      ? `OUTPUT_SIZE=$(_fsize "${outputFile}")
  if [ "$OUTPUT_SIZE" -gt ${maxBytes} ]; then
    echo "STEP_OUTPUT exceeds max-step-size ($OUTPUT_SIZE bytes > ${maxBytes} bytes)" >&2
    exit 2
  fi
  `
      : '';

  return `EXIT_CODE=$(cat "${codeFile}" 2>/dev/null || echo '0')
${readStreamsScript(stdoutFile, stderrFile, stdoutOffset, stderrOffset)}
${truncationFlags(workdir)}
if [ "$STDOUT_END" -lt "$STDOUT_SIZE" ] || [ "$STDERR_END" -lt "$STDERR_SIZE" ]; then
printf '{"status":"running","exitCode":0,"stdout":"%s","stderr":"%s","stdoutOffset":%s,"stderrOffset":%s,"output":"","stdoutTruncated":%s,"stderrTruncated":%s}\\n' \\
  "$STDOUT" "$STDERR" "$STDOUT_END" "$STDERR_END" "$STDOUT_TRUNCATED" "$STDERR_TRUNCATED"
else
OUTPUT=''
if [ -f "${outputFile}" ]; then
  ${sizeGuard}OUTPUT=$(_b64_from 0 "$(_fsize "${outputFile}")" "${outputFile}")
fi
printf '{"status":"terminated","exitCode":%s,"stdout":"%s","stderr":"%s","stdoutOffset":%s,"stderrOffset":%s,"output":"%s","stdoutTruncated":%s,"stderrTruncated":%s}\\n' \\
  "$EXIT_CODE" "$STDOUT" "$STDERR" "$STDOUT_END" "$STDERR_END" "$OUTPUT" "$STDOUT_TRUNCATED" "$STDERR_TRUNCATED"
fi`;
};

const printRunningStatus = (
  workdir: string,
  stdoutOffset: number,
  stderrOffset: number
): string => {
  const stdoutFile = `${workdir}/stdout.txt`;
  const stderrFile = `${workdir}/stderr.txt`;

  return `${readStreamsScript(stdoutFile, stderrFile, stdoutOffset, stderrOffset)}
${truncationFlags(workdir)}
printf '{"status":"running","exitCode":0,"stdout":"%s","stderr":"%s","stdoutOffset":%s,"stderrOffset":%s,"output":"","stdoutTruncated":%s,"stderrTruncated":%s}\\n' \\
  "$STDOUT" "$STDERR" "$STDOUT_END" "$STDERR_END" "$STDOUT_TRUNCATED" "$STDERR_TRUNCATED"`;
};

const printLostStatus = (workdir: string, stdoutOffset: number, stderrOffset: number): string => {
  const stdoutFile = `${workdir}/stdout.txt`;
  const stderrFile = `${workdir}/stderr.txt`;

  return `${readStreamsScript(stdoutFile, stderrFile, stdoutOffset, stderrOffset)}
${truncationFlags(workdir)}
if [ "$STDOUT_END" -lt "$STDOUT_SIZE" ] || [ "$STDERR_END" -lt "$STDERR_SIZE" ]; then
printf '{"status":"running","exitCode":0,"stdout":"%s","stderr":"%s","stdoutOffset":%s,"stderrOffset":%s,"output":"","stdoutTruncated":%s,"stderrTruncated":%s}\\n' \\
  "$STDOUT" "$STDERR" "$STDOUT_END" "$STDERR_END" "$STDOUT_TRUNCATED" "$STDERR_TRUNCATED"
else
case "$PID" in
  ''|*[!0-9]*) LOST_PID=null ;;
  *) LOST_PID=$PID ;;
esac
if [ "$LOST_PID" != null ]; then
  kill -9 -"$LOST_PID" 2>/dev/null || true
fi
rm -f "${workdir}/env.sh" "${workdir}/script.sh"
printf '{"status":"lost","exitCode":0,"pid":%s,"stdout":"%s","stderr":"%s","stdoutOffset":%s,"stderrOffset":%s,"output":"","stdoutTruncated":%s,"stderrTruncated":%s}\\n' \\
  "$LOST_PID" "$STDOUT" "$STDERR" "$STDOUT_END" "$STDERR_END" "$STDOUT_TRUNCATED" "$STDERR_TRUNCATED"
fi`;
};

/** A written exit code wins over kill -0, which still succeeds for a zombie. */
const buildStatusDecision = (
  workdir: string,
  stdoutOffset: number,
  stderrOffset: number,
  maxBytes: number
): string => {
  const pidFile = `${workdir}/pid.txt`;
  const codeFile = `${workdir}/code.txt`;

  return `PID=$(cat "${pidFile}" 2>/dev/null || echo '')
if [ -f "${codeFile}" ]; then
${printTerminatedStatus(workdir, stdoutOffset, stderrOffset, maxBytes)}
elif [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
${printRunningStatus(workdir, stdoutOffset, stderrOffset)}
else
${printLostStatus(workdir, stdoutOffset, stderrOffset)}
fi`;
};

const buildLauncherScript = (workdir: string, scriptFile: string, maxBytes: number): string => {
  const stdoutFile = `${workdir}/stdout.txt`;
  const stderrFile = `${workdir}/stderr.txt`;
  const codeFile = `${workdir}/code.txt`;
  const pidFile = `${workdir}/pid.txt`;
  // $$ is the wrapper that writes code.txt. $! is the setsid parent, which exits when setsid forks.
  const cap = REMOTE_STREAM_CAP_BYTES;
  const block = 65536;
  const blocks = Math.floor(cap / block);
  const remainder = cap % block;
  // One reader holds the fifo open past the cap so the command does not get SIGPIPE.
  const drainFifo = (fifo: string, file: string) =>
    `( exec 3< "${fifo}"
dd bs=${block} count=${blocks} <&3 > "${file}" 2>/dev/null || true
${
  remainder > 0 ? `dd bs=${remainder} count=1 <&3 >> "${file}" 2>/dev/null || true\n` : ''
}cat <&3 >/dev/null || true ) &`;
  const jobCmd = [
    `echo $$ > "${pidFile}"`,
    `( exec sleep ${REMOTE_JOB_MAX_RUNTIME_SEC} ) &`,
    `echo $! > "${workdir}/watchdog.pid"`,
    `mkfifo "${workdir}/stdout.fifo" "${workdir}/stderr.fifo"`,
    drainFifo(`${workdir}/stdout.fifo`, stdoutFile),
    drainFifo(`${workdir}/stderr.fifo`, stderrFile),
    `WORKDIR="${workdir}" bash "${scriptFile}" < /dev/null > "${workdir}/stdout.fifo" 2> "${workdir}/stderr.fifo"`,
    `echo $? > "${codeFile}"`,
    `wait || true`,
    `kill $(cat "${workdir}/watchdog.pid") >/dev/null 2>&1 || true`,
    `if [ $(wc -c < "${stdoutFile}" | tr -d " ") -ge ${cap} ]; then echo 1 > "${workdir}/stdout.truncated"; fi`,
    `if [ $(wc -c < "${stderrFile}" | tr -d " ") -ge ${cap} ]; then echo 1 > "${workdir}/stderr.truncated"; fi`,
    `rm -f "${workdir}/env.sh" "${scriptFile}" "${workdir}/stdout.fifo" "${workdir}/stderr.fifo"`,
    // Newlines, not '; '. A command that already ends in '&' plus a semicolon is a bash syntax error.
  ].join('\n');

  return `#!/bin/bash
${BASH_STATUS_HELPERS}
set -m
if command -v setsid >/dev/null 2>&1; then
  setsid bash -c '${jobCmd}' < /dev/null > /dev/null 2>&1 &
else
  bash -c '${jobCmd}' < /dev/null > /dev/null 2>&1 &
fi
TIMEOUT=20
COUNT=0
while [ $COUNT -lt $TIMEOUT ]; do
  if [ -f "${pidFile}" ]; then
    PID=$(cat "${pidFile}")
    if [ -n "$PID" ] && ! kill -0 "$PID" 2>/dev/null; then
      break
    fi
  fi
  sleep 0.1
  COUNT=$((COUNT + 1))
done
${buildStatusDecision(workdir, 0, 0, maxBytes)}
`;
};

const buildStatusScript = (
  workdir: string,
  stdoutOffset: number,
  stderrOffset: number,
  maxBytes: number
): string => {
  return `#!/bin/bash
if [ ! -d "${workdir}" ]; then
  printf '{"status":"unknown"}\\n'
  exit 0
fi
${BASH_STATUS_HELPERS}
${buildStatusDecision(workdir, stdoutOffset, stderrOffset, maxBytes)}
`;
};

const buildKillScript = (workdir: string): string => `#!/bin/bash
# code.txt is written only after the command exits. The pid may already belong to someone else.
if [ -f "${workdir}/code.txt" ]; then
  rm -rf "${workdir}"
  printf '{"confirmed":true}\\n'
  exit 0
fi
PID=""
if [ -f "${workdir}/pid.txt" ]; then
  PID=$(cat "${workdir}/pid.txt")
fi
if [ -z "$PID" ]; then
  printf '{"confirmed":false}\\n'
  exit 0
fi
kill -9 -$PID 2>/dev/null || kill -9 $PID 2>/dev/null || true
i=0
while [ $i -lt 10 ]; do
  if ! kill -0 "$PID" 2>/dev/null; then
    break
  fi
  stat=$(ps -o stat= -p "$PID" 2>/dev/null || echo Z)
  case "$stat" in
    *Z*) break ;;
  esac
  sleep 0.2
  i=$((i + 1))
done
if kill -0 "$PID" 2>/dev/null; then
  stat=$(ps -o stat= -p "$PID" 2>/dev/null || echo Z)
  case "$stat" in
    *Z*) ;;
    *) printf '{"confirmed":false}\\n'; exit 0 ;;
  esac
fi
if [ -f "${workdir}/watchdog.pid" ]; then
  kill -9 "$(cat "${workdir}/watchdog.pid")" 2>/dev/null || true
fi
rm -rf "${workdir}"
printf '{"confirmed":true}\\n'
`;

const buildCleanupScript = (workdir: string): string => `#!/bin/bash
if [ -f "${workdir}/pid.txt" ]; then
  PID=$(cat "${workdir}/pid.txt")
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
    exit 0
  fi
fi
rm -rf "${workdir}"
`;

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

const createVariableAssignment = (variable: string, value: string): string => {
  if (!ENV_KEY_PATTERN.test(variable)) {
    throw new Error(`Invalid environment variable name: ${variable}`);
  }

  // Base64 keeps the value as data. The trailing "x" preserves trailing newlines through $(...).
  // A failed decode must not fall through: `cmd; echo x` would succeed and leave the value empty.
  const encoded = `'${Buffer.from(value, 'utf-8').toString('base64')}'`;
  const attempt = (command: string): string =>
    `$(printf '%s' ${encoded} | ${command} 2>/dev/null && echo x)`;
  return `export ${variable}
if ${variable}=${attempt('base64 -d')}; then :
elif ${variable}=${attempt('base64 -D')}; then :
elif ${variable}=${attempt('openssl base64 -d -A')}; then :
else
  echo "Failed to decode environment variable ${variable}" >&2
  exit 1
fi
${variable}=\${${variable}%x}`;
};

const buildProbeScript = (jobId: string, maxBytes: number): string => `#!/bin/bash
umask 077
ROOT="${REMOTE_HOST_JOB_ROOT_EXPRESSION}"
JOB="$ROOT/${jobId}"
mkdir -p -m 700 "$ROOT" || exit 1
if [ -L "$ROOT" ] || [ ! -O "$ROOT" ]; then
  echo "Unsafe job root $ROOT" >&2
  exit 1
fi
chmod 700 "$ROOT" || exit 1
find "$ROOT" -mindepth 1 -maxdepth 1 -type d -mtime +${STALE_JOB_DIR_DAYS} -print 2>/dev/null | while IFS= read -r stale; do
  if [ -f "$stale/pid.txt" ]; then
    stale_pid=$(cat "$stale/pid.txt" 2>/dev/null || echo '')
    if [ -n "$stale_pid" ] && kill -0 "$stale_pid" 2>/dev/null; then
      continue
    fi
  fi
  rm -rf "$stale"
done
if [ ! -d "$JOB" ]; then
  if mkdir -m 700 "$JOB" 2>/dev/null; then
    printf '{"probe":"prepare","root":"%s"}\\n' "$ROOT"
    exit 0
  fi
fi
if [ -f "$JOB/pid.txt" ] || [ -f "$JOB/code.txt" ]; then
${BASH_STATUS_HELPERS}
${buildStatusDecision('$JOB', 0, 0, maxBytes)}
  exit 0
fi
printf '{"probe":"unknown"}\\n'
`;

interface ProbeOutcome {
  kind: 'prepare' | 'adopt' | 'unknown';
  root?: string;
  status?: RemoteHostJobStatus;
}

const parseProbe = (stdout: string): ProbeOutcome => {
  const line = stdout.trim().split('\n').at(-1) ?? '';
  let payload: JobStatusPayload;
  try {
    payload = JSON.parse(line) as JobStatusPayload;
  } catch {
    throw new Error(`Remote job directory has an unexpected path: ${line}`);
  }

  if (payload.probe === 'prepare') {
    const root = payload.root ?? '';
    if (!REMOTE_HOST_JOB_ROOT_PATTERN.test(root)) {
      throw new Error(`Remote job directory has an unexpected path: ${root}`);
    }
    return { kind: 'prepare', root };
  }

  if (payload.probe === 'unknown') {
    return { kind: 'unknown' };
  }

  if (
    payload.status === 'running' ||
    payload.status === 'terminated' ||
    payload.status === 'lost'
  ) {
    return { kind: 'adopt', status: parseJobStatus(stdout) };
  }

  throw new Error(`Remote job directory has an unexpected path: ${line}`);
};

const throwIfUnknown = (outcome: string | undefined): void => {
  if (outcome === 'unknown') {
    throw new RemoteJobOutcomeUnknownError(SSH_IDENTITY_UNKNOWN_MESSAGE);
  }
};

/** Writes a file over the exec channel so ssh.run does not need SFTP. */
const stageRemoteFile = (remotePath: string, content: string): string => {
  const encoded = shellQuote(Buffer.from(content, 'utf8').toString('base64'));
  const path = shellQuote(remotePath);
  // GNU base64 uses -d. macOS base64 uses -D. OpenSSL covers a host that has neither flag.
  return `if printf '%s' ${encoded} | base64 -d > ${path} 2>/dev/null; then
  :
elif printf '%s' ${encoded} | base64 -D > ${path} 2>/dev/null; then
  :
elif printf '%s' ${encoded} | openssl base64 -d -A > ${path}; then
  :
else
  exit 1
fi`;
};

const envRecordToScript = (env: Record<string, string>): string =>
  Object.entries(env)
    .map(([key, value]) => createVariableAssignment(key, value))
    .join('\n');

export interface StartJobRequest {
  jobId: string;
  env?: Record<string, string>;
  cwd?: string;
  maxBytes?: number;
}

export async function startJob(
  ctx: ConnectorCallContext,
  script: string,
  request: StartJobRequest
): Promise<RemoteHostJobStatus & { jobId: string; identity: VerifiedSshIdentity }> {
  const { jobId, env, cwd, maxBytes = 0 } = request;
  const hasEnv = env != null && Object.keys(env).length > 0;
  const outputLimit = Math.max(0, Math.floor(maxBytes));
  const envScript = hasEnv ? envRecordToScript(env) : undefined;
  const identity = await describeVerifiedIdentity(ctx);
  if (!identity) {
    throw new RemoteJobOutcomeUnknownError(MISSING_PIN_MESSAGE);
  }

  const probe = await execScript(ctx, buildProbeScript(jobId, outputLimit), identity);
  throwIfUnknown(probe.outcome);
  if (probe.code !== 0) {
    throw new Error(`Failed to prepare remote job directory: ${probe.stderr}`);
  }

  const probed = parseProbe(probe.stdout);
  if (probed.kind === 'unknown') {
    throw new RemoteJobOutcomeUnknownError(UNCERTAIN_LAUNCH_MESSAGE);
  }
  if (probed.kind === 'adopt' && probed.status) {
    return { ...probed.status, jobId, identity };
  }

  const workdir = `${probed.root}/${jobId}`;
  const scriptFile = `${workdir}/script.sh`;

  try {
    const staged = [
      envScript !== undefined ? stageRemoteFile(`${workdir}/env.sh`, envScript) : undefined,
      stageRemoteFile(scriptFile, wrapUserScript(script, hasEnv, cwd)),
    ]
      .filter((line): line is string => line !== undefined)
      .join('\n');
    const written = await execScript(ctx, staged, identity);
    throwIfUnknown(written.outcome);
    if (written.code !== 0) {
      throw new Error(`Failed to stage remote command: ${written.stderr}`);
    }

    const launched = await execScript(
      ctx,
      buildLauncherScript(workdir, scriptFile, outputLimit),
      identity
    );
    throwIfUnknown(launched.outcome);
    if (launched.code !== 0) {
      throw new Error(`Failed to start remote command: ${launched.stderr}`);
    }

    return { ...parseJobStatus(launched.stdout), jobId, identity };
  } catch (error) {
    if (error instanceof RemoteJobOutcomeUnknownError) {
      throw error;
    }
    if (ctx.abortSignal?.aborted) {
      // The caller's signal is already aborted, so cleanup needs its own.
      await stopCancelledLaunch(ctx, jobId, identity);
    } else {
      // The process was not confirmed running. Remove the directory only when it is not alive.
      await execScript(ctx, buildCleanupScript(getWorkdir(jobId)), identity).catch(() => undefined);
    }
    throw error;
  }
}

/** Kills a command that started before this launch could save its step state. */
const stopCancelledLaunch = async (
  ctx: ConnectorCallContext,
  jobId: string,
  identity: VerifiedSshIdentity
): Promise<void> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CANCEL_CLEANUP_TIMEOUT_MS);
  const cleanupCtx = { ...ctx, abortSignal: controller.signal };
  const workdir = getWorkdir(jobId);
  try {
    const killed = await killJob(cleanupCtx, jobId, identity);
    if (killed.confirmed) {
      return;
    }
    await execScript(cleanupCtx, buildCleanupScript(workdir), identity);
    const left = await execScript(
      cleanupCtx,
      `#!/bin/bash
if [ -f "${workdir}/pid.txt" ]; then
  PID=$(cat "${workdir}/pid.txt" 2>/dev/null || echo '')
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
    echo live
  fi
fi
`,
      identity
    );
    if (left.stdout.includes('live')) {
      throw new RemoteJobOutcomeUnknownError(CANCELLED_LAUNCH_MESSAGE);
    }
  } catch (error) {
    if (error instanceof RemoteJobOutcomeUnknownError) {
      throw error;
    }
    throw new RemoteJobOutcomeUnknownError(CANCELLED_LAUNCH_MESSAGE);
  } finally {
    clearTimeout(timer);
  }
};

export async function pollJob(
  ctx: ConnectorCallContext,
  state: RemoteHostJobState & { identity: VerifiedSshIdentity },
  maxBytes = 0
): Promise<RemoteHostJobStatus> {
  const workdir = getWorkdir(state.jobId);
  const stdoutOffset = Math.max(0, Math.floor(state.stdoutOffset));
  const stderrOffset = Math.max(0, Math.floor(state.stderrOffset));
  const outputLimit = Math.max(0, Math.floor(maxBytes));

  const { stdout, stderr, code, outcome } = await execScript(
    ctx,
    buildStatusScript(workdir, stdoutOffset, stderrOffset, outputLimit),
    state.identity
  );
  throwIfUnknown(outcome);
  if (code === SSH_CLIENT_FAILURE_CODE) {
    // Auth and host key refusals are permanent, so retrying them would only hide the real error.
    if (SSH_PERMANENT_FAILURE_PATTERN.test(stderr)) {
      throw new Error(`Failed to poll remote command: ${stderr}`);
    }
    throw new RemoteHostUnreachableError(stderr || 'SSH connection failed');
  }
  if (code !== 0) {
    throw new Error(`Failed to poll remote command: ${stderr}`);
  }

  return parseJobStatus(stdout);
}

export async function killJob(
  ctx: ConnectorCallContext,
  jobId: string,
  identity: VerifiedSshIdentity
): Promise<{ confirmed: boolean }> {
  const { stdout, stderr, code, outcome } = await execScript(
    ctx,
    buildKillScript(getWorkdir(jobId)),
    identity
  );
  throwIfUnknown(outcome);
  if (code !== 0) {
    throw new Error(`Failed to cancel remote command: ${stderr}`);
  }

  const line = stdout.trim().split('\n').at(-1) ?? '';
  let payload: { confirmed?: boolean };
  try {
    payload = JSON.parse(line) as { confirmed?: boolean };
  } catch {
    throw new Error('Remote kill script returned invalid JSON');
  }
  return { confirmed: payload.confirmed === true };
}
