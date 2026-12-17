/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';

/** What the misconfiguration flyout renders for the seeded finding. */
export const MISCONFIGURATION = {
  ruleName: 'Scout misconfiguration rule',
  ruleSection: 'Scout section',
  resourceName: 'scout-misconfigured-resource',
} as const;

/** What the vulnerability flyout renders for the seeded finding. */
export const VULNERABILITY = {
  id: 'CVE-2099-0001',
  title: 'Scout vulnerability in scout-package',
  packageName: 'scout-package',
  packageVersion: '1.0.0',
  resourceName: 'scout-vulnerable-resource',
} as const;

/**
 * The misconfiguration goes to a third-party latest index (`security_solution-<integration>.
 * misconfiguration_latest`), one per space, which the CSP index pattern reads. The vulnerability
 * can't: no Security role grants read on `security_solution-*.vulnerability_latest`, so it goes to
 * the native latest index, which `logs-*` covers and every worker shares.
 */
const getIntegration = (spaceId: string) =>
  `scoutflyout${spaceId.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
const getMisconfigurationIndex = (spaceId: string) =>
  `security_solution-${getIntegration(spaceId)}.misconfiguration_latest`;
const VULNERABILITY_INDEX = 'logs-cloud_security_posture.vulnerabilities_latest-default';

/** Resource ids are per space: the finding flyouts look findings up across every index, and the
 * vulnerability index is shared. */
export const getMisconfigurationResourceId = (spaceId: string) =>
  `scout-misconfiguration-${getIntegration(spaceId)}`;
export const getVulnerabilityResourceId = (spaceId: string) =>
  `scout-vulnerability-${getIntegration(spaceId)}`;
/** The vulnerability flyout looks a finding up by `event.id` too, and requires it to be absent
 * when the link carries none. */
export const getVulnerabilityEventId = (spaceId: string) =>
  `scout-vulnerability-event-${getIntegration(spaceId)}`;

// The finding flyouts and the insights query with `term`/`terms`, so strings must be keywords.
const MAPPINGS = {
  dynamic_templates: [{ strings: { match_mapping_type: 'string', mapping: { type: 'keyword' } } }],
  properties: {
    '@timestamp': { type: 'date' },
    vulnerability: { properties: { score: { properties: { base: { type: 'float' } } } } },
  },
} as const;

const recreateIndex = async (esClient: EsClient, index: string) => {
  await esClient.indices.delete({ index, ignore_unavailable: true });
  await esClient.indices.create({ index, mappings: MAPPINGS });
};

/** One failed misconfiguration and one high vulnerability on `hostName`. */
export const indexCspFindings = async (esClient: EsClient, spaceId: string, hostName: string) => {
  const now = new Date().toISOString();
  const integration = getIntegration(spaceId);

  const misconfigurationIndex = getMisconfigurationIndex(spaceId);
  await recreateIndex(esClient, misconfigurationIndex);
  await esClient.index({
    index: misconfigurationIndex,
    refresh: true,
    document: {
      '@timestamp': now,
      host: { name: hostName },
      resource: {
        id: getMisconfigurationResourceId(spaceId),
        name: MISCONFIGURATION.resourceName,
        sub_type: 'scout sub type',
        type: 'scout type',
      },
      result: { evaluation: 'failed' },
      rule: {
        id: `scout-rule-${integration}`,
        name: MISCONFIGURATION.ruleName,
        section: MISCONFIGURATION.ruleSection,
        benchmark: {
          id: 'cis_k8s',
          posture_type: 'kspm',
          name: 'CIS Kubernetes V1.23',
          version: 'v1.0.0',
          rule_number: '1.1.1',
        },
        type: 'process',
      },
      data_stream: { dataset: `${integration}.misconfiguration` },
      observer: { vendor: 'Scout' },
    },
  });

  await deleteVulnerability(esClient, spaceId);
  // A `logs-*` data stream: documents can only be created.
  await esClient.index({
    index: VULNERABILITY_INDEX,
    op_type: 'create',
    refresh: true,
    document: {
      '@timestamp': now,
      host: { name: hostName },
      resource: { id: getVulnerabilityResourceId(spaceId), name: VULNERABILITY.resourceName },
      package: {
        name: VULNERABILITY.packageName,
        version: VULNERABILITY.packageVersion,
        fixed_version: '1.0.1',
      },
      vulnerability: {
        id: VULNERABILITY.id,
        title: VULNERABILITY.title,
        description: 'A vulnerability seeded by the flyout Scout specs.',
        severity: 'HIGH',
        score: { base: 8.1, version: '3.1' },
        enumeration: 'CVE',
        published_date: '2099-01-01T00:00:00.000Z',
        scanner: { vendor: 'Scout' },
        reference: 'https://example.com/scout',
      },
      event: { id: getVulnerabilityEventId(spaceId), kind: 'state' },
      data_stream: { dataset: 'cloud_security_posture.vulnerabilities' },
      observer: { vendor: 'Scout' },
    },
  });
};

const deleteVulnerability = async (esClient: EsClient, spaceId: string) => {
  await esClient.deleteByQuery({
    index: VULNERABILITY_INDEX,
    ignore_unavailable: true,
    refresh: true,
    query: { term: { 'resource.id': getVulnerabilityResourceId(spaceId) } },
  });
};

export const deleteCspFindings = async (esClient: EsClient, spaceId: string) => {
  await esClient.indices.delete({
    index: getMisconfigurationIndex(spaceId),
    ignore_unavailable: true,
  });
  await deleteVulnerability(esClient, spaceId);
};
