/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDefaultConnector } from '@kbn/elastic-assistant/impl/assistant/helpers';

type Connectors = Parameters<typeof getDefaultConnector>[0];

/**
 * The onboarding card lists stack connectors (not the ordered model list from the inference route),
 * so the global default setting is matched by id first, and the first usable connector is the fallback.
 */
export const getOnboardingDefaultConnector = (
  connectors: Connectors,
  defaultConnectorId: string | undefined
): ReturnType<typeof getDefaultConnector> =>
  connectors?.find(
    (connector) => connector.id === defaultConnectorId && !connector.isMissingSecrets
  ) ?? getDefaultConnector(connectors);
