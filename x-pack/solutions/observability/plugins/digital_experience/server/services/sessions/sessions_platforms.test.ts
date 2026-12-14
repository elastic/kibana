/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlRow } from './summary_documents';
import {
  MOBILE_REQUESTS_TASK_ID,
  MOBILE_SESSIONS_TASK_ID,
  SESSIONS_TASK_ID,
} from '../../../common/sessions';
import {
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_REQUESTS_ROLLUPS,
  MOBILE_SESSIONS_PLATFORM,
  fullSetUpOf,
  selectedIndicesOf,
  selectedTaskIdsOf,
  selectsSummaries,
  withKibanaUrl,
} from './sessions_platforms';

const ROW: EsqlRow = {
  service: 'shop',
  session: 'abc',
  start_time: '2026-12-09T10:00:00.000Z',
  end_time: '2026-12-09T10:01:00.000Z',
};

describe('withKibanaUrl', () => {
  it('names the Kibana that built each summary the platform writes', () => {
    const platform = withKibanaUrl(BROWSER_SESSIONS_PLATFORM, 'https://kibana.example.com');

    const documents = platform.toDocuments([ROW]);

    expect(documents).toHaveLength(1);
    expect(documents[0]).toEqual(
      expect.objectContaining({
        session: expect.objectContaining({ id: 'abc' }),
        kibana_url: 'https://kibana.example.com',
      })
    );
  });

  it('keeps the rest of the platform as it is', () => {
    const platform = withKibanaUrl(MOBILE_SESSIONS_PLATFORM, 'https://kibana.example.com');

    expect(platform.indexBase).toBe(MOBILE_SESSIONS_PLATFORM.indexBase);
    expect(platform.taskType).toBe(MOBILE_SESSIONS_PLATFORM.taskType);
    expect(platform.summaryQuery).toBe(MOBILE_SESSIONS_PLATFORM.summaryQuery);
    expect(platform.rollups).toBe(MOBILE_SESSIONS_PLATFORM.rollups);
  });

  it('leaves the summaries without a URL when Kibana has no public base URL', () => {
    expect(withKibanaUrl(BROWSER_SESSIONS_PLATFORM, undefined)).toBe(BROWSER_SESSIONS_PLATFORM);
    expect(BROWSER_SESSIONS_PLATFORM.toDocuments([ROW])[0]).not.toHaveProperty('kibana_url');
  });
});

describe('the set up selections', () => {
  it("selects every platform's task, its rollups' and the retention task for a manager", () => {
    const selection = fullSetUpOf();

    expect(selection.retention).toBe(true);
    expect(selectedTaskIdsOf(selection)).toEqual([
      SESSIONS_TASK_ID,
      MOBILE_SESSIONS_TASK_ID,
      MOBILE_REQUESTS_TASK_ID,
    ]);
    expect(selectedIndicesOf(selection)).toEqual([
      BROWSER_SESSIONS_PLATFORM,
      MOBILE_SESSIONS_PLATFORM,
      ...MOBILE_SESSIONS_PLATFORM.companions,
      MOBILE_REQUESTS_ROLLUPS,
    ]);
  });

  it('selects only the rollups when only their task is missing', () => {
    const selection = { platforms: [], rollups: [MOBILE_REQUESTS_ROLLUPS], retention: false };

    expect(selectedTaskIdsOf(selection)).toEqual([MOBILE_REQUESTS_TASK_ID]);
    expect(selectedIndicesOf(selection)).toEqual([MOBILE_REQUESTS_ROLLUPS]);
    expect(selectsSummaries(selection)).toBe(true);
  });

  it('says a retention-only selection writes no summaries', () => {
    expect(selectsSummaries({ platforms: [], rollups: [], retention: true })).toBe(false);
  });
});

describe('the mobile platform', () => {
  it('rolls up its requests, which the browser platform does not', () => {
    expect(MOBILE_SESSIONS_PLATFORM.rollups).toEqual([MOBILE_REQUESTS_ROLLUPS]);
    expect(BROWSER_SESSIONS_PLATFORM.rollups).toEqual([]);
  });
});
