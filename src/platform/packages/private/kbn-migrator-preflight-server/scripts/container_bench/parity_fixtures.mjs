/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { parse as parseYaml } from 'yaml';
import {
  REPO_ROOT,
  createPasswordProtectedKeystore,
  generateTlsFixtures,
} from './docker_utils.mjs';

const getNestedValue = (obj, dottedPath) =>
  dottedPath
    .split('.')
    .reduce(
      (acc, segment) =>
        acc && typeof acc === 'object' && !Array.isArray(acc) ? acc[segment] : undefined,
      obj
    );

const assignDotted = (target, obj, prefix = []) => {
  Object.entries(obj ?? {}).forEach(([key, val]) => {
    const path = [...prefix, ...key.split('.')];
    if (val && typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length > 0) {
      assignDotted(target, val, path);
      return;
    }
    const leafParent = path.slice(0, -1).reduce((cursor, seg) => {
      if (!cursor[seg] || typeof cursor[seg] !== 'object' || Array.isArray(cursor[seg])) {
        cursor[seg] = {};
      }
      return cursor[seg];
    }, target);
    leafParent[path[path.length - 1]] = val;
  });
};

export const computeExpectedPrefixes = (manifest, profile, tier) => {
  const files = [
    'serverless.yml',
    `serverless.${profile}.yml`,
    ...(tier ? [`serverless.${profile}.${tier}.yml`] : []),
    ...(!tier && profile === 'oblt' ? ['serverless.oblt.complete.yml'] : []),
    ...(!tier && profile === 'security' ? ['serverless.security.complete.yml'] : []),
  ];
  const merged = {};
  files.forEach((file) => {
    const parsed = parseYaml(readFileSync(join(REPO_ROOT, 'config', file), 'utf8'));
    assignDotted(merged, parsed);
  });

  const allowGroups = new Set(getNestedValue(merged, 'plugins.allowlistPluginGroups') ?? []);
  const aliasMap = new Map(
    manifest.appliedEnablementAliases.map((a) => [a.toNamespace, a.fromNamespace])
  );

  const initialActive = new Set(
    Object.entries(manifest.plugins)
      .filter(([, plugin]) => {
        const inGroup = plugin.group === 'common' || allowGroups.has(plugin.group);
        if (!inGroup) {
          return false;
        }
        const direct = plugin.configPath
          ? getNestedValue(merged, `${plugin.configPath}.enabled`)
          : undefined;
        const aliasFrom = aliasMap.get(plugin.configPath);
        const aliased =
          direct === undefined &&
          aliasFrom &&
          getNestedValue(merged, plugin.configPath) === undefined
            ? getNestedValue(merged, `${aliasFrom}.enabled`)
            : undefined;
        const enabled = direct ?? aliased ?? plugin.defaultEnabled;
        return enabled === true;
      })
      .map(([id]) => id)
  );

  const prune = (current) => {
    const next = new Set(
      [...current].filter((id) =>
        manifest.plugins[id].requiredPlugins.every((req) => current.has(req))
      )
    );
    return next.size === current.size ? current : prune(next);
  };
  const activePlugins = prune(initialActive);

  return Object.entries(manifest.indices)
    .filter(([, entries]) =>
      entries.some((entry) => entry.pluginId === 'core' || activePlugins.has(entry.pluginId))
    )
    .map(([prefix]) => prefix);
};

export const prepareParityFixtures = (fixturesDir, manifest) => {
  mkdirSync(fixturesDir, { recursive: true });
  generateTlsFixtures(join(fixturesDir, 'certs'));
  createPasswordProtectedKeystore(join(fixturesDir, 'locked.keystore'), 'secret-pass', {
    'elasticsearch.password': 'should-never-load',
  });
  writeFileSync(join(fixturesDir, 'corrupt-manifest.json'), '{not-valid-json', 'utf8');
  writeFileSync(
    join(fixturesDir, 'bad-schema-manifest.json'),
    JSON.stringify({ ...manifest, schemaVersion: 999 }),
    'utf8'
  );
  writeFileSync(
    join(fixturesDir, 'wip-manifest.json'),
    JSON.stringify({ ...manifest, wipTypes: ['config'] }),
    'utf8'
  );
  writeFileSync(
    join(fixturesDir, 'stale-version-manifest.json'),
    JSON.stringify({ ...manifest, kibanaVersion: '9.0.0' }),
    'utf8'
  );
  writeFileSync(
    join(fixturesDir, 'stale-sha-manifest.json'),
    JSON.stringify({ ...manifest, commitSha: '0000000000000000000000000000000000000000' }),
    'utf8'
  );
};
