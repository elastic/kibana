/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolve } from 'path';
import { set as saferLodashSet } from '@kbn/safer-lodash-set';

export interface ParsedServeFlags {
  readonly elasticsearch?: string;
  readonly config: readonly string[];
  readonly port?: number;
  readonly host?: string;
  readonly logFile?: string;
  readonly silent: boolean;
  readonly verbose: boolean;
  readonly allowRoot: boolean;
  readonly optimize: boolean;
  readonly serverless?: string | true;
}

export interface ParsedPreflightArgv {
  readonly flags: ParsedServeFlags;
  readonly extraCliOptions: Record<string, unknown>;
}

export type ParseArgvResult =
  | { readonly ok: true; readonly parsed: ParsedPreflightArgv }
  | { readonly ok: false; readonly reason: string; readonly detail: string };

const HELP_OR_VERSION_FLAGS: ReadonlySet<string> = new Set(['-h', '--help', '-V', '--version']);

const DISALLOWED_FLAGS: ReadonlySet<string> = new Set([
  '--plugin-path',
  '--oss',
  '--run-examples',
  '--dev',
  '--ssl',
  '--no-ssl',
  '--http2',
  '--dist',
  '--no-base-path',
  '--no-watch',
  '--no-optimizer',
  '--no-cache',
  '--no-dev-config',
  '--no-dev-credentials',
  '--no-uiam',
  '--eis',
]);

const SUBCOMMAND_PATTERN = /^-|^\.|\//;
const SHORTHAND_FLAG_PATTERN = /^-[a-zA-Z0-9]+$/;

const parseUnknownOptionValue = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

const isUnsafeObjectPath = (path: string): boolean => {
  const segments = path.split('.');
  return (
    segments.includes('__proto__') ||
    segments.some(
      (segment, index) => segment === 'constructor' && segments[index + 1] === 'prototype'
    )
  );
};

const splitFlagToken = (token: string): readonly [string, string | undefined] => {
  const eqIndex = token.indexOf('=');
  if (eqIndex === -1) {
    return [token, undefined];
  }
  return [token.slice(0, eqIndex), token.slice(eqIndex + 1)];
};

const consumeOptionValue = (
  args: readonly string[],
  index: number,
  inlineValue: string | undefined,
  flagName: string
):
  | { readonly ok: true; readonly value: string; readonly nextIndex: number }
  | { readonly ok: false; readonly reason: string; readonly detail: string } => {
  if (inlineValue !== undefined) {
    return { ok: true, value: inlineValue, nextIndex: index + 1 };
  }
  if (index + 1 >= args.length) {
    return {
      ok: false,
      reason: 'missing_cli_option_value',
      detail: `Option "${flagName}" requires a value`,
    };
  }
  return { ok: true, value: args[index + 1], nextIndex: index + 2 };
};

interface MutableParseState {
  elasticsearch?: string;
  readonly config: string[];
  port?: number;
  host?: string;
  logFile?: string;
  silent: boolean;
  verbose: boolean;
  allowRoot: boolean;
  optimize: boolean;
  serverless?: string | true;
  readonly extraCliOptions: Record<string, unknown>;
}

