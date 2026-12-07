/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScorecardReport } from '../../../common/types/scorecard';
import type { ScorecardLinks } from './scorecard_pdf';
import { renderScorecardPdf } from './scorecard_pdf';

/**
 * The largest PDF a scheduled report attaches. Email is the tightest delivery: Microsoft Graph
 * sends an attachment of up to 3 MB inline and takes a larger one through an upload session, so 3
 * MB is the size every email connector handles alike. The workflow step output limit is 10 MB by
 * default (`max-step-size`) and holds the PDF base64 encoded, a third larger: 4 MB at this limit.
 */
export const MAX_PDF_BYTES = 3 * 1024 * 1024;

/**
 * What the PDF of a delivery holds: `full`, the `compact` one without the worst pages, baselines,
 * samples and rating bars, or `omitted` when even that is over the limit.
 */
export type PdfDetail = 'full' | 'compact' | 'omitted';

export interface PdfWithinLimit {
  detail: PdfDetail;
  /** `undefined` when `omitted`. */
  pdf?: Uint8Array;
}

/**
 * Renders the scorecard as a PDF that fits `maxBytes`: the full report, else the compact one,
 * else none, so the email still goes out with its summary instead of failing the delivery.
 */
export const renderScorecardPdfWithinLimit = async (
  report: ScorecardReport,
  {
    timeZone,
    links,
    maxBytes = MAX_PDF_BYTES,
  }: { timeZone: string; links?: ScorecardLinks; maxBytes?: number }
): Promise<PdfWithinLimit> => {
  const full = await renderScorecardPdf(report, { timeZone, links });
  if (full.byteLength <= maxBytes) {
    return { detail: 'full', pdf: full };
  }
  const compact = await renderScorecardPdf(report, { timeZone, links, compact: true });
  return compact.byteLength <= maxBytes
    ? { detail: 'compact', pdf: compact }
    : { detail: 'omitted' };
};
