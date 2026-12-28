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

const processStart = (
  at: number,
  actor: Actor,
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
        name: baseName(executable),
        executable,
        command_line: executable,
        parent: { name: baseName(parentExecutable), executable: parentExecutable },
      },
    },
  };
};

const dnsLookup = (at: number, actor: Actor, domain: string): SampleDoc => ({
  stream: 'logs-endpoint.events.network',
  at,
  doc: {
    event: { category: ['network'], type: ['protocol'], action: 'lookup_requested', kind: 'event' },
    ...actor,
    dns: { question: { name: domain, type: 'A' } },
  },
});

const fileCreation = (at: number, actor: Actor, path: string): SampleDoc => ({
  stream: 'logs-endpoint.events.file',
  at,
  doc: {
    event: { category: ['file'], type: ['creation'], action: 'creation', kind: 'event' },
    ...actor,
    file: { path, name: path.split(/[\\/]/).pop() },
  },
});

const registryChange = (at: number, actor: Actor, path: string): SampleDoc => ({
  stream: 'logs-endpoint.events.registry',
  at,
  doc: {
    event: { category: ['registry'], type: ['change'], action: 'modification', kind: 'event' },
    ...actor,
    registry: { path },
  },
});

const EXPLORER = 'C:\\Windows\\explorer.exe';

export const BACKGROUND_DOCS: readonly SampleDoc[] = [
  processStart(
    -3400,
    alice,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    EXPLORER
  ),
  processStart(-2900, jordan, 'C:\\Program Files\\Microsoft VS Code\\Code.exe', EXPLORER),
  processStart(-2300, karen, 'C:\\Windows\\System32\\SnippingTool.exe', EXPLORER),
  processStart(
    -1800,
    files,
    'C:\\Program Files\\Backup\\agent.exe',
    'C:\\Windows\\System32\\services.exe'
  ),
  processStart(-1200, web, '/usr/sbin/logrotate', '/usr/sbin/cron'),
  dnsLookup(-3000, alice, 'mail.contoso.local'),
  dnsLookup(-2000, jordan, 'github.com'),
  dnsLookup(-1000, web, 'deb.debian.org'),
  fileCreation(-2600, alice, 'C:\\Users\\alice.chen\\Documents\\notes.txt'),
  fileCreation(-1500, files, 'D:\\Shares\\finance\\q3-report.xlsx'),
  registryChange(
    -2100,
    karen,
    'HKEY_USERS\\S-1-5-21-1111-2222-3333-1106\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\RecentDocs\\MRUListEx'
  ),
];
