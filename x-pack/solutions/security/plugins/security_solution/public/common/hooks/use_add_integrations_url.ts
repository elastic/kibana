/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { useCallback, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useNavigateTo } from '@kbn/security-solution-navigation';
import {
  ADD_DATA_PATH,
  ADD_THREAT_INTELLIGENCE_DATA_PATH,
  ENTITY_ANALYTICS_PATH,
  SECURITY_FEATURE_ID,
  CONFIGURATIONS_INTEGRATIONS_PATH,
} from '../../../common/constants';
import { isThreatIntelligencePath } from '../../helpers';
import { useActivePrototypeVersion } from '../../entity_analytics/prototype/active_version';

import { useKibana } from '../lib/kibana';
import { hasCapabilities } from '../lib/capabilities';

/** EA vision prototype: the integrations that feed Entity analytics (user and entity behaviour). */
export const ADD_ENTITY_ANALYTICS_DATA_PATH = `${ADD_DATA_PATH}/advanced_analytics_ueba`;

export const useAddIntegrationsUrl = () => {
  const {
    http: {
      basePath: { prepend },
    },
    application: { capabilities },
  } = useKibana().services;
  const { pathname } = useLocation();
  const { navigateTo } = useNavigateTo();

  const isThreatIntelligence = isThreatIntelligencePath(pathname);
  // EA vision prototype, from v.1: every Entity analytics page (their paths share the prefix)
  // offers the integrations that feed entities.
  const [prototypeVersion] = useActivePrototypeVersion();
  const isEntityAnalytics = pathname.startsWith(ENTITY_ANALYTICS_PATH) && prototypeVersion !== 'v0';
  const shouldGoToConfigurations = hasCapabilities(capabilities, [
    [`${SECURITY_FEATURE_ID}.configurations`],
  ]);

  const integrationsUrl = isEntityAnalytics
    ? ADD_ENTITY_ANALYTICS_DATA_PATH
    : isThreatIntelligence
    ? ADD_THREAT_INTELLIGENCE_DATA_PATH
    : shouldGoToConfigurations
    ? CONFIGURATIONS_INTEGRATIONS_PATH
    : ADD_DATA_PATH;

  const href = useMemo(() => prepend(integrationsUrl), [prepend, integrationsUrl]);

  const onClick = useCallback(
    (e: React.SyntheticEvent) => {
      e.preventDefault();
      navigateTo({ url: href });
    },
    [href, navigateTo]
  );

  return {
    href,
    onClick,
  };
};
