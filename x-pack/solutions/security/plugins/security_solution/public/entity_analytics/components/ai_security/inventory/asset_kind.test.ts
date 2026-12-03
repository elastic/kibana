/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { countByAssetKind, getAssetKind } from './asset_kind';

describe('asset kind', () => {
  it('reads the kind from what the source can identify', () => {
    expect(getAssetKind({ kind: 'hosted', counts: { agent_run: 2 } })).toBe('deployment');
    expect(getAssetKind({ kind: 'account', counts: { conversation: 3 } })).toBe('runtime_instance');
    expect(getAssetKind({ kind: 'install', counts: { endpoint_launch: 1 } })).toBe('process');
    expect(getAssetKind({ kind: 'account', counts: { mcp_connection: 2 } })).toBe('mcp_server');
  });

  it('counts by kind and never adds two kinds together', () => {
    expect(
      countByAssetKind([
        { kind: 'account', counts: { conversation: 1 } },
        { kind: 'account', counts: { conversation: 1 } },
        { kind: 'install', counts: { endpoint_launch: 1 } },
      ])
    ).toEqual([
      { kind: 'runtime_instance', count: 2 },
      { kind: 'process', count: 1 },
    ]);
  });
});
