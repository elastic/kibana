/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isInstalled } from './exec';

describe('isInstalled', () => {
  it('finds a binary that starts', async () => {
    expect(await isInstalled(process.execPath)).toBe(true);
  });

  it('reports a binary that does not exist', async () => {
    expect(await isInstalled('streams-dev-no-such-tool')).toBe(false);
  });
});
