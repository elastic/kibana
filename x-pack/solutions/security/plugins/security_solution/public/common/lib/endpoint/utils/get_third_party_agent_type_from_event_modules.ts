/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ResponseActionAgentType } from '../../../../../common/endpoint/service/response_actions/constants';
import {
  RESPONSE_ACTION_AGENT_TYPE,
  RESPONSE_ACTIONS_SUPPORTED_INTEGRATION_TYPES,
} from '../../../../../common/endpoint/service/response_actions/constants';

type ThirdPartyAgentType = Exclude<ResponseActionAgentType, 'endpoint'>;

const isThirdPartyAgentType = (
  agentType: ResponseActionAgentType
): agentType is ThirdPartyAgentType => agentType !== 'endpoint';

/**
 * `event.module` values mapped to third-party agent types, ordered by precedence in case a
 * document carries more than one of them.
 */
const THIRD_PARTY_EVENT_MODULES: ReadonlyArray<readonly [string, ThirdPartyAgentType]> = [
  ...RESPONSE_ACTION_AGENT_TYPE.filter(isThirdPartyAgentType).flatMap((agentType) =>
    RESPONSE_ACTIONS_SUPPORTED_INTEGRATION_TYPES[agentType].map(
      (integration) => [integration, agentType] as const
    )
  ),
  // Not a supported integration type, but historically treated as Microsoft Defender data
  ['o365', 'microsoft_defender_endpoint'],
];

/**
 * Returns the third-party EDR agent type that produced a document, based on its `event.module` values.
 */
export const getThirdPartyAgentTypeFromEventModules = (
  eventModules: readonly string[] | undefined
): ThirdPartyAgentType | undefined => {
  if (!eventModules?.length) {
    return undefined;
  }

  const match = THIRD_PARTY_EVENT_MODULES.find(([eventModule]) =>
    eventModules.includes(eventModule)
  );

  return match?.[1];
};
