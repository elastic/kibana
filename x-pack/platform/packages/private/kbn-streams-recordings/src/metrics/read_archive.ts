/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { gunzipSync } from 'zlib';
import type { MetricsDocument } from './rebase_recorded_metrics';

// The record separator of `@kbn/es-archiver`, which keeps its own parser private.
const RECORD_SEPARATOR = '\n\n';

interface ArchiveRecord {
  type: string;
  value?: { source?: MetricsDocument };
}

/** The documents of a gzipped `es_archiver` data file, in the order they were saved. */
export const parseArchiveDocuments = (archive: Buffer): MetricsDocument[] =>
  gunzipSync(archive)
    .toString('utf8')
    .split(RECORD_SEPARATOR)
    .filter((record) => record.trim() !== '')
    .map((record): ArchiveRecord => JSON.parse(record))
    .flatMap(({ type, value }) => (type === 'doc' && value?.source ? [value.source] : []));

export const readArchiveDocuments = (dataFilePath: string): MetricsDocument[] =>
  parseArchiveDocuments(readFileSync(dataFilePath));
