/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Lists the hosts the connectors' vendor API specs are fetched from, so the
 * `update-connector-fixer` workflow can let its agent reach them through the gh-aw
 * firewall, and nothing else.
 *
 * gh-aw compiles the firewall's allowlist into the lock file, so it can't follow the
 * connector of the run. The list is the union of every `sources.<name>.url` and
 * `sources.<name>.latest.url` in `vendor_api/manifest.json`, kept in the workflow between
 * the BEGIN and END markers. Captured sources are left out: the drift check never fetches them.
 *
 *   node .github/scripts/connector_spec_hosts.js                 print the hosts
 *   node .github/scripts/connector_spec_hosts.js --write <file>  rewrite the marked block
 *   node .github/scripts/connector_spec_hosts.js --check <file>  fail when the block is stale
 */

const fs = require('fs');
const path = require('path');

const SPECS_DIR = path.join(
  __dirname,
  '..',
  '..',
  'src/platform/packages/shared/kbn-connector-specs/src/specs'
);
const BEGIN = '# BEGIN connector-spec-hosts';
const END = '# END connector-spec-hosts';

// Hosts a manifest names that must not be reachable by the agent.
const EXCLUDED_HOSTS = new Set([
  // reader proxies that fetch any URL they're given: allowing them opens the firewall to everything
  'r.jina.ai',
  's.jina.ai',
]);

// Hosts the manifests' URLs redirect to, which the agent has to reach to follow them.
const REDIRECT_TARGET_HOSTS = [
  // ansible.readthedocs.io
  'docs.ansible.com',
  // the GitHub release asset behind opensearch_aws_opensearch_service's spec URL
  'release-assets.githubusercontent.com',
];

const hostOf = (url) => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' ? hostname : undefined;
  } catch {
    return undefined;
  }
};

// Every `vendor_api/manifest.json` under the specs, however deep the connector is nested (`atlassian/jira-cloud`).
const findManifests = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return findManifests(entryPath);
    return entry.name === 'manifest.json' && path.basename(dir) === 'vendor_api' ? [entryPath] : [];
  });

const collectHosts = (specsDir = SPECS_DIR) => {
  const hosts = new Set();
  for (const manifestPath of findManifests(specsDir)) {
    const { sources = {} } = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    for (const { url, latest, captured } of Object.values(sources)) {
      if (captured) continue;
      for (const candidate of [url, latest && latest.url]) {
        const host = candidate && hostOf(candidate);
        if (host && !EXCLUDED_HOSTS.has(host)) hosts.add(host);
      }
    }
  }
  return [...hosts].sort();
};

// The manifests' hosts plus the redirect targets, which no manifest names.
const allowedHosts = (specsDir = SPECS_DIR) =>
  [...new Set([...collectHosts(specsDir), ...REDIRECT_TARGET_HOSTS])].sort();

const renderBlock = (hosts, indent) =>
  [BEGIN, ...hosts.map((host) => `- ${host}`), END].map((line) => `${indent}${line}`).join('\n');

const BLOCK = new RegExp(`^([ \\t]*)${BEGIN}[\\s\\S]*?^[ \\t]*${END}$`, 'm');

const replaceBlock = (source, hosts) => {
  const match = BLOCK.exec(source);
  if (!match) throw new Error(`Missing "${BEGIN}" ... "${END}" markers`);
  return source.replace(BLOCK, renderBlock(hosts, match[1]));
};

const main = () => {
  const [mode, file] = process.argv.slice(2);
  const hosts = allowedHosts();

  if (!mode) {
    console.log(hosts.join('\n'));
    return;
  }
  if (!['--write', '--check'].includes(mode) || !file) {
    console.error('Usage: connector_spec_hosts.js [--write|--check <workflow.md>]');
    process.exit(2);
  }

  const current = fs.readFileSync(file, 'utf8');
  const next = replaceBlock(current, hosts);
  if (mode === '--write') {
    fs.writeFileSync(file, next);
    console.log(`Wrote ${hosts.length} hosts to ${file}`);
  } else if (next !== current) {
    console.error(
      `::error file=${file}::The connector spec hosts are out of date. Run \`node .github/scripts/connector_spec_hosts.js --write ${file}\`, then recompile the lock file with the pinned gh-aw: \`node scripts/ensure_gh_aw_version.js && gh aw compile update-connector-fixer --no-check-update\`.`
    );
    process.exit(1);
  }
};

if (require.main === module) main();

module.exports = { allowedHosts, collectHosts, replaceBlock };
