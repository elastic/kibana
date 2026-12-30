/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolCallEvidence } from '@kbn/evals-plugin/server';
import { escapeRegExp } from './agent_text';

export const FAILURE_CAUSES = [
  /** The command used a variable, command or path the sandbox didn't have. */
  'unresolved_reference',
  'command_not_found',
  'missing_path',
  /** Authentication or permission failure from the remote service. */
  'auth',
  /** 404, or an unknown index or resource on the remote service. */
  'remote_not_found',
  'rate_limited',
  'timeout',
  /** The query or script was rejected: syntax, unknown field, a jq or python error. */
  'query_error',
  /** 5xx and shard failures. */
  'server_error',
  'other_error',
] as const;

export type FailureCause = (typeof FAILURE_CAUSES)[number];

/** Causes the remote service decides, whatever command the agent wrote. */
export const REMOTE_CAUSES: ReadonlySet<FailureCause> = new Set([
  'auth',
  'remote_not_found',
  'rate_limited',
  'server_error',
]);

export type SubjectKind = 'variable' | 'command' | 'path' | 'query_word';

export interface DetectedFailure {
  /** 1-based, as the judge prompt numbers the calls. */
  call: number;
  cause: FailureCause;
  /** The literal name that was wrong, when one is to blame. */
  subject?: string;
  subjectKind?: SubjectKind;
  /**
   * The call didn't visibly fail: the connector doesn't provide the variable, and the command
   * fell back to a default or an empty value.
   */
  silent?: boolean;
  /** A remote service reported the timeout, such as with a 504, rather than the command. */
  remote?: boolean;
}

interface CallFailure extends DetectedFailure {
  /** A `curl: (22)` exit, which repeats what a parsed error body says. */
  curl22?: boolean;
  /** Read from the remote service's error body. */
  fromBody?: boolean;
}

interface ParsedCall {
  number: number;
  toolId: string;
  command: string;
  connectorId?: string;
  /** Variables the call's `env` argument set. */
  provided: Set<string>;
  stdout: string;
  stderr: string;
  exitCode?: number;
  error: string;
  text: string;
}

const STANDARD_ENV = new Set([
  'PATH',
  'HOME',
  'PWD',
  'OLDPWD',
  'USER',
  'SHELL',
  'TMPDIR',
  'LANG',
  'HOSTNAME',
  'IFS',
  'RANDOM',
  'SECONDS',
  'LINENO',
  'TERM',
  'PYTHONPATH',
  'VIRTUAL_ENV',
]);

/**
 * `$VAR`, or `${VAR` with a `-` or `:-` fallback right after the name. The rest of a braced
 * expansion is read on, so `${A:+$B}` names both.
 */
const VAR_REF = /\$(?:\{([A-Z_][A-Z0-9_]*)(:?-)?|([A-Z_][A-Z0-9_]*))/g;
/** `[ -z "$VAR" ]` and `test …` succeed whether or not a variable is set. */
const TEST_EXPRESSION = /\[\[?\s[^\]\n]*\]\]?|\btest\s[^;&|\n]*/g;
const ASSIGNED =
  /(?:^|[\s;&|(])(?:export\s+|local\s+|declare\s+\S*\s*)?([A-Z_][A-Z0-9_]*)=|\bfor\s+([A-Z_][A-Z0-9_]*)\s+in\b|\bread\s+(?:-\w+\s+)*([A-Z_][A-Z0-9_]*)/g;
const ENV_LISTING = /^([A-Z_][A-Z0-9_]*)(?:=|$)/gm;
const LISTS_ENV = /\benv\b|printenv|compgen/;

const CURL_ERROR = /curl: \((\d+)\) ([^\n]*)/g;
const COMMAND_NOT_FOUND =
  /(?:^|\n)(?:[\w/.-]+: )?(?:line \d+: )?([\w.-]+): (?:command )?not found/g;
const NO_SUCH_PATH = /([~/][\w./@*-]*|[\w.-]+\/[\w./@*-]+)["':]*:? No such file or directory/g;
const UNBOUND = /([A-Z_][A-Z0-9_]*): unbound variable/g;
const BODY_STATUS = /"status"\s*:\s*"?([45]\d\d)\b/g;
const HTTP_STATUS_LINE = /HTTP\/[\d.]+ ([45]\d\d)/g;
/** What makes a body with a `status` an error response rather than data, such as a log. */
const ERROR_RESPONSE = /"(?:error|documentation_url)"\s*:/;
/** `-w`, also last in a group of short options such as `-sSw`, or `--write-out`. */
const WRITE_OUT = /(?:^|\s)(?:-[A-Za-z]*w|--write-out)(?:\s+|=)(?:'([^']*)'|"([^"]*)"|(\S+))/g;
const ES_EXCEPTION = /"type"\s*:\s*"([a-z_]+_exception)"/g;
const JSON_MESSAGE = /"(?:message|reason)"\s*:\s*"([^"]{1,160})"/g;
const AUTH_PHRASES = 'bad credentials|requires authentication|unauthori[sz]ed|invalid api key';
/** An authentication error under any key, since agents rename `message` with `jq`. */
const AUTH_VALUE = new RegExp(`"[^"\\n]{1,40}"\\s*:\\s*"(?:${AUTH_PHRASES})`, 'i');
/**
 * The same as the whole value of a JSON line. In a call that worked, a commit message or an issue
 * title such as "Unauthorized after deploy" is data, and so is a log line quoting an error.
 */
