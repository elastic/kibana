/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ESQLAstExpression, ESQLColumn } from '@elastic/esql/types';
import { BROWSER_SDK_LANGUAGE, ELASTIC_DISTRO_NAME } from '../otel_data';
import { MOBILE_OS_NAMES, isAnyOf, mobileColumn } from './fields';

/** The columns `mobileSelector` reads, as the query it is part of names them. */
export interface MobileSelectorColumns {
  distroName: ESQLColumn;
  osName: ESQLColumn;
  sdkLanguage: ESQLColumn;
}

/**
 * Where a document comes from a mobile app: the Elastic distribution on a mobile `os.name`. Not the
 * SDK name, which is the upstream one, so a backend service or a macOS build never matches. EDOT
 * Browser is the Elastic distribution too and reports the device's OS, e.g. iOS on an iPhone, so
 * it is left out by its SDK language. The one definition of a mobile document for the summaries
 * builder and the readers, which only differ in how they name the columns.
 */
export const mobileSelector = ({
  distroName,
  osName,
  sdkLanguage,
}: MobileSelectorColumns): ESQLAstExpression =>
  esql.exp`${distroName} == ${ELASTIC_DISTRO_NAME}
    AND ${isAnyOf(osName, MOBILE_OS_NAMES)}
    AND COALESCE(${sdkLanguage}, "") != ${BROWSER_SDK_LANGUAGE}`;

/** `mobileSelector` of the fields the readers query, as the OTel indices alias them. */
export const isMobileDocument = (): ESQLAstExpression =>
  mobileSelector({
    distroName: mobileColumn('distroName'),
    osName: mobileColumn('osName'),
    sdkLanguage: mobileColumn('sdkLanguage'),
  });
