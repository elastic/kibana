/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SCORECARD_PDF_PATH, toScorecardPdfPath } from './report_routes';

describe('toScorecardPdfPath', () => {
  it('names the application in the path of the PDF route, encoded', () => {
    expect(SCORECARD_PDF_PATH).toContain('{serviceName}');
    expect(toScorecardPdfPath('shop/web app')).toBe(
      '/internal/digital_experience/applications/shop%2Fweb%20app/report/scorecard/pdf'
    );
  });
});
