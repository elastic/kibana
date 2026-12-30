/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { collectPortability } from './collect_portability';

describe('collectPortability', () => {
  it('gives every action of a connector a state and its vendor-spec facts', async () => {
    const documents = await collectPortability({ connectorIds: ['abuseipdb', 'postgresql'] });
    const byConnector = Object.groupBy(documents, ({ connector_id: id }) => id);

    expect(Object.keys(byConnector).sort()).toEqual(['.abuseipdb', '.postgresql']);
    expect(byConnector['.abuseipdb']?.length).toBeGreaterThan(0);
    for (const document of byConnector['.abuseipdb'] ?? []) {
      expect(document).toMatchObject({ vendor_spec: expect.stringMatching(/tracked|untracked/) });
    }
    // A database connector can never be declarative, and says why: its SQL checks need code.
    for (const document of byConnector['.postgresql'] ?? []) {
      expect(document).toMatchObject({
        state: 'not_portable',
        code: expect.stringMatching(/database_client|parsing_safety_check/),
      });
      expect(document.blocker).toBe('never');
    }
  }, 120_000);

  it('carries the exemption of a connector that can have no vendor spec', async () => {
    const documents = await collectPortability({ connectorIds: ['cisco_ftd'] });

    expect(documents.length).toBeGreaterThan(0);
    for (const document of documents) {
      expect(document).toMatchObject({
        vendor_spec: 'exempt',
        exemption_api_type: 'no_public_spec',
        exemption_blocked_by: null,
      });
      expect(document.exemption_reason).toEqual(expect.any(String));
    }
  }, 120_000);

  it('leaves the blocker empty for a portable action and names the issue for others', async () => {
    const documents = await collectPortability({ connectorIds: ['abuseipdb', 'slack2'] });

    const unplanned = ['handler_default', 'current_time', 'body_type'];
    for (const { state, blocker, code } of documents) {
      if (state === 'portable' || unplanned.includes(code ?? '')) {
        expect(blocker).toBeNull();
      } else {
        expect(code).not.toBeNull();
        expect(blocker).toEqual(expect.any(String));
      }
    }
  }, 120_000);

  it('moves a response type to chained requests when the action calls several operations', async () => {
    const documents = await collectPortability({ connectorIds: ['mattermost'] });
    const listTeams = documents.find(({ action }) => action === 'listTeams');

    expect(listTeams).toMatchObject({
      state: 'not_portable',
      code: 'chained_requests',
      blocker: 'never',
      emulator_operations: 2,
      vendor_spec: 'tracked',
    });
    expect(listTeams?.reason).toContain('one run calls 2 operations');
  }, 300_000);

  it('finds the request a handler only makes when its first one finds something', async () => {
    const documents = await collectPortability({ connectorIds: ['pingone'] });

    expect(documents.find(({ action }) => action === 'revokeUserSessions')).toMatchObject({
      state: 'not_portable',
      code: 'chained_requests',
      blocker: 'never',
      reason: "run against the vendor's spec, one run calls 2 operations",
      loosened: null,
      reshaped: null,
    });
  }, 300_000);
});
