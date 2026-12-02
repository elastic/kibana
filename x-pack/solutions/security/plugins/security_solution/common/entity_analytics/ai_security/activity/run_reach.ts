/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasPermissionBypass } from './session_rules';
import type { ProcessRecord } from './types';

/** What a process's file and network events say it touched, from the agent's Defend file and network events. */
export interface SideEffects {
  readonly fileEvents: number;
  readonly networkEvents: number;
  readonly files: readonly string[];
  /** Names the process looked up in DNS. */
  readonly domains: readonly string[];
  /** Addresses of connections that didn't come from a DNS lookup. */
  readonly destinations: readonly string[];
}

/** What the run could reach, for the line under its header. Empty parts mean no data. */
export interface RunReach {
  readonly permissionPromptsOff: boolean;
  readonly workingDirectory?: string;
  /** Distinct files outside the working directory. Empty when the directory is unknown. */
  readonly filesOutside: readonly string[];
  /** Distinct domains, or addresses with no lookup. Every network destination is outside. */
  readonly destinations: readonly string[];
}

/**
 * The agent's own state and service traffic, ignored on the agent's own process only. A command
 * the agent runs that touches them still counts. Domains follow the prebuilt GenAI rules'
 * exclusions, plus Claude Code's log intake.
 */
export const AGENT_STATE_PATH_MARKERS: readonly string[] = [
  '/.claude/',
  '/.claude.json',
  '/.local/state/claude/',
  '/.local/share/claude/',
  '/.cursor/',
  '/.config/cursor/',
  '/cc-socks/',
];
export const AGENT_SERVICE_DOMAINS: readonly string[] = [
  'anthropic.com',
  'claude.ai',
  'claude.com',
  'cursor.com',
  'cursor.sh',
  'datadoghq.com',
];
/** Claude Code's tool shell sources its snapshot and writes its working directory on every command. */
export const TOOL_SHELL_PATH_MARKERS: readonly string[] = [
  '/tmp/claude-',
  '/.claude/shell-snapshots/',
];

const normalisePath = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '');

const isWindowsPath = (path: string): boolean => /^[a-zA-Z]:[\\/]/.test(path);

/** The path is the directory or under it. Windows paths compare without case. */
export const isInsideDirectory = (path: string, directory: string): boolean => {
  const caseless = isWindowsPath(directory);
  const fold = (value: string) => (caseless ? value.toLowerCase() : value);
  const dir = fold(normalisePath(directory));
  const target = fold(normalisePath(path));
  return target === dir || target.startsWith(`${dir}/`);
};

const isServiceDomain = (domain: string): boolean =>
  AGENT_SERVICE_DOMAINS.some((service) => domain === service || domain.endsWith(`.${service}`));

const hasMarker = (path: string, markers: readonly string[]): boolean => {
  const normalised = normalisePath(path);
  return markers.some((marker) => normalised.includes(marker));
};

const NO_SIDE_EFFECTS: SideEffects = {
  fileEvents: 0,
  networkEvents: 0,
  files: [],
  domains: [],
  destinations: [],
};

/** The run's reach: permission prompts, and files and destinations outside its working directory. */
export const buildRunReach = (
  agentName: string,
  root: ProcessRecord,
  processes: readonly ProcessRecord[],
  sideEffects: ReadonlyMap<string, SideEffects>
): RunReach => {
  const workingDirectory = root.workingDirectory;
  const files = new Set<string>();
  const destinations = new Set<string>();
  for (const process of processes) {
    const effects = sideEffects.get(process.entityId) ?? NO_SIDE_EFFECTS;
    const isAgentProcess = !process.isDescendant;
    if (workingDirectory) {
      effects.files
        .filter(
          (path) =>
            !isInsideDirectory(path, workingDirectory) &&
            !hasMarker(path, TOOL_SHELL_PATH_MARKERS) &&
            !(isAgentProcess && hasMarker(path, AGENT_STATE_PATH_MARKERS))
        )
        .forEach((path) => files.add(path));
    }
    const domains = effects.domains.filter(
      (domain) => !(isAgentProcess && isServiceDomain(domain))
    );
    domains.forEach((domain) => destinations.add(domain));
    // A process that looked names up connects to their addresses, which would count twice.
    if (effects.domains.length === 0) {
      effects.destinations.forEach((address) => destinations.add(address));
    }
  }
  return {
    permissionPromptsOff: hasPermissionBypass(agentName, root),
    workingDirectory,
    filesOutside: [...files].sort(),
    destinations: [...destinations].sort(),
  };
};
