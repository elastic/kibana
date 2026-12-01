/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertDiscoverLinkResolvers } from '@kbn/alerting-v2-plugin/public';
import {
  getClassicAlertDiscoverTarget,
  STACK_DISCOVER_LINK_RESOLVERS,
} from '@kbn/alerting-v2-episodes-ui/classic_alerts/utils/get_classic_alert_discover_target';
import { getDiscoverTimeRangeAroundTimestamp } from '@kbn/alerting-v2-episodes-ui/utils/discover_href_for_alert';
import type { TopAlert } from '../../../../typings/alerts';
import { useKibana } from '../../../../utils/kibana_react';
import { OBSERVABILITY_DISCOVER_LINK_RESOLVERS } from '../../../../discover_link_resolvers';

const DISCOVER_LINK_RESOLVERS: AlertDiscoverLinkResolvers = {
  ...STACK_DISCOVER_LINK_RESOLVERS,
  ...OBSERVABILITY_DISCOVER_LINK_RESOLVERS,
};

export const useDiscoverUrl = ({ alert }: { alert: TopAlert | null }) => {
  const {
    services: { discover },
  } = useKibana();

  if (!alert) return { discoverUrl: null };

  const target = getClassicAlertDiscoverTarget(alert.fields, DISCOVER_LINK_RESOLVERS);
  if (!target) return { discoverUrl: null };
  if ('url' in target) return { discoverUrl: target.url };
  if (!discover?.locator) return { discoverUrl: null };

  const { locatorParams } = target;

  return {
    discoverUrl: discover.locator.getRedirectUrl({
      ...locatorParams,
      timeRange:
        locatorParams.timeRange ??
        getDiscoverTimeRangeAroundTimestamp(new Date(alert.start).toISOString()),
    }),
  };
};
