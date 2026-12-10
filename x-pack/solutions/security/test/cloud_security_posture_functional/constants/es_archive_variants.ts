/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const ES_ARCHIVES_PATH =
  'x-pack/solutions/security/test/cloud_security_posture_functional/es_archives';

const archivePath = (name: string): string => `${ES_ARCHIVES_PATH}/${name}`;

/** Archives the graph suites load; every variant starts from the same ones. */
export const ES_ARCHIVES = {
  /** Okta system logs data stream. */
  logsOktaSystem: archivePath('logs_okta_system'),
  /** GCP audit logs data stream. */
  logsGcpAudit: archivePath('logs_gcp_audit'),
  /** Alerts built from the GCP audit events, with the alert mappings that include actor and target. */
  securityAlertsModifiedMappings: archivePath('security_alerts_modified_mappings'),
  /** Alerts built from the GCP audit events, with ECS-only alert mappings. */
  securityAlertsEcsOnlyMappings: archivePath('security_alerts_ecs_only_mappings'),
  /** Entity store v2 latest index (lookup mode). */
  entityStoreV2: archivePath('entity_store_v2'),
} as const;

export interface EsArchiveVariant {
  /** Index mode the log data streams are created with. */
  indexMode: 'logsdb' | 'logsdb_columnar';
  /**
   * Archives holding only a `data.json`, keyed by the alert archive they stand in for. Their
   * documents replace the ones of that archive, which keeps its index and mappings.
   */
  alertDocsOverrides?: Readonly<Record<string, string>>;
}

/**
 * Fixture variants the graph suites run against. Both reuse the archives in `ES_ARCHIVES`: the
 * logsdb_columnar variant creates the log data streams in `logsdb_columnar` index mode instead
 * of the archive's `logsdb`, and stores the alert documents with a flat `_source`, which is what
 * alerts built from logsdb_columnar events look like.
 */
export const ES_ARCHIVE_VARIANTS: readonly EsArchiveVariant[] = [
  { indexMode: 'logsdb' },
  {
    indexMode: 'logsdb_columnar',
    alertDocsOverrides: {
      [ES_ARCHIVES.securityAlertsModifiedMappings]: archivePath(
        'security_alerts_modified_mappings_logsdb_columnar'
      ),
      [ES_ARCHIVES.securityAlertsEcsOnlyMappings]: archivePath(
        'security_alerts_ecs_only_mappings_logsdb_columnar'
      ),
    },
  },
];
