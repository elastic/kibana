/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ACL_FIELD_PATHS,
  matchesAclField,
  reachesLeafField,
  reachesObjectField,
} from './acl_field';

describe('matchesAclField', () => {
  it('knows every field of the ACL mapping', () => {
    expect(ACL_FIELD_PATHS).toEqual([
      'acl',
      'acl.version',
      'acl.owner',
      'acl.owner.type',
      'acl.owner.id',
      'acl.general',
      'acl.general.access',
      'acl.entries',
      'acl.entries.type',
      'acl.entries.id',
      'acl.entries.access',
      'acl.entries.added_at',
    ]);
  });

  it.each([
    'acl',
    'acl.owner.id',
    'acl.general.access',
    'acl.entries.added_at',
    // Unmapped keys under `acl` are still part of it.
    'acl.unknown',
    '*',
    'a*',
    'acl*',
    'acl.*',
    '*.access',
    '*owner*',
    '**',
    'acl.*.id',
    'acl.entries.*',
    'a*l.o*r.*d',
  ])('matches %s', (pattern) => {
    expect(matchesAclField(pattern)).toBe(true);
  });

  it.each([
    'aclx',
    'accessControl',
    'accessControl.owner',
    'updated_at',
    'b*',
    '*.title',
    'dashboard.acl',
    'title*',
    '*x',
    '*.attributes.*',
    'acl*x',
  ])('does not match %s', (pattern) => {
    expect(matchesAclField(pattern)).toBe(false);
  });

  it('answers quickly for a pattern with many wildcards', () => {
    expect(matchesAclField(`${'*'.repeat(1000)}x`)).toBe(false);
    expect(matchesAclField(`${'*'.repeat(1000)}id`)).toBe(true);
  });
});

describe('reachesLeafField', () => {
  it.each(['namespaces', 'namespaces.keyword', 'namespaces.*', '*', 'name*', 'n*s', '*spaces'])(
    'reaches namespaces with %s',
    (pattern) => {
      expect(reachesLeafField(pattern, 'namespaces')).toBe(true);
    }
  );

  it.each([
    'namespace',
    'namespacesx',
    'dashboard.namespaces',
    '*.title',
    '*_at',
    '*.namespaces',
    'namespace*x',
  ])('does not reach namespaces with %s', (pattern) => {
    expect(reachesLeafField(pattern, 'namespaces')).toBe(false);
  });
});

describe('reachesObjectField', () => {
  it.each([
    ['ingest-outputs.ssl', 'ingest-outputs.ssl'],
    ['ingest-outputs.ssl.key', 'ingest-outputs.ssl'],
    ['ingest-outputs.ssl.*', 'ingest-outputs.ssl'],
    ['ingest-outputs.s*.key', 'ingest-outputs.ssl'],
    ['ingest-outputs.*', 'ingest-outputs.ssl'],
    ['*', 'ingest-outputs.ssl'],
    ['*.title', 'ingest-outputs.ssl'],
    ['synthetics-monitor.ssl.k*', 'synthetics-monitor.ssl.key'],
    ['synthetics-monitor.*', 'synthetics-monitor.ssl.key'],
    ['synthetics-monitor.ssl.key.*', 'synthetics-monitor.ssl.key'],
  ])('%s reaches %s', (pattern, path) => {
    expect(reachesObjectField(pattern, path)).toBe(true);
  });

  it.each([
    ['ingest-outputs.ssl_other', 'ingest-outputs.ssl'],
    ['ingest-outputs.name', 'ingest-outputs.ssl'],
    ['ingest-outputs.n*', 'ingest-outputs.ssl'],
    ['synthetics-monitor.ssl', 'synthetics-monitor.ssl.key'],
    ['synthetics-monitor.ssl.certificate', 'synthetics-monitor.ssl.key'],
    ['synthetics-monitor.ssl.c*', 'synthetics-monitor.ssl.key'],
    ['synthetics-monitor.ssl.key_passphrase', 'synthetics-monitor.ssl.key'],
    ['dashboard.*', 'ingest-outputs.ssl'],
  ])('%s does not reach %s', (pattern, path) => {
    expect(reachesObjectField(pattern, path)).toBe(false);
  });
});
