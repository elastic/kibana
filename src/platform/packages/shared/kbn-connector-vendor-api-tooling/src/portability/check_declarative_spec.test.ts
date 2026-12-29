/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import { REPO_ROOT } from '@kbn/repo-info';
import { join } from 'path';
import { checkDeclarativeSpec } from './check_declarative_spec';

const FIXTURES = join(
  REPO_ROOT,
  'x-pack/platform/plugins/shared/actions/server/lib/declarative_connectors/__fixtures__'
);

describe('checkDeclarativeSpec', () => {
  it('accepts a spec Kibana accepts and lists its actions', () => {
    const result = checkDeclarativeSpec(readFileSync(join(FIXTURES, 'abuseipdb-1.1.yaml'), 'utf8'));
    expect(result).toEqual({ valid: true, actions: expect.any(Array) });
  });

  it('reports why Kibana refuses a spec', () => {
    const result = checkDeclarativeSpec('metadata: {}');
    expect(result).toEqual({ valid: false, error: expect.any(String) });
  });
});
