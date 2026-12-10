/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorFormHiddenSection } from '@kbn/alerts-ui-shared';

const HIDDEN_ACTIONS_TYPE_IDS = new Set(['.elasticsearch', '.github']);

// The investigation agent only needs the connector's credentials, so its actions are hidden.
export const getSandboxConnectorFlyoutProps = (
  actionTypeId: string
): { hiddenSections?: ConnectorFormHiddenSection[] } =>
  HIDDEN_ACTIONS_TYPE_IDS.has(actionTypeId) ? { hiddenSections: ['actions'] } : {};
