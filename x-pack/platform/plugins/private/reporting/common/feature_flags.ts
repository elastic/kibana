/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Serverless-only gates for PDF and PNG reports. Both default to `false`. They hide reports that
 * `xpack.reporting.export_types` has enabled, but cannot enable ones it has not.
 */
export const REPORTING_SERVERLESS_ON_DEMAND_EXPORT_ENABLED =
  'reporting.serverlessOnDemandExportEnabled';
export const REPORTING_SERVERLESS_SCHEDULED_EXPORT_ENABLED =
  'reporting.serverlessScheduledExportEnabled';

/**
 * Kill switch for the CSV exports of the Discover UI (the Export and Schedule export flyouts). Defaults to
 * `true` (csv_v2). Set it to `false` to go back to csv_searchsource for non ES|QL exports. ES|QL exports always
 * use csv_v2.
 *
 * It is read in the browser, so it only decides which report type the Discover UI creates. It does not
 * affect the reporting API, schedules that already exist (they keep the report type they were created with),
 * or the CSV panel action of dashboards, which still uses csv_searchsource for non ES|QL panels.
 */
export const REPORTING_DISCOVER_CSV_V2_ENABLED = 'reporting.discoverCsvV2Enabled';
