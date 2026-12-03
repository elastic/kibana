/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { mobileDocuments } from '../../../common/mobile/documents';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../common/mobile/fields';
import { mobilePanelQuery } from '../../../common/mobile/filters';
import {
  FREEZE_REPORTS_LOOKBACK_MS,
  withFreezeReports,
  type FreezeReportsRow,
} from '../../../common/mobile/freezes';
import { OTEL_LOGS_INDEX } from '../../../common/otel_data';
import { runEsql, timeFilter } from '../../lib/esql';

/** Whether the application reported an ANR (EDOT Android) and a hang (EDOT iOS). */
export interface FreezeReports {
  anr: boolean;
  hang: boolean;
}

/**
 * Whether the application reported each kind of freeze in the range or `FREEZE_REPORTS_LOOKBACK_MS`
 * before its end, whichever is longer. Of the whole application, not a release or OS, as it tells
 * whether its SDKs report freezes at all.
 */
export const getFreezeReports = async ({
  esClient,
  serviceName,
  start,
  end,
  environment,
}: {
  esClient: TracedElasticsearchClient;
  serviceName: string;
  start: number;
  end: number;
  environment?: string;
}): Promise<FreezeReports> => {
  const filter = timeFilter(Math.min(start, end - FREEZE_REPORTS_LOOKBACK_MS), end, environment);
  const [row] = await runEsql<FreezeReportsRow>(
    esClient,
    'get_mobile_freeze_reports',
    withFreezeReports(
      mobilePanelQuery({ serviceName }, mobileDocuments({ indices: [OTEL_LOGS_INDEX] }))
    ),
    // Freezes are logs with a kind, so the scan skips every other document
    { bool: { filter: [filter, { exists: { field: MOBILE_FIELDS.errorKind } }] } }
  );
  return {
    anr: (row?.[RESULT_COLUMNS.anrs] ?? 0) > 0,
    hang: (row?.[RESULT_COLUMNS.hangs] ?? 0) > 0,
  };
};
