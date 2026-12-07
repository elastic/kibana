/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';

import type { MaybeImmutable } from '@kbn/security-solution-endpoint-common';
import type { ArtifactEnabledStatus } from '../../../common/utils';
import { parsePoliciesAndFilterToKql, parseQueryFilterToKQL } from '../../../common/utils';

export const useKueryFromExceptionsSearchFilter = (
  filter: string | undefined,
  fields: MaybeImmutable<string[]>,
  policies: string | undefined,
  enabledStatus?: ArtifactEnabledStatus
): string | undefined => {
  return useMemo<string | undefined>(() => {
    return parsePoliciesAndFilterToKql({
      kuery: parseQueryFilterToKQL(filter, fields),
      policies: policies ? policies.split(',') : [],
      enabledStatus,
    });
  }, [enabledStatus, fields, filter, policies]);
};