const parseNextToken = (
  args: readonly string[],
  index: number,
  cwd: string,
  state: MutableParseState
):
  | { readonly ok: true; readonly nextIndex: number }
  | { readonly ok: false; readonly reason: string; readonly detail: string } => {
  const token = args[index];
  const [flagName, inlineValue] = splitFlagToken(token);

  if (HELP_OR_VERSION_FLAGS.has(flagName)) {
    return {
      ok: false,
      reason: 'help_or_version_flag',
      detail: `Flag "${flagName}" requires full CLI`,
    };
  }

  if (DISALLOWED_FLAGS.has(flagName)) {
    return {
      ok: false,
      reason: 'disallowed_cli_flag',
      detail: `Flag "${flagName}" is not supported by preflight`,
    };
  }

  switch (flagName) {
    case '-e':
    case '--elasticsearch': {
      const val = consumeOptionValue(args, index, inlineValue, flagName);
      if (!val.ok) return val;
      state.elasticsearch = val.value;
      return { ok: true, nextIndex: val.nextIndex };
    }
    case '-c':
    case '--config': {
      const val = consumeOptionValue(args, index, inlineValue, flagName);
      if (!val.ok) return val;
      state.config.push(resolve(cwd, val.value));
      return { ok: true, nextIndex: val.nextIndex };
    }
    case '-p':
    case '--port': {
      const val = consumeOptionValue(args, index, inlineValue, flagName);
      if (!val.ok) return val;
      const parsedPort = parseInt(val.value, 10);
      if (Number.isNaN(parsedPort)) {
        return {
          ok: false,
          reason: 'invalid_cli_port',
          detail: `Invalid port value: ${val.value}`,
        };
      }
      state.port = parsedPort;
      return { ok: true, nextIndex: val.nextIndex };
    }
    case '-H':
    case '--host': {
      const val = consumeOptionValue(args, index, inlineValue, flagName);
      if (!val.ok) return val;
      state.host = val.value;
      return { ok: true, nextIndex: val.nextIndex };
    }
    case '-l':
    case '--log-file': {
      const val = consumeOptionValue(args, index, inlineValue, flagName);
      if (!val.ok) return val;
      state.logFile = val.value;
      return { ok: true, nextIndex: val.nextIndex };
    }
    case '-Q':
    case '--silent':
      state.silent = true;
      return { ok: true, nextIndex: index + 1 };
    case '--verbose':
      state.verbose = true;
      return { ok: true, nextIndex: index + 1 };
    case '--allow-root':
      state.allowRoot = true;
      return { ok: true, nextIndex: index + 1 };
    case '--optimize':
      state.optimize = true;
      return { ok: true, nextIndex: index + 1 };
    case '--serverless': {
      if (inlineValue !== undefined) {
        state.serverless = inlineValue;
        return { ok: true, nextIndex: index + 1 };
      }
      const peek = args[index + 1];
      if (peek !== undefined && !peek.startsWith('-')) {
        state.serverless = peek;
        return { ok: true, nextIndex: index + 2 };
      }
      state.serverless = true;
      return { ok: true, nextIndex: index + 1 };
    }
    default:
      break;
  }

  if (SHORTHAND_FLAG_PATTERN.test(token)) {
    return {
      ok: false,
      reason: 'unknown_shorthand_flag',
      detail: `Unknown shorthand flag "${token}"`,
    };
  }

  if (!flagName.startsWith('--') || flagName.length <= 2) {
    return {
      ok: false,
      reason: 'invalid_cli_argument',
      detail: `Unexpected CLI argument "${token}"`,
    };
  }

  const val = consumeOptionValue(args, index, inlineValue, flagName);
  if (!val.ok) {
    return val;
  }

  const optionPath = flagName.slice(2);
  if (isUnsafeObjectPath(optionPath)) {
    return {
      ok: false,
      reason: 'unsafe_cli_option_path',
      detail: `Unsafe CLI option path "${optionPath}"`,
    };
  }

  saferLodashSet(state.extraCliOptions, optionPath, parseUnknownOptionValue(val.value));
  return { ok: true, nextIndex: val.nextIndex };
};

/** Parses Kibana CLI argv mirroring cli.js, serve.js, and command.js while failing closed on unsupported invocations. */
export const parsePreflightArgv = (
  argv: readonly string[],
  cwd: string = process.cwd()
): ParseArgvResult => {
  const rawArgs = argv.slice(2);
  const firstArg = rawArgs[0];
  const hasSubCommand = firstArg !== undefined && !SUBCOMMAND_PATTERN.test(firstArg);

  if (hasSubCommand && firstArg !== 'serve') {
    return {
      ok: false,
      reason: 'unsupported_subcommand',
      detail: `Subcommand "${firstArg}" requires full Kibana CLI`,
    };
  }

  const args = hasSubCommand ? rawArgs.slice(1) : rawArgs;

  const state: MutableParseState = {
    config: [],
    silent: false,
    verbose: false,
    allowRoot: false,
    optimize: false,
    extraCliOptions: {},
  };

  const scan = (index: number): ParseArgvResult => {
    if (index >= args.length) {
      delete state.extraCliOptions.env;
      return {
        ok: true,
        parsed: {
          flags: {
            elasticsearch: state.elasticsearch,
            config: state.config,
            port: state.port,
            host: state.host,
            logFile: state.logFile,
            silent: state.silent,
            verbose: state.verbose,
            allowRoot: state.allowRoot,
            optimize: state.optimize,
            serverless: state.serverless,
          },
          extraCliOptions: state.extraCliOptions,
        },
      };
    }

    const step = parseNextToken(args, index, cwd, state);
    if (!step.ok) {
      return step;
    }
    return scan(step.nextIndex);
  };

  return scan(0);
};
