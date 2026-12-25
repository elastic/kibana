/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sha256 } from './canonical';
import type { Fields } from './pack';

const NAMES = [
  'adiaz',
  'bkowalski',
  'cmensah',
  'dnguyen',
  'efischer',
  'fpetrov',
  'gsilva',
  'hlindgren',
  'ikhan',
  'jmoreau',
  'kosei',
  'lbianchi',
  'mabdi',
  'ntanaka',
  'oalvarez',
  'pdubois',
  'qwang',
  'rhughes',
  'sfarouk',
  'tnilsson',
  'uakintola',
  'vcosta',
  'wmartin',
  'xzhou',
  'ybrandt',
  'zhaddad',
  'svc-batch-01',
  'svc-sync',
  'svc-export',
  'svc-metrics',
  'svc-backup',
  'ci-runner-3',
  'ci-deploy-eu',
  'deploy-bot',
  'report-svc',
  'etl-worker',
  'data-loader',
  'ops-oncall',
  'sre-rotation',
  'dev-intern-2',
  'contractor-17',
  'contractor-22',
  'vendor-support',
  'audit-readonly',
  'release-bot',
  'build-agent-9',
  'infra-admin',
  'it-helpdesk',
];

const ADDRESSES = ['192.0.2.', '198.51.100.', '203.0.113.'].flatMap((range) =>
  Array.from({ length: 12 }, (_, index) => `${range}${20 + index * 7}`)
);

const DISPLAY_KEYS = ['user.full_name', 'okta.actor.display_name'];
const NAME_KEY = 'user.name';
const ADDRESS_KEY = 'source.ip';

const permutationFor = <T>(pool: T[], seed: string): T[] =>
  [...pool].sort((a, b) => sha256(`${seed}:${a}`).localeCompare(sha256(`${seed}:${b}`)));

const replaceIn = (value: unknown, from: string, to: string): unknown => {
  if (typeof value === 'string') return value.split(from).join(to);
  if (Array.isArray(value)) return value.map((item) => replaceIn(item, from, to));
  return value;
};

const titleCase = (name: string): string =>
  name
    .split(/[-.]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

export const neutralFields = (
  fields: Fields,
  ruleId: string,
  slot: number,
  fixedKeys: string[]
): Fields => {
  const names = permutationFor(NAMES, `name:${ruleId}`);
  const addresses = permutationFor(ADDRESSES, `address:${ruleId}`);
  let result = { ...fields };
  const user = fields[NAME_KEY];
  if (typeof user === 'string' && !fixedKeys.includes(NAME_KEY)) {
    const name = names[slot % names.length];
    const replacement = user.includes('@') ? `${name}@corp.example.cloud` : name;
    result = Object.fromEntries(
      Object.entries(result).map(([key, value]) => [key, replaceIn(value, user, replacement)])
    );
    DISPLAY_KEYS.filter((key) => key in result && !fixedKeys.includes(key)).forEach((key) => {
      result[key] = titleCase(name);
    });
  }
  const address = fields[ADDRESS_KEY];
  if (typeof address === 'string' && !fixedKeys.includes(ADDRESS_KEY)) {
    const replacement = addresses[slot % addresses.length];
    result = Object.fromEntries(
      Object.entries(result).map(([key, value]) => [key, replaceIn(value, address, replacement)])
    );
  }
  return result;
};
