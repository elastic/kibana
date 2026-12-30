/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { IBasePath } from '@kbn/core/public';
import { ENVIRONMENT_ALL_VALUE } from '../../common/environment_filter_values';

/** The traces page for a time range, over all environments and without a query. */
export const getTracesPageHref = (
  basePath: Pick<IBasePath, 'prepend'>,
  { rangeFrom, rangeTo }: { rangeFrom: string; rangeTo: string }
): string => {
  const query = new URLSearchParams({
    rangeFrom,
    rangeTo,
    environment: ENVIRONMENT_ALL_VALUE,
    kuery: '',
  });
  return basePath.prepend(`/app/apm/traces?${query.toString()}`);
};