const AUTH_ERROR_LINE = new RegExp(
  `^\\s*(?:\\{.*)?"[^"\\n]{1,40}"\\s*:\\s*"(?:${AUTH_PHRASES})[.!]?"`,
  'im'
);
const PARSER_STOPPED_AT =
  /(?:no viable alternative at input|mismatched input|extraneous input) '([A-Za-z_][\w.]*)/;
const PYTHON_EXCEPTION = /Traceback \(most recent call last\):[\s\S]*?\n(\w+(?:Error|Exception))\b/;
const AUTH_WORDS =
  /bad credentials|unauthori[sz]ed|requires authentication|forbidden|permission denied|access denied|invalid api key|authentication|security_exception|not authorized/i;
const TIMEOUT_WORDS = /timed out|deadline_exceeded|deadline exceeded|timeout/i;
/** GitHub answers a rate limit with 403 as well as 429. */
const RATE_LIMIT_WORDS = /rate limit|too many requests/i;
/** A service saying it throttled the request, not text that mentions rate limits. */
const RATE_LIMIT_ERROR = /rate limit exceeded|exceeded a secondary rate limit|too many requests/i;
/** Arguments that send a variable as a header, credentials or a body, never as the URL. */
const NON_URL_ARGUMENT =
  /(?:^|\s)(?:-H|--header|-u|--user|-d|--data[\w-]*)(?:\s+|=)(?:"[^"]*"|'[^']*'|\S+)/g;
const GREP_FILTER = /\bgrep((?:\s+-\w+)*)\s+(?:'([^']*)'|"([^"]*)"|([^\s|;&]+))/;

const ES_EXCEPTION_CAUSES: Record<string, FailureCause> = {
  security_exception: 'auth',
  index_not_found_exception: 'remote_not_found',
  resource_not_found_exception: 'remote_not_found',
  verification_exception: 'query_error',
  parsing_exception: 'query_error',
  illegal_argument_exception: 'query_error',
  x_content_parse_exception: 'query_error',
  search_phase_execution_exception: 'server_error',
  circuit_breaking_exception: 'server_error',
  // Elasticsearch answers a full queue with 429.
  es_rejected_execution_exception: 'rate_limited',
};

