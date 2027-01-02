/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchConfigurationWithExtractedReferenceType } from '../types';

export const getDataViewId = (
  searchConfiguration?: SearchConfigurationWithExtractedReferenceType
): string | undefined =>
  typeof searchConfiguration?.index === 'string'
    ? searchConfiguration.index
    : (searchConfiguration?.index?.id ?? searchConfiguration?.index?.title);
