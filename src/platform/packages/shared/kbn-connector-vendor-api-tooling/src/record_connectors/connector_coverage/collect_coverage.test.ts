/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { REPO_ROOT } from '@kbn/repo-info';
import { readExemptions } from './exemptions';
import { listConnectors } from '../../shared/common/find_connector';
import { serializeDocuments } from '../../shared/common/serialize_documents';
import { collectCoverage } from './collect_coverage';

describe('collectCoverage', () => {
  it('describes every connector in all_specs.ts once', async () => {
    const documents = await collectCoverage(REPO_ROOT);
    const expected = (await listConnectors()).map(({ connector }) => connector.metadata.id);

    expect(documents.map(({ connector_id: id }) => id).sort()).toEqual([...expected].sort());
  });

  it('writes the same documents as NDJSON and as one JSON array', async () => {
    const documents = await collectCoverage(REPO_ROOT);

    const ndjson = serializeDocuments(documents, { asJson: false });
    const json = serializeDocuments(documents, { asJson: true });

    expect(ndjson.endsWith('\n')).toBe(true);
    expect(
      ndjson
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line))
    ).toEqual(documents);
    expect(JSON.parse(json)).toEqual(documents);
    expect(json.trimStart().startsWith('[')).toBe(true);
  });

  it('writes an empty JSON array and an empty NDJSON file for no documents', () => {
    expect(serializeDocuments([], { asJson: true })).toBe('[]\n');
    expect(serializeDocuments([], { asJson: false })).toBe('');
  });

  it('gives every API type of a connector an action count', async () => {
    const documents = await collectCoverage(REPO_ROOT);

    for (const { api_types: types, api_type_actions: counts } of documents) {
      expect(Object.keys(counts).sort()).toEqual([...types]);
    }
  });

  it('reports the actions each connector declares, which api_type_actions does not', async () => {
    const documents = await collectCoverage(REPO_ROOT);
    const declared = new Map(
      (await listConnectors()).map(({ connector }) => [
        connector.metadata.id,
        Object.keys(connector.actions).length,
      ])
    );

    for (const { connector_id: id, total_actions: total } of documents) {
      expect(total).toBe(declared.get(id));
    }
  });

  it('describes every exempt connector by its committed exemption', async () => {
    const documents = await collectCoverage(REPO_ROOT);
    const byId = new Map(documents.map((document) => [document.connector_id, document]));
    // Driven by the committed list, not by the documents: filtering on `exemption_reason`
    // would drop a connector whose exemption the collector lost, and pass on the rest.
    const exemptions = readExemptions();

    expect(Object.keys(exemptions).length).toBeGreaterThan(0);
    for (const [id, exemption] of Object.entries(exemptions)) {
      const document = byId.get(id);
      expect({
        id,
        apiTypes: document?.api_types,
        reason: document?.exemption_reason,
        category: document?.exemption_category,
        blockedBy: document?.exemption_blocked_by,
      }).toEqual({
        id,
        apiTypes: [exemption.apiType],
        reason: exemption.reason,
        category: exemption.category,
        blockedBy: exemption.category === 'temporary' ? exemption.blockedBy : undefined,
      });
    }
  });

  it('never counts an unemulated connector as drift-protected', async () => {
    const documents = await collectCoverage(REPO_ROOT);

    expect(
      documents.some(({ drift_protection: driftProtection }) => driftProtection === 'full')
    ).toBe(true);
    expect(documents.some(({ emulated }) => !emulated)).toBe(true);
    for (const { emulated, drift_protection: driftProtection } of documents) {
      if (!emulated) expect(driftProtection).toBe('none');
      else expect(['full', 'captured_only', 'none']).toContain(driftProtection);
    }
  });
});
