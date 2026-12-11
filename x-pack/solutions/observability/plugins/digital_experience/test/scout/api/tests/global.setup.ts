/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { globalSetupHook } from '@kbn/scout-oblt';
import { ES_ARCHIVES } from '../../common/fixtures/constants';
import {
  CRASH_DATA_NAMESPACES,
  ingestMobileCrashData,
} from '../../common/fixtures/mobile_crash_data';
import { ingestMobileData } from '../../common/fixtures/mobile_data';
import { ingestJsErrorData } from '../../common/fixtures/js_error_data';
import { ingestOtelRumData } from '../../common/fixtures/otel_rum_data';
import { ingestTimeZoneData } from '../../common/fixtures/time_zone_data';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

globalSetupHook(
  'Ingest RUM test data',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  async ({ esArchiver, esClient, config }) => {
    await ingestOtelRumData(esClient);
    await ingestJsErrorData(esClient);
    await ingestTimeZoneData(esClient);
    await ingestMobileData(esClient);
    await ingestMobileCrashData(esClient, CRASH_DATA_NAMESPACES.api);

    // CI runs the setup in every lane of this config; only stateful specs read Classic RUM data,
    // and the archive's ILM settings do not exist on serverless.
    if (config.serverless) {
      return;
    }
    await esArchiver.loadIfNeeded(ES_ARCHIVES.RUM_TEST_DATA);
  }
);
