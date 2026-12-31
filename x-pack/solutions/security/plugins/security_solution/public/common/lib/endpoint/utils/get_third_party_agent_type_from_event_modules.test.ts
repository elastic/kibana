/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getThirdPartyAgentTypeFromEventModules } from './get_third_party_agent_type_from_event_modules';
import { RESPONSE_ACTIONS_SUPPORTED_INTEGRATION_TYPES } from '../../../../../common/endpoint/service/response_actions/constants';

describe('getThirdPartyAgentTypeFromEventModules()', () => {
  // A flat map of `Array<[integration, agentType]>` for every third-party supported integration
  const thirdPartyIntegrations = Object.entries(RESPONSE_ACTIONS_SUPPORTED_INTEGRATION_TYPES)
    .filter(([agentType]) => agentType !== 'endpoint')
    .flatMap(([agentType, integrations]) =>
      integrations.map((integration) => [integration, agentType])
    );

  it.each(thirdPartyIntegrations)(
    'should return `%s` module as `%s` agent type',
    (eventModule, agentType) => {
      expect(getThirdPartyAgentTypeFromEventModules([eventModule])).toEqual(agentType);
    }
  );

  it('should return `o365` module as `microsoft_defender_endpoint` agent type', () => {
    expect(getThirdPartyAgentTypeFromEventModules(['o365'])).toEqual('microsoft_defender_endpoint');
  });

  it('should find a third-party module among other modules', () => {
    expect(getThirdPartyAgentTypeFromEventModules(['system', 'sentinel_one'])).toEqual(
      'sentinel_one'
    );
  });

  it('should follow agent type precedence when multiple third-party modules are present', () => {
    expect(
      getThirdPartyAgentTypeFromEventModules(['m365_defender', 'crowdstrike', 'sentinel_one'])
    ).toEqual('sentinel_one');
  });

  it.each([[[]], [['endpoint']], [['system', 'osquery_manager']]])(
    'should return undefined for non third-party modules %j',
    (eventModules) => {
      expect(getThirdPartyAgentTypeFromEventModules(eventModules)).toBeUndefined();
    }
  );

  it('should return undefined when modules are not provided', () => {
    expect(getThirdPartyAgentTypeFromEventModules(undefined)).toBeUndefined();
  });
});
