/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SampleDoc } from './load_corpus';

/**
 * Ordinary activity on the hunted hosts, seeded in every phase: without it E0
 * holds no endpoint or network data, so behaviour hunts find nothing to search
 * and clean-data scores mean nothing. It carries no planted indicator and
 * resembles no planted step, so any match on it is a false one.
 */
const windows = { type: 'windows', family: 'windows' };
const linux = { type: 'linux', family: 'debian' };

interface Actor {
  host: { name: string; hostname: string; os: { type: string; family: string } };
  user: { name: string; id: string; domain?: string };
}

const host = (name: string, os: Actor['host']['os']) => ({ name, hostname: name, os });

/** The planted events give every Windows user this one SID. */
const SID = 'S-1-5-21-1111-2222-3333-1105';
const domainUser = (name: string) => ({ name, id: SID, domain: 'CORP' });

/** Planted file and registry events record no domain, and planted network events no id either. */
const withoutDomain = ({ host: h, user: { name, id } }: Actor) => ({ host: h, user: { name, id } });
const nameOnly = ({ host: h, user: { name } }: Actor) => ({ host: h, user: { name } });

const alice: Actor = { host: host('wks-alice-01', windows), user: domainUser('alice.chen') };
const jordan: Actor = { host: host('wks-jordan-04', windows), user: domainUser('jordan.park') };
const karen: Actor = { host: host('wks-karen-06', windows), user: domainUser('karen.d') };
const files: Actor = { host: host('srv-files-02', windows), user: domainUser('svc-backup') };
const web: Actor = { host: host('web-prod-07', linux), user: { name: 'root', id: '0' } };

const baseName = (path: string) => path.split(/[\\/]/).pop() as string;

/** Hunts pick targets by a process identity field; planted events keep no entity id once seeded. */
const actingProcess = (pid: number, executable: string) => ({
  pid,
  name: baseName(executable),
  executable,
});

const processStart = (
  at: number,
  actor: Actor,
  pid: number,
  executable: string,
  parentExecutable: string,
  args: string[] = [executable]
): SampleDoc => {
  const { id } = actor.user;
  const isLinux = actor.host.os.type === 'linux';
  const commandLine = args.map((arg) => (arg.includes(' ') ? `"${arg}"` : arg)).join(' ');
  return {
    stream: 'logs-endpoint.events.process',
    at,
    doc: {
      event: {
        category: ['process'],
        type: ['start'],
        action: isLinux ? 'exec' : 'start',
        kind: 'event',
      },
      ...actor,
      process: {
        ...actingProcess(pid, executable),
        command_line: commandLine,
        args,
        ...(isLinux
          ? {
              args_count: args.length,
              working_directory: '/',
              user: { id },
              real_user: { id },
            }
          : {}),
        parent: {
          name: baseName(parentExecutable),
          executable: parentExecutable,
          ...(isLinux ? { command_line: parentExecutable } : {}),
        },
      },
    },
  };
};

const dnsLookup = (
  at: number,
  actor: Actor,
  pid: number,
  executable: string,
  domain: string,
  socket: Record<string, { ip: string; port: number }> = {}
): SampleDoc => ({
  stream: 'logs-endpoint.events.network',
  at,
  doc: {
    event: {
      category: ['network'],
      type: ['connection', 'protocol'],
      action: 'lookup_requested',
      kind: 'event',
    },
    ...nameOnly(actor),
    process: actingProcess(pid, executable),
    dns: { question: { name: domain, type: 'A' } },
    ...socket,
  },
});

const fileCreation = (
  at: number,
  actor: Actor,
  pid: number,
  executable: string,
  path: string
): SampleDoc => {
  const name = baseName(path);
  return {
    stream: 'logs-endpoint.events.file',
    at,
    doc: {
      event: { category: ['file'], type: ['creation'], action: 'creation', kind: 'event' },
      ...withoutDomain(actor),
      process: actingProcess(pid, executable),
      file: { path, name, extension: name.split('.').pop() },
    },
  };
};

const registryChange = (
  at: number,
  actor: Actor,
  pid: number,
  executable: string,
  key: string,
  value: string
): SampleDoc => ({
  stream: 'logs-endpoint.events.registry',
  at,
  doc: {
    event: { category: ['registry'], type: ['change'], action: 'modification', kind: 'event' },
    ...withoutDomain(actor),
    process: actingProcess(pid, executable),
    registry: { hive: 'HKEY_USERS', key, value, path: `HKEY_USERS\\${key}\\${value}` },
  },
});

const EXPLORER = 'C:\\Windows\\explorer.exe';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BACKUP_AGENT = 'C:\\Program Files\\Backup\\agent.exe';

/** Times straddle the planted endpoint events, so sorting by time does not set these apart. */
export const BACKGROUND_DOCS: readonly SampleDoc[] = [
  processStart(-3412, alice, 7684, CHROME, EXPLORER),
  processStart(-611, jordan, 11032, 'C:\\Program Files\\Microsoft VS Code\\Code.exe', EXPLORER),
  processStart(-118.3, karen, 3216, 'C:\\Windows\\System32\\SnippingTool.exe', EXPLORER),
  processStart(-47, files, 2408, BACKUP_AGENT, 'C:\\Windows\\System32\\services.exe'),
  processStart(-121.7, web, 28417, '/usr/sbin/logrotate', '/usr/sbin/cron', [
    '/usr/sbin/logrotate',
    '/etc/logrotate.conf',
  ]),
  dnsLookup(-2177, alice, 1388, CHROME, 'mail.contoso.local'),
  dnsLookup(
    -113.9,
    jordan,
    9560,
    'C:\\Program Files\\Git\\mingw64\\libexec\\git-core\\git-remote-https.exe',
    'github.com'
  ),
  // Unlike on Windows, Linux DNS events record the socket.
  dnsLookup(-64, web, 1763, '/usr/bin/apt-get', 'deb.debian.org', {
    source: { ip: '10.20.0.27', port: 41873 },
    destination: { ip: '10.20.0.5', port: 53 },
  }),
  fileCreation(
    -1548,
    alice,
    5944,
    'C:\\Windows\\System32\\notepad.exe',
    'C:\\Users\\alice.chen\\Documents\\notes.txt'
  ),
  fileCreation(-29, files, 6172, BACKUP_AGENT, 'D:\\Shares\\finance\\q3-report.xlsx'),
  registryChange(
    -274,
    karen,
    8804,
    EXPLORER,
    `${SID}\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\RecentDocs`,
    'MRUListEx'
  ),
];
