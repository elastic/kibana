/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { servers as evalsAgentBuilderConfig } from '../../evals_agent_builder/stateful/classic.stateful.config';

const AGENT_BUILDER_EXPERIMENTAL_FEATURES_ARG =
  '--uiSettings.overrides.agentBuilder:experimentalFeatures=';

export const servers: ScoutServerConfig = {
  ...evalsAgentBuilderConfig,
  esTestCluster: {
    ...evalsAgentBuilderConfig.esTestCluster,
    serverArgs: [...evalsAgentBuilderConfig.esTestCluster.serverArgs, 'xpack.ml.enabled=false'],
  },
  kbnTestServer: {
    ...evalsAgentBuilderConfig.kbnTestServer,
    serverArgs: [
      ...evalsAgentBuilderConfig.kbnTestServer.serverArgs.filter(
        (arg) => !arg.startsWith(AGENT_BUILDER_EXPERIMENTAL_FEATURES_ARG)
      ),
      '--uiSettings.overrides.alerting:v2:enabled=true',
      /* The failure diagnosis skill is only registered when experimental features are on. */
      '--uiSettings.overrides.alerting:v2:experimentalFeatures=true',
      '--uiSettings.overrides.agentBuilder:experimentalFeatures=false',
      /* Disable tracing redaction so exported spans carry real prompt/response
       * content when inspecting eval runs in Phoenix or Kibana's Tracing UI. */
      '--uiSettings.overrides.agentBuilder:tracing:includeUserPrompts=true',
      '--uiSettings.overrides.agentBuilder:tracing:includeSystemPrompt=true',
      '--uiSettings.overrides.agentBuilder:tracing:includeLlmResponses=true',
      '--uiSettings.overrides.agentBuilder:tracing:includeToolDetails=true',
      '--uiSettings.overrides.agentBuilder:tracing:includeRealNames=true',
      '--uiSettings.overrides.agentBuilder:tracing:includeRealIds=true',
    ],
  },
};
