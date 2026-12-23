/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { globalSetupHook, tags } from '@kbn/scout';

// Holds the animals-* and logstash-* indices
const DASHBOARD_DATA_ES_ARCHIVE =
  'src/platform/test/functional/fixtures/es_archiver/dashboard/current/data';
// Holds the kibana_sample_data_flights index, with fixed dates
const FLIGHTS_ES_ARCHIVE =
  'src/platform/test/functional/fixtures/es_archiver/kibana_sample_data_flights';

globalSetupHook(
  'Ingest ES data needed for Controls tests',
  { tag: tags.deploymentAgnostic },
  async ({ esArchiver, log }) => {
    log.info('[setup] Loading ES archives for Controls Scout tests...');
    await esArchiver.loadIfNeeded(DASHBOARD_DATA_ES_ARCHIVE);
    await esArchiver.loadIfNeeded(FLIGHTS_ES_ARCHIVE);
    log.info('[setup] Controls ES archives loaded successfully');
  }
);
