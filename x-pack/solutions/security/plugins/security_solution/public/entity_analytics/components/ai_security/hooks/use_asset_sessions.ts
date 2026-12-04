/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assetFilterForRow } from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import type { AgentGroupRow } from '../types';
import { useSessionsOfEntity } from './use_scoped_sessions';

export const useAssetSessions = (row: AgentGroupRow): ReturnType<typeof useSessionsOfEntity> =>
  useSessionsOfEntity(assetFilterForRow(row));