/** `output` is what the call printed, which tells a rate-limiting 403 from a refusal. */
const statusCause = (code: number, output: string): FailureCause => {
  if (code === 403 && RATE_LIMIT_WORDS.test(output)) return 'rate_limited';
  if (code === 401 || code === 403) return 'auth';
  if (code === 404) return 'remote_not_found';
  if (code === 429) return 'rate_limited';
  if (code === 408 || code === 504) return 'timeout';
  if (code >= 500) return 'server_error';
  return 'query_error';
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJson = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

/** A step's result as a list of tool results, whether the trace kept it as JSON text or not. */
export const toResults = (value: unknown): unknown[] => {
  if (typeof value === 'string') {
    const parsed = parseJson(value);
    return parsed === undefined ? [{ type: 'other', data: { text: value } }] : toResults(parsed);
  }
  if (Array.isArray(value)) return value;
  if (isRecord(value) && Array.isArray(value.results)) return value.results;
  return value === undefined || value === null ? [] : [value];
};

/** A step's arguments as an object, whether the trace kept them as JSON text or not. */
export const toArguments = (value: unknown): Record<string, unknown> => {
  const parsed = typeof value === 'string' ? parseJson(value) : value;
  return isRecord(parsed) ? parsed : {};
};

const addOutput = (call: ParsedCall, output: Record<string, unknown>) => {
  call.stdout += String(output.stdout ?? '');
  call.stderr += String(output.stderr ?? '');
  call.exitCode = typeof output.exit_code === 'number' ? output.exit_code : undefined;
};

const parseCall = (step: ToolCallEvidence, index: number): ParsedCall => {
  const args = toArguments(step.arguments);
  const command = args.command ?? args.file_path ?? args.path ?? args;
  const call: ParsedCall = {
    number: index + 1,
    toolId: step.tool_id ?? '',
    command: typeof command === 'string' ? command : JSON.stringify(command),
    connectorId: typeof args.connector_id === 'string' ? args.connector_id : undefined,
    provided: new Set(isRecord(args.env) ? Object.keys(args.env) : []),
    stdout: '',
    stderr: '',
    error: '',
    text: '',
  };
  for (const result of toResults(step.result)) {
    const data = isRecord(result) ? result.data : undefined;
    if (!isRecord(data)) continue;
    if (isRecord(result) && result.type === 'error') {
      call.error += String(data.message ?? '');
      // Agent Builder's `bash` puts the command's output beside a bare `Command exited with code N`.
      if (isRecord(data.metadata) && 'exit_code' in data.metadata) addOutput(call, data.metadata);
    } else if ('exit_code' in data) {
      addOutput(call, data);
    } else if (typeof data.text === 'string') {
      call.text += data.text;
    } else {
      call.text += JSON.stringify(data).slice(0, 4_000);
    }
  }
  return call;
};

/**
 * The bash tool's error for a non-zero exit or a timeout:
 * `Command exited with code N.\nstdout:\n…\nstderr:\n…` or `Command timed out.\nstdout:\n…`.
 */
const splitError = (
  error: string
): { exitCode?: number; timedOut: boolean; stdout: string; stderr: string; rest: string } => {
  const match =
    /^Command (?:exited with code (\d+)|(timed out))\.?[ \t]*(?:\nstdout:\n([\s\S]*?))?(?:\nstderr:\n([\s\S]*))?\s*$/.exec(
      error
    );
  if (!match) return { timedOut: false, stdout: '', stderr: '', rest: error };
  return {
    exitCode: match[1] === undefined ? undefined : Number(match[1]),
    timedOut: Boolean(match[2]),
    stdout: match[3] ?? '',
    stderr: match[4] ?? '',
    rest: '',
  };
};

/** Responses that carry documents or rows, whose messages are customer data rather than errors. */
const looksLikeData = (stdout: string): boolean =>
  ['"hits"', '"values"', '"columns"', '"_source"', '"rows"'].some((key) => stdout.includes(key));

/**
 * What curl prints for a write-out variable. Times, sizes and speeds are numbers; anything else
 * is one word at most. The repeats are bounded so that matching stays linear in stdout's length.
 */
const writeOutValue = (name: string): string =>
  /^(?:time|size|speed|num)_/.test(name) ? '\\d{1,20}(?:\\.\\d{1,20})?' : '\\S{0,200}';

/** A line of a write-out format as a pattern, with each variable as what curl prints for it. */
const writeOutPattern = (line: string): string =>
  line
    .split(/%\{(\w+)\}/)
    .map((part, index) => (index % 2 === 1 ? writeOutValue(part) : escapeRegExp(part)))
    .join('');

/**
 * The HTTP statuses `curl -w` printed, read where its format puts them: `HTTP 503` on its own line
 * for `-w '\nHTTP %{http_code}\n'`, glued to the end of a body line for `-w '%{http_code}\n'`, or
 * the end of the output for `-w '%{http_code}'`. A number a table row ends with is the body's, and
 * so is one a row starts with when the format prints more after the code, as in
 * `-w '\n%{http_code} %{time_total}\n'`, unless the rest of the row is what that format prints.
 */
const writtenStatuses = (command: string, stdout: string): string[] =>
  [...command.matchAll(WRITE_OUT)].flatMap(([, single, double, bare]) => {
    const [before, after] = (single ?? double ?? bare).replace(/\\n/g, '\n').split('%{http_code}');
    if (after === undefined) return [];
    const lineBefore = before.slice(before.lastIndexOf('\n') + 1);
    const prefix = escapeRegExp(lineBefore.split(/%\{\w+\}/).pop() ?? '');
    const exactBefore = !lineBefore.includes('%{');
    let pattern: RegExp;
    if (before.includes('\n')) {
      const rest = writeOutPattern(after.split('\n')[0]);
      pattern = new RegExp(`${exactBefore ? '^' : ''}${prefix}(\\d{3})${rest}$`, 'gm');
    } else if (after.includes('\n')) {
      const start = exactBefore ? '(?:^|[^\\s\\d])' : '(?<!\\d)';
      const rest = writeOutPattern(after.split('\n')[0]);
      pattern = new RegExp(`${start}${prefix}(\\d{3})${rest}$`, 'gm');
    } else {
      // stdout's trailing whitespace is trimmed, so the format's has to be too.
      const rest = writeOutPattern(after.trimEnd());
      return [...stdout.trimEnd().matchAll(new RegExp(`${prefix}(\\d{3})${rest}$`, 'g'))].map(
        ([, code]) => code
      );
    }
    return [...stdout.matchAll(pattern)].map(([, code]) => code);
  });

/**
 * Variables the command reads without setting them, and whether each has a `:-` fallback. Those
 * in `provided`, from the call's `env` argument, are set.
 */
const referencedVariables = (
  command: string,
  provided: ReadonlySet<string> = new Set()
): Map<string, boolean> => {
  const assigned = new Set(
    [...command.matchAll(ASSIGNED)].flatMap((match) => match.slice(1).filter(Boolean))
  );
  const references = new Map<string, boolean>();
  for (const [, braced, fallback, bare] of command.matchAll(VAR_REF)) {
    const name = braced ?? bare;
    if (!assigned.has(name) && !provided.has(name) && !STANDARD_ENV.has(name)) {
      references.set(name, references.get(name) || Boolean(fallback));
    }
  }
  return references;
};

/** `${A:-…}` as `$A` when `A` is set, since bash then never expands the fallback. */
const withoutUnusedFallbacks = (command: string, isSet: (name: string) => boolean): string =>
  command.replace(/\$\{([A-Z_][A-Z0-9_]*):?-[^}]*\}/g, (expansion, name: string) =>
    isSet(name) ? `$${name}` : expansion
  );

