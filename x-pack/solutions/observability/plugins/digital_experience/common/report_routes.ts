/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The route that renders an application's scorecard as a PDF, for the page's download and the server alike. */
export const SCORECARD_PDF_PATH =
  '/internal/digital_experience/applications/{serviceName}/report/scorecard/pdf' as const;

export const toScorecardPdfPath = (serviceName: string): string =>
  SCORECARD_PDF_PATH.replace('{serviceName}', encodeURIComponent(serviceName));
