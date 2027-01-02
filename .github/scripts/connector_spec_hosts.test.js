/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Runs outside the Jest project, with Node's built-in runner:
//   node --test .github/scripts/connector_spec_hosts.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { allowedHosts, collectHosts, replaceBlock } = require('./connector_spec_hosts');

const writeManifest = (dir, connector, sources) => {
  const apiDir = path.join(dir, ...connector.split('/'), 'vendor_api');
  fs.mkdirSync(apiDir, { recursive: true });
  fs.writeFileSync(path.join(apiDir, 'manifest.json'), JSON.stringify({ operations: {}, sources }));
};

test('collects the hosts of spec and latest URLs, sorted and deduplicated', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specs-'));
  writeManifest(dir, 'a', {
    v1: { url: 'https://raw.githubusercontent.com/a/b/main/openapi.yaml' },
    v2: {
      url: 'https://api.example.com/spec.json',
      latest: { url: 'https://docs.example.com/versions' },
    },
  });
  writeManifest(dir, 'b', { v1: { url: 'https://api.example.com/other.json' } });
  fs.mkdirSync(path.join(dir, 'no_manifest'));

  assert.deepEqual(collectHosts(dir), [
    'api.example.com',
    'docs.example.com',
    'raw.githubusercontent.com',
  ]);
});

test('leaves out captured sources, which the drift check never fetches', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specs-'));
  writeManifest(dir, 'a', {
    live: { url: 'https://live.example.com/spec.json' },
    recorded: { url: 'https://mcp.example.com/mcp', captured: true },
  });

  assert.deepEqual(collectHosts(dir), ['live.example.com']);
});

test('collects manifests of connectors nested in a vendor directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specs-'));
  writeManifest(dir, 'atlassian/jira-cloud', { v1: { url: 'https://jira.example.com/spec.json' } });

  assert.deepEqual(collectHosts(dir), ['jira.example.com']);
});

test('leaves out reader proxies, plain http and unparsable URLs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specs-'));
  writeManifest(dir, 'a', {
    reader: { url: 'https://r.jina.ai/openapi.json' },
    search: { url: 'https://s.jina.ai/openapi.json' },
    insecure: { url: 'http://insecure.example.com/spec.json' },
    broken: { url: 'not a url' },
    ok: { url: 'https://ok.example.com/spec.json' },
  });

  assert.deepEqual(collectHosts(dir), ['ok.example.com']);
});

test('adds the hosts the manifests redirect to', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specs-'));
  writeManifest(dir, 'a', { v1: { url: 'https://ok.example.com/spec.json' } });

  const hosts = allowedHosts(dir);
  assert.ok(hosts.includes('ok.example.com'));
  assert.ok(hosts.includes('docs.ansible.com'));
});

test('rewrites only the marked block, keeping its indentation', () => {
  const source = [
    'network:',
    '  allowed:',
    '    - defaults',
    '    # BEGIN connector-spec-hosts',
    '    - stale',
    '    # END connector-spec-hosts',
    '    - other',
    '',
  ].join('\n');

  assert.equal(
    replaceBlock(source, ['a.example.com', 'b.example.com']),
    [
      'network:',
      '  allowed:',
      '    - defaults',
      '    # BEGIN connector-spec-hosts',
      '    - a.example.com',
      '    - b.example.com',
      '    # END connector-spec-hosts',
      '    - other',
      '',
    ].join('\n')
  );
});

test('fails without the markers', () => {
  assert.throws(() => replaceBlock('network: {}', ['a.example.com']), /Missing/);
});

// Whether update-connector-fixer.md lists the current hosts is not tested here: this file runs on
// every PR the lock validation runs on, so a list gone stale on main would fail them all. The
// validation workflow runs `connector_spec_hosts.js --check` instead, only on PRs that change the
// list's inputs, and the weekly drift refresh regenerates it.
