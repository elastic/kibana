/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlRow } from './summary_documents';
import {
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_SESSIONS_PLATFORM,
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
  });

  it('leaves the summaries without a URL when Kibana has no public base URL', () => {
    expect(withKibanaUrl(BROWSER_SESSIONS_PLATFORM, undefined)).toBe(BROWSER_SESSIONS_PLATFORM);
    expect(BROWSER_SESSIONS_PLATFORM.toDocuments([ROW])[0]).not.toHaveProperty('kibana_url');
  });
});
