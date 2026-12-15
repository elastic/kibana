/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PdfAttachmentSchema } from '../../../../common/step_types/pdf_attachment';
import { PDF_CONTENT_TYPE } from '../../../../common/step_types/pdf_attachment';

const MAX_SUBJECT_LENGTH = 64;

/**
 * The file name of a report's PDF, like `digital-experience-scorecard-shop-2026-12-03.pdf`: the
 * kind of report, its subject (an application name, made safe for a file system) and the day it
 * was made.
 */
export const toPdfFileName = ({
  reportKind,
  subject,
  generatedAt,
}: {
  reportKind: string;
  subject: string;
  generatedAt: number;
}): string => {
  const safeSubject = subject.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, MAX_SUBJECT_LENGTH);
  const day = new Date(generatedAt).toISOString().slice(0, 10);
  return `digital-experience-${reportKind}-${safeSubject}-${day}.pdf`;
};

/** A PDF as the output of a workflow step, shaped as an email attachment. */
export const toPdfAttachment = ({
  pdf,
  fileName,
}: {
  pdf: Uint8Array;
  fileName: string;
}): ReturnType<typeof PdfAttachmentSchema.parse> => ({
  filename: fileName,
  content: Buffer.from(pdf).toString('base64'),
  contentType: PDF_CONTENT_TYPE,
  encoding: 'base64',
});

/** A PDF as the options of an HTTP response that downloads it. */
export const toPdfResponseOptions = ({ pdf, fileName }: { pdf: Uint8Array; fileName: string }) => ({
  body: Buffer.from(pdf),
  headers: {
    'content-type': PDF_CONTENT_TYPE,
    'content-disposition': `attachment; filename="${fileName}"`,
  },
});
