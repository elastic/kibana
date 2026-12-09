/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
// Same map EuiIcon resolves names from; an unknown name renders a broken image.
// @ts-expect-error EUI ships no type declarations for this internal module.
import { typeToPathMap } from '@elastic/eui/lib/components/icon/icon_map';

const ROOT = join(__dirname, '..');
const TEAM_FILES = [
  'list/automations_empty_prompt.tsx',
  'list/automation_team_filter.tsx',
  'flyouts/form/teams_field.tsx',
  'detail_flyout/automation_detail_flyout.tsx',
  'list/automations_table.tsx',
];

describe('automation team icons', () => {
  it.each(TEAM_FILES)('%s only uses icon names EUI knows', (file) => {
    const source = readFileSync(join(ROOT, file), 'utf8');
    const names = [...source.matchAll(/(?:iconType=|<EuiIcon type=)["']([A-Za-z0-9_]+)["']/g)].map(
      (match) => match[1]
    );
    names.forEach((name) => expect(Object.keys(typeToPathMap)).toContain(name));
  });
});
