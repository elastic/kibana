/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { MOBILE_PLATFORM } from '../application_source';
import { OTEL_LOGS_INDEX, OTEL_TRACES_INDEX } from '../otel_data';
import { OS_NAMES_BY_PLATFORM, inValues, resultColumn } from './fields';
import { isMobileDocument } from './selector';

/** Android by `os.name`, which the selector makes sure is a mobile one; iOS and iPadOS otherwise. */
const platformOfDocument = () =>
  esql.exp`CASE(
    ${inValues('osName', OS_NAMES_BY_PLATFORM.android)},
    ${MOBILE_PLATFORM.android},
    ${MOBILE_PLATFORM.ios}
  )`;

/**
 * The EDOT Android and iOS documents of the OTel indices, each with its `platform`. Fields no
 * index maps read as `null` instead of failing the query, e.g. `exception.type` where no app ever
 * threw. `indices` narrows them, e.g. to the logs, and `metadataFields`, e.g. `_index`, are read
 * with the documents. A `kuery` on the documents' own fields narrows them before anything else.
 */
export interface MobileDocumentsOptions {
  indices?: readonly string[];
  metadataFields?: readonly string[];
  kuery?: string;
}

export const mobileDocuments = ({
  indices = [OTEL_TRACES_INDEX, OTEL_LOGS_INDEX],
  metadataFields = [],
  kuery,
}: MobileDocumentsOptions = {}): ComposerQuery => {
  const documents = esql
    .from([...indices], [...metadataFields])
    .addSetCommand('unmapped_fields', 'nullify');
  // KQL reads the indices' fields, so it runs before any command that changes them.
  const matching = kuery?.trim() ? documents.pipe`WHERE KQL(${kuery})` : documents;
  return matching.pipe`WHERE ${isMobileDocument()}`
    .pipe`EVAL ${resultColumn('platform')} = ${platformOfDocument()}`;
};
