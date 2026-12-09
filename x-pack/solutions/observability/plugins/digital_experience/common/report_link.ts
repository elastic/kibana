/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The longest link a PDF carries: the scorecard's filters are in its URL. */
export const MAX_REPORT_LINK_LENGTH = 4096;

/** What a PDF link can open: an absolute, plain ASCII http(s) URL, which a PDF string holds as is. */
export const REPORT_LINK_PATTERN = /^https?:\/\/[\x21-\x7e]+$/;

/**
 * The largest PDF a scheduled report attaches. Email is the tightest delivery: Microsoft Graph
 * sends an attachment of up to 3 MB inline and takes a larger one through an upload session, so 3
 * MB is the size every email connector handles alike. The workflow step output limit is 10 MB by
 * default (`max-step-size`) and holds the PDF base64 encoded, a third larger: 4 MB at this limit.
 */
export const MAX_PDF_BYTES = 3 * 1024 * 1024;
