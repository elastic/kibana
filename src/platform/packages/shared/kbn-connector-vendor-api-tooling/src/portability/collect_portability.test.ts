/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { checkDeclarativeSpec } from './check_declarative_spec';
import { collectPortability, collectPortabilityWithSpecs } from './collect_portability';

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

  it('gives a spec with the actions it calls portable, which the parser accepts', async () => {
    // Mattermost loses listTeams to the run against the vendor's spec, after the port took it.
    const { documents, specs } = await collectPortabilityWithSpecs({
      connectorIds: ['abuseipdb', 'gmail', 'mattermost', 'postgresql'],
    });

    expect(specs.map(({ connectorId }) => connectorId)).not.toContain('.postgresql');
    expect(specs.map(({ connectorId }) => connectorId)).toContain('.abuseipdb');
    // Gmail's writes check the granted scope before they make the request.
    expect(specs.find(({ connectorId }) => connectorId === '.gmail')?.missing).toContainEqual({
      action: 'markAsRead',
      code: 'auth_check_message',
    });
    expect(specs.find(({ connectorId }) => connectorId === '.abuseipdb')?.missing).toEqual([]);
    for (const { connectorId, yaml = '', missing } of specs) {
      const portable = documents.filter(
        ({ connector_id: id, state }) => id === connectorId && state === 'portable'
      );
      expect(checkDeclarativeSpec(yaml)).toEqual({
        valid: true,
        actions: portable
          .map(({ action }) => action)
          .filter((name) => !missing.some(({ action }) => action === name)),
      });
      expect(parse(yaml)).toMatchObject({ schemaVersion: 1, id: connectorId });
    }
  }, 300_000);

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

    for (const { state, blocker, code } of documents) {
      if (state === 'portable') {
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
      blocker: '313369',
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
      blocker: '313369',
      reason: "run against the vendor's spec, one run calls 2 operations",
      loosened: null,
      reshaped: null,
    });
  }, 300_000);
});