/** Failures one call shows in its own output. */
const detectCallFailures = (call: ParsedCall): CallFailure[] => {
  const split = splitError(call.error);
  const stdout = call.stdout + split.stdout;
  const stderr = call.stderr + split.stderr;
  const errorText = split.rest;
  const exitCode = call.exitCode ?? split.exitCode;
  const streams = `${stderr}\n${errorText}`;
  const output = `${stdout}\n${streams}`;
  const succeeded = !errorText && !split.timedOut && !exitCode;
  const found: CallFailure[] = [];
  const add = (cause: FailureCause, extra: Partial<CallFailure> = {}) =>
    found.push({ call: call.number, cause, ...extra });
  const addStatus = (code: string, extra: Partial<CallFailure>) => {
    const cause = statusCause(Number(code), output);
    add(cause, cause === 'timeout' ? { ...extra, remote: true } : extra);
  };

  if (split.timedOut) add('timeout');
  for (const [, codeText, message] of streams.matchAll(CURL_ERROR)) {
    const code = Number(codeText);
    // curl exits 3 for any bad URL; only a URL without a host is an empty variable's doing.
    if (
      (code === 3 && /No host part|missing URL|<url> malformed/i.test(message)) ||
      (code === 6 && /resolve host: ?$|host: ''/.test(message))
    ) {
      add('unresolved_reference');
    } else if (code === 22) {
      const status = /error: (\d{3})/.exec(message)?.[1];
      if (status) addStatus(status, { curl22: true });
      else add('other_error', { curl22: true });
    } else if (code === 28) {
      add('timeout');
    } else if (code !== 23) {
      // 23 means a reader such as `head` closed the pipe early; the data arrived.
      add('other_error');
    }
  }
  for (const [, command] of streams.matchAll(COMMAND_NOT_FOUND)) {
    add('command_not_found', { subject: command, subjectKind: 'command' });
  }
  for (const [, path] of `${streams}\n${call.text.slice(0, 500)}`.matchAll(NO_SUCH_PATH)) {
    add('missing_path', { subject: path, subjectKind: 'path' });
  }
  // Only the tool's error: a file it read may well say "not found".
  if (
    call.toolId.endsWith('view_file') &&
    /does not exist|not found/i.test(call.error.slice(0, 300))
  ) {
    // The tool gives the same error for a directory, which may well exist, so only a path to a
    // file is named.
    const path = call.command.trim();
    add('missing_path', /\.[\w-]+$/.test(path) ? { subject: path, subjectKind: 'path' } : {});
  }
  for (const [, name] of streams.matchAll(UNBOUND)) {
    add('unresolved_reference', { subject: name, subjectKind: 'variable' });
  }
  const pythonException = PYTHON_EXCEPTION.exec(streams)?.[1];
  if (pythonException) add('query_error', { subject: pythonException });
  if (/^jq: error|parse error: /m.test(streams)) add('query_error', { subject: 'jq' });
  if (/syntax error/.test(streams)) add('query_error', { subject: 'bash' });

  // The remote service's error body. In a response that carries data, only the error lines
  // count: its other `message` fields are customer logs.
  const body = looksLikeData(stdout)
    ? stdout
        .split('\n')
        .filter((line) => /^\s*(?:\{"error"|"error")/.test(line))
        .join('\n')
    : stdout;
  if (body) {
    const causes = new Set<FailureCause>();
    // In a call that worked, a `status` is data, such as a log's HTTP status, unless the body is
    // an error response.
    const codes = [
      ...(succeeded && !ERROR_RESPONSE.test(body) ? [] : body.matchAll(BODY_STATUS)),
      ...body.matchAll(HTTP_STATUS_LINE),
    ].map(([, code]) => code);
    codes.push(...writtenStatuses(call.command, stdout).filter((code) => /^[45]/.test(code)));
    codes.forEach((code) => causes.add(statusCause(Number(code), output)));
    for (const [, type] of body.matchAll(ES_EXCEPTION)) {
      causes.add(ES_EXCEPTION_CAUSES[type] ?? 'other_error');
    }
    const messages = [...body.matchAll(JSON_MESSAGE)].map(([, message]) => message);
    // An error body whose status wasn't printed, such as GitHub's rate limit before a jq error.
    if (causes.size === 0 && !succeeded && messages.some((m) => RATE_LIMIT_ERROR.test(m))) {
      causes.add('rate_limited');
    }
    if (
      causes.size === 0 &&
      (succeeded
        ? AUTH_ERROR_LINE.test(body)
        : messages.some((message) => AUTH_WORDS.test(message)) || AUTH_VALUE.test(body))
    ) {
      causes.add('auth');
    }
    const stoppedAt = PARSER_STOPPED_AT.exec(body)?.[1];
    if (stoppedAt) causes.add('query_error');
    for (const cause of causes) {
      if (cause === 'query_error' && stoppedAt) {
        add(cause, { subject: stoppedAt, subjectKind: 'query_word', fromBody: true });
      } else {
        // Only a status gives a timeout here.
        add(cause, { fromBody: true, ...(cause === 'timeout' ? { remote: true } : {}) });
      }
    }
  }

  if (errorText && found.length === 0) {
    if (TIMEOUT_WORDS.test(errorText)) add('timeout');
    else if (RATE_LIMIT_WORDS.test(errorText)) add('rate_limited');
    else if (AUTH_WORDS.test(errorText) || /access token|oauth/i.test(errorText)) add('auth');
    else add('other_error');
  }
  // 124 is `timeout`'s exit code. 137 is any SIGKILL, such as for memory, so it isn't one.
  if (exitCode !== undefined && exitCode !== 0 && found.length === 0) {
    add(exitCode === 124 || TIMEOUT_WORDS.test(stderr) ? 'timeout' : 'other_error');
  }

  // A `curl: (22)` with the cause the error body gives says it again. Next to a jq error, or
  // a body from another request in the command, it is the only trace of its HTTP status.
  const bodyCauses = new Set(found.filter(({ fromBody }) => fromBody).map(({ cause }) => cause));
  let failures = found.filter(({ curl22, cause }) => !curl22 || !bodyCauses.has(cause));
  if (failures.some((failure) => failure.cause !== 'other_error')) {
    failures = failures.filter((failure) => failure.cause !== 'other_error');
  }
  const seen = new Set<string>();
  return failures.filter((failure) => {
    const key = `${failure.cause}\u0000${failure.subject ?? ''}\u0000${failure.remote ?? false}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const addAll = (map: Map<string, Set<string>>, key: string, values: Iterable<string>) => {
  const set = map.get(key) ?? new Set<string>();
  for (const value of values) set.add(value);
  map.set(key, set);
};

/**
 * Which variable names an `env` listing shows: all of them, or those its `grep` keeps. Only a
 * literal pattern, optionally anchored with `^`, is read; any other shows none, so nothing is
 * inferred from it. The agent's pattern is never compiled, since it would run in Kibana.
 */
const listingShows = (command: string): ((name: string) => boolean) => {
  const match = GREP_FILTER.exec(command);
  if (!match) return () => true;
  const [, flags, ...patterns] = match;
  const literal = /^(\^?)([\w-]+)$/.exec(patterns.find((part) => part !== undefined) ?? '');
  const [, anchored, text] = literal ?? [];
  // With -F, a leading `^` is a literal caret, which no variable name has.
  if (!literal || /\s-\w*v/.test(flags) || (anchored && /\s-\w*F/.test(flags))) return () => false;
  const ignoreCase = /\s-\w*i/.test(flags);
  const normalize = (value: string) => (ignoreCase ? value.toLowerCase() : value);
  return (name) =>
    anchored
      ? normalize(name).startsWith(normalize(text))
      : normalize(name).includes(normalize(text));
};

/**
 * Failures in the round's tool calls, from exit codes, stderr and error bodies. A malformed URL
 * is traced to the variable behind it, using the names the connector demonstrably provides: those
 * an `env` listing for that connector showed, or those used in its calls that didn't fail.
 */
export const detectFailures = (steps: readonly ToolCallEvidence[]): DetectedFailure[] => {
  const calls = steps.map(parseCall);
  const perCall = calls.map(detectCallFailures);

  const listedNames = new Map<string, Set<string>>();
  const listings = new Map<string, Array<(name: string) => boolean>>();
  const workedNames = new Map<string, Set<string>>();
  calls.forEach((call, index) => {
    if (!call.connectorId) return;
    if (LISTS_ENV.test(call.command)) {
      addAll(
        listedNames,
        call.connectorId,
        [...call.stdout.matchAll(ENV_LISTING)].map(([, name]) => name)
      );
      listings.set(call.connectorId, [
        ...(listings.get(call.connectorId) ?? []),
        listingShows(call.command),
      ]);
    }
    if (perCall[index].length === 0) {
      const used = [
        ...referencedVariables(call.command.replace(TEST_EXPRESSION, ' '), call.provided),
      ].filter(([, fallback]) => !fallback);
      addAll(
        workedNames,
        call.connectorId,
        used.map(([name]) => name)
      );
    }
  });

  return calls.flatMap((call, index) => {
    const listed = (call.connectorId && listedNames.get(call.connectorId)) || new Set<string>();
    const worked = (call.connectorId && workedNames.get(call.connectorId)) || new Set<string>();
    const shown = (call.connectorId && listings.get(call.connectorId)) || [];
    const references = referencedVariables(
      withoutUnusedFallbacks(
        call.command,
        (name) => listed.has(name) || worked.has(name) || call.provided.has(name)
      ),
      call.provided
    );
    const failures: DetectedFailure[] = [];
    for (const { curl22, fromBody, ...failure } of perCall[index]) {
      if (failure.cause === 'unresolved_reference' && !failure.subject) {
        // A header or a body can't leave a URL without a host, so only the URL's variables count.
        const inUrl = referencedVariables(
          call.command.replace(NON_URL_ARGUMENT, ' '),
          call.provided
        );
        const missing = [...inUrl.keys()].filter((name) => !listed.has(name) && !worked.has(name));
        if (missing.length > 0) {
          failures.push(
            ...missing.map((name) => ({
              ...failure,
              subject: name,
              subjectKind: 'variable' as const,
            }))
          );
          continue;
        }
      }
      failures.push(failure);
    }
    // A variable an `env` listing for the connector would have shown but didn't, with the same
    // two-part prefix as one it did (`CONNECTOR_CONFIG_`), even when the command didn't visibly
    // fail, such as behind a `:-` fallback. The prefix has two parts because agents filter
    // listings by them.
    if (listed.size > 0) {
      const prefixes = [
        ...new Set(
          [...listed].flatMap((name) => {
            const parts = name.split('_');
            return parts.length > 2 ? [`${parts[0]}_${parts[1]}_`] : [];
          })
        ),
      ];
      const flagged = new Set(failures.map(({ subject }) => subject));
      for (const name of references.keys()) {
        if (
          !listed.has(name) &&
          !flagged.has(name) &&
          shown.some((shows) => shows(name)) &&
          prefixes.some((p) => name.startsWith(p))
        ) {
          failures.push({
            call: call.number,
            cause: 'unresolved_reference',
            subject: name,
            subjectKind: 'variable',
            silent: true,
          });
        }
      }
    }
    return failures;
  });
};
