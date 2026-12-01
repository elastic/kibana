/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import {
  ENDPOINT_CONFIGURATION_TROUBLESHOOTING_WORKFLOW_IDS,
  ENDPOINT_KNOWLEDGE_SEARCH_WORKFLOW_ID,
  ENDPOINT_POLICY_MANAGEMENT_WORKFLOW_IDS,
} from '@kbn/workflows/managed';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { syncEndpointWorkflows } from './install';

const flagCombinations = [
  {
    automaticTroubleshootingUniversalSkill: false,
    elasticDefendPolicyManagementUniversalSkill: false,
  },
  {
    automaticTroubleshootingUniversalSkill: true,
    elasticDefendPolicyManagementUniversalSkill: false,
  },
  {
    automaticTroubleshootingUniversalSkill: false,
    elasticDefendPolicyManagementUniversalSkill: true,
  },
  {
    automaticTroubleshootingUniversalSkill: true,
    elasticDefendPolicyManagementUniversalSkill: true,
  },
];

const createClient = () => ({
  install: jest.fn().mockResolvedValue(undefined),
  uninstall: jest.fn().mockResolvedValue(undefined),
});

const workflowGroups = [
  {
    ids: ENDPOINT_CONFIGURATION_TROUBLESHOOTING_WORKFLOW_IDS,
    warningLabel: 'endpoint configuration troubleshooting',
    enabled: (at: boolean) => at,
  },
  {
    ids: ENDPOINT_POLICY_MANAGEMENT_WORKFLOW_IDS,
    warningLabel: 'endpoint policy management',
    enabled: (_at: boolean, pm: boolean) => pm,
  },
  {
    ids: [ENDPOINT_KNOWLEDGE_SEARCH_WORKFLOW_ID],
    warningLabel: 'endpoint knowledge',
    enabled: (at: boolean, pm: boolean) => at || pm,
  },
];

const workflowCount = workflowGroups.reduce((count, { ids }) => count + ids.length, 0);

describe('endpoint workflow install', () => {
  it.each(flagCombinations)(
    'synchronizes global workflows with flags %j',
    async (experimentalFeatures) => {
      const client = createClient();
      const {
        automaticTroubleshootingUniversalSkill: at,
        elasticDefendPolicyManagementUniversalSkill: pm,
      } = experimentalFeatures;
      await syncEndpointWorkflows({
        managedWorkflowsClient: client as never,
        experimentalFeatures,
        logger: loggingSystemMock.createLogger(),
      });

      let installedCount = 0;
      for (const { ids, enabled } of workflowGroups) {
        const action = enabled(at, pm) ? 'install' : 'uninstall';
        const otherAction = enabled(at, pm) ? 'uninstall' : 'install';
        installedCount += enabled(at, pm) ? ids.length : 0;
        for (const id of ids) {
          expect(client[action]).toHaveBeenCalledWith(id, { spaceId: GLOBAL_WORKFLOW_SPACE_ID });
          expect(client[otherAction]).not.toHaveBeenCalledWith(id, {
            spaceId: GLOBAL_WORKFLOW_SPACE_ID,
          });
        }
      }
      expect(client.install).toHaveBeenCalledTimes(installedCount);
      expect(client.uninstall).toHaveBeenCalledTimes(workflowCount - installedCount);
    }
  );

  it.each(flagCombinations)(
    'warns per failure and continues with flags %j',
    async (experimentalFeatures) => {
      const error = new Error('unavailable');
      const client = createClient();
      client.install.mockRejectedValue(error);
      client.uninstall.mockRejectedValue(error);
      const logger = loggingSystemMock.createLogger();
      const {
        automaticTroubleshootingUniversalSkill: at,
        elasticDefendPolicyManagementUniversalSkill: pm,
      } = experimentalFeatures;

      await expect(
        syncEndpointWorkflows({
          managedWorkflowsClient: client as never,
          experimentalFeatures,
          logger,
        })
      ).resolves.toBeUndefined();

      expect(client.install.mock.calls.length + client.uninstall.mock.calls.length).toBe(
        workflowCount
      );
      expect(logger.warn).toHaveBeenCalledTimes(workflowCount);
      for (const { ids, enabled, warningLabel } of workflowGroups) {
        const action = enabled(at, pm) ? 'install' : 'uninstall';
        for (const id of ids) {
          expect(logger.warn).toHaveBeenCalledWith(
            `Failed to ${action} the ${warningLabel} workflow ${id}`,
            { error }
          );
        }
      }
    }
  );
});
