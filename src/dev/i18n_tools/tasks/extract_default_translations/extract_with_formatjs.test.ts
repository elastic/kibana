/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'path';
import { normalizePath } from '../../utils';
import { runForNamespacePath } from './extract_with_formatjs';

const fixtureRoot = path.resolve(__dirname, '..', '..', '__fixtures__', 'untracked_namespaces');

describe('runForNamespacePath', () => {
  it('skips paths overridden to "skip" unless a nearer override says "extract"', async () => {
    const messages = await runForNamespacePath(
      [path.join(fixtureRoot, 'registered'), path.join(fixtureRoot, 'excluded')],
      {
        [normalizePath(fixtureRoot)]: { extraction: 'skip', reason: 'fixture' },
        [normalizePath(path.join(fixtureRoot, 'registered'))]: {
          extraction: 'extract',
          reason: 'fixture',
        },
      }
    );

    expect([...messages.keys()]).toEqual(['registered.hello']);
  });
});
