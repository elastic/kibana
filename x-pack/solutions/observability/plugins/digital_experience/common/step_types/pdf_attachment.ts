/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

export const PDF_CONTENT_TYPE = 'application/pdf' as const;

/**
 * What a step that renders a report as a PDF returns. It is shaped as an email attachment, so the
 * output goes into the `attachments` of an email step as is.
 */
export const PdfAttachmentSchema = lazySchema(() =>
  z.object({
    filename: z.string().describe('The file name of the PDF.'),
    content: z.string().describe('The PDF, base64 encoded.'),
    contentType: z.literal(PDF_CONTENT_TYPE),
    encoding: z.literal('base64'),
  })
);
