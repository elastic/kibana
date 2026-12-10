/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const ES_ARCHIVES_PATH =
  'x-pack/solutions/security/test/cloud_security_posture_functional/es_archives';

export interface EsArchiveVariant {
  /** Index mode the log data streams in this variant are created with. */
  indexMode: 'logsdb' | 'logsdb_columnar';
  archives: {
    /** Okta system logs data stream. */
    logsOktaSystem: string;
    /** GCP audit logs data stream. */
    logsGcpAudit: string;
    /** Alerts built from the GCP audit events, with the alert mappings that include actor and target. */
    securityAlertsModifiedMappings: string;
    /** Alerts built from the GCP audit events, with ECS-only alert mappings. */
    securityAlertsEcsOnlyMappings: string;
    /** Entity store v2 latest index (lookup mode); identical for every variant. */
    entityStoreV2: string;
  };
}

const archivePath = (name: string): string => `${ES_ARCHIVES_PATH}/${name}`;

/**
 * Fixture sets the graph suites run against. The logsdb_columnar set creates the log data streams
 * in `logsdb_columnar` index mode and stores the alert documents with a flat `_source`, which is what
 * alerts built from logsdb_columnar events look like.
 */
export const ES_ARCHIVE_VARIANTS: readonly EsArchiveVariant[] = [
  {
    indexMode: 'logsdb',
    archives: {
      logsOktaSystem: archivePath('logs_okta_system'),
      logsGcpAudit: archivePath('logs_gcp_audit'),
      securityAlertsModifiedMappings: archivePath('security_alerts_modified_mappings'),
      securityAlertsEcsOnlyMappings: archivePath('security_alerts_ecs_only_mappings'),
      entityStoreV2: archivePath('entity_store_v2'),
    },
  },
  {
    indexMode: 'logsdb_columnar',
    archives: {
      logsOktaSystem: archivePath('logs_okta_system_logsdb_columnar'),
      logsGcpAudit: archivePath('logs_gcp_audit_logsdb_columnar'),
      securityAlertsModifiedMappings: archivePath(
        'security_alerts_modified_mappings_logsdb_columnar'
      ),
      securityAlertsEcsOnlyMappings: archivePath(
        'security_alerts_ecs_only_mappings_logsdb_columnar'
      ),
      entityStoreV2: archivePath('entity_store_v2'),
    },
  },
];
