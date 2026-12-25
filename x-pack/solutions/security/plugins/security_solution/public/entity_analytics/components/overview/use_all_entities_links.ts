/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';
import type { LinkProps } from '@kbn/security-solution-navigation/links';
import type { TimeRange } from '../../../../common/entity_analytics/home/constants';
import { SecurityPageName } from '../../../app/types';
import { ENTITY_ANALYTICS_URL_PARAMS } from '../home/entities_grid/hooks/use_entity_analytics_url_state';

interface AllEntitiesLinks {
  getAllEntitiesPath: (params: Record<string, string>) => string;
  getAllEntitiesLink: (params: Record<string, string>) => LinkProps;
}

export const useAllEntitiesLinks = (timeRange: TimeRange): AllEntitiesLinks => {
  const getLinkProps = useGetLinkProps();
  const getAllEntitiesPath = useCallback(
    (params: Record<string, string>) =>
      `?${new URLSearchParams({
        [ENTITY_ANALYTICS_URL_PARAMS.TIME_RANGE]: timeRange,
        ...params,
      }).toString()}`,
    [timeRange]
  );
  const getAllEntitiesLink = useCallback(
    (params: Record<string, string>) =>
      getLinkProps({
        id: SecurityPageName.entityAnalyticsHomePage,
        path: getAllEntitiesPath(params),
      }),
    [getLinkProps, getAllEntitiesPath]
  );
  return { getAllEntitiesPath, getAllEntitiesLink };
};
