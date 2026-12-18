/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { stableStringify } from '@kbn/std';
import type { AgentConfigurationIntake } from '../../../../common/agent_configuration/configuration_types';

/**
 * Returns the ETag stored with a new or updated agent configuration.
 * Agents report it back as an opaque string, so stored ETags in the old format stay valid.
 */
export const getAgentConfigurationEtag = (configurationIntake: AgentConfigurationIntake): string =>
  createHash('sha256').update(stableStringify(configurationIntake)).digest('hex');
