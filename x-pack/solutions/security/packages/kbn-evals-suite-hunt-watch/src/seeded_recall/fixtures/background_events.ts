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
  host: { name: string; os: { type: string; family: string } };
  user: { name: string };
}

const alice: Actor = { host: { name: 'wks-alice-01', os: windows }, user: { name: 'alice.chen' } };
const jordan: Actor = {
  host: { name: 'wks-jordan-04', os: windows },
  user: { name: 'jordan.park' },
};
const karen: Actor = { host: { name: 'wks-karen-06', os: windows }, user: { name: 'karen.d' } };
const files: Actor = { host: { name: 'srv-files-02', os: windows }, user: { name: 'svc-backup' } };
const web: Actor = { host: { name: 'web-prod-07', os: linux }, user: { name: 'deploy' } };

/** Hunts pick targets by a process identity field; planted events keep no entity id once seeded. */
const actingProcess = (pid: number) => ({ pid });

const processStart = (
  at: number,
  actor: Actor,
  pid: number,
  executable: string,
  parentExecutable: string
): SampleDoc => {
  const baseName = (path: string) => path.split(/[\\/]/).pop() as string;
  return {
    stream: 'logs-endpoint.events.process',
    at,
    doc: {
      event: { category: ['process'], type: ['start'], action: 'start', kind: 'event' },
      ...actor,
      process: {
        ...actingProcess(pid),
        name: baseName(executable),
        executable,
        command_line: executable,
        parent: { name: baseName(parentExecutable), executable: parentExecutable },
      },
    },
  };
};

const dnsLookup = (at: number, actor: Actor, pid: number, domain: string): SampleDoc => ({
  stream: 'logs-endpoint.events.network',
  at,
  doc: {
    event: { category: ['network'], type: ['protocol'], action: 'lookup_requested', kind: 'event' },
    ...actor,
    process: actingProcess(pid),
    dns: { question: { name: domain, type: 'A' } },
  },
});

const fileCreation = (at: number, actor: Actor, pid: number, path: string): SampleDoc => ({
  stream: 'logs-endpoint.events.file',
  at,
  doc: {
    event: { category: ['file'], type: ['creation'], action: 'creation', kind: 'event' },
    ...actor,
    process: actingProcess(pid),
    file: { path, name: path.split(/[\\/]/).pop() },
  },
});

const registryChange = (at: number, actor: Actor, pid: number, path: string): SampleDoc => ({
  stream: 'logs-endpoint.events.registry',
  at,
  doc: {
    event: { category: ['registry'], type: ['change'], action: 'modification', kind: 'event' },
    ...actor,
    process: actingProcess(pid),
    registry: { path },
  },
});

const EXPLORER = 'C:\\Windows\\explorer.exe';

export const BACKGROUND_DOCS: readonly SampleDoc[] = [
  processStart(
    -3400,
    alice,
    7684,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    EXPLORER
  ),
  processStart(-2900, jordan, 11032, 'C:\\Program Files\\Microsoft VS Code\\Code.exe', EXPLORER),
  processStart(-2300, karen, 3216, 'C:\\Windows\\System32\\SnippingTool.exe', EXPLORER),
  processStart(
    -1800,
    files,
    2408,
    'C:\\Program Files\\Backup\\agent.exe',
    'C:\\Windows\\System32\\services.exe'
  ),
  processStart(-1200, web, 28417, '/usr/sbin/logrotate', '/usr/sbin/cron'),
  dnsLookup(-3000, alice, 1388, 'mail.contoso.local'),
  dnsLookup(-2000, jordan, 9560, 'github.com'),
  dnsLookup(-1000, web, 1763, 'deb.debian.org'),
  fileCreation(-2600, alice, 5944, 'C:\\Users\\alice.chen\\Documents\\notes.txt'),
  fileCreation(-1500, files, 6172, 'D:\\Shares\\finance\\q3-report.xlsx'),
  registryChange(
    -2100,
    karen,
    8804,
    'HKEY_USERS\\S-1-5-21-1111-2222-3333-1106\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\RecentDocs\\MRUListEx'
  ),
];
