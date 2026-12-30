/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTING_ERROR_CODES } from '@kbn/alerting-v2-plugin/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { asSpaceId } from '@kbn/core-spaces-common';
import { OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED } from '@kbn/management-settings-ids';
import {
  SIGNIFICANT_EVENTS_SCHEDULED_DETECTION_WORKFLOW_ID,
  SIGNIFICANT_EVENTS_SCHEDULED_REVIEW_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { SignificantEventsServer } from '../../types';
import { mayDiscoveryCreateRules } from './discovery_handover';
import { DiscoveryNotRetiredError } from './discovery_handover_errors';
import {
  SIGNIFICANT_EVENTS_MAINTENANCE_STATE_SO_ID,
  SIGNIFICANT_EVENTS_MAINTENANCE_STATE_SO_TYPE,
} from './saved_object';
import { createMaintenanceStateStore } from './state_store';
import {
  REQUEST,
  makeManagementApi,
  makeService,
  makeV2RulesClient,
} from './maintenance_service.test_helpers';

const SPACE_ID = asSpaceId('default');
const SCHEDULED_DETECTION = `${SIGNIFICANT_EVENTS_SCHEDULED_DETECTION_WORKFLOW_ID}-default`;
const SCHEDULED_REVIEW = `${SIGNIFICANT_EVENTS_SCHEDULED_REVIEW_WORKFLOW_ID}-default`;
const RULE_ERROR = { id: 'rule-2', error: { code: 'UNKNOWN', message: 'disable failed' } };

const HANDOVER = { workflowIds: [], ruleIds: [], failures: [], updatedAt: '2026-12-24T00:00:00Z' };

/** Writes a handover straight into the space's document, as another node would. */
const storeHandover = async (
  soClient: ReturnType<typeof makeService>['soClient'],
  handover: Record<string, unknown>
) => {
  const stored = { ...HANDOVER, ...handover };
  await soClient
    .forSpace('default')
    .update(
      SIGNIFICANT_EVENTS_MAINTENANCE_STATE_SO_TYPE,
      SIGNIFICANT_EVENTS_MAINTENANCE_STATE_SO_ID,
      { handover: stored },
      { upsert: { state: 'enabled', disabledWorkflows: [], disabledRules: [], handover: stored } }
    );
};

const disabledWorkflowIds = (updateWorkflow: jest.Mock): string[] =>
  updateWorkflow.mock.calls
    .filter(([, patch]) => patch.enabled === false)
    .map(([id]) => id as string);

describe('SignificantEventsMaintenanceService Discovery handover', () => {
  describe('retireDiscovery', () => {
    it('turns off only the scheduled discovery workflows, toggle and query rules, and records them', async () => {
      const { api, updateWorkflow, cancelAllActiveWorkflowExecutions } = makeManagementApi();
      const { service, internalRuleBackedRules, getInternalSpaceUiSettingsClient, soClient } =
        makeService({
          management: api,
          ruleBackedRuleIds: ['rule-1', 'rule-2', 'rule-1'],
          scheduledDiscoveryEnabled: true,
        });

      const handover = await service.retireDiscovery({ spaceId: SPACE_ID });

      expect(handover).toEqual({
        state: 'retired',
        workflowIds: [SCHEDULED_DETECTION, SCHEDULED_REVIEW],
        ruleIds: ['rule-1', 'rule-2'],
        failures: [],
      });
      // KI generation, onboarding, reconciliation, sync and cleanup keep running.
      expect(disabledWorkflowIds(updateWorkflow)).toEqual([SCHEDULED_DETECTION, SCHEDULED_REVIEW]);
      expect(cancelAllActiveWorkflowExecutions.mock.calls.map(([id]) => id)).toEqual([
        SCHEDULED_DETECTION,
        SCHEDULED_REVIEW,
      ]);
      expect(internalRuleBackedRules.bulkDisableRules).toHaveBeenCalledWith({
        ids: ['rule-1', 'rule-2'],
      });
      expect(
        getInternalSpaceUiSettingsClient('default')._store.get(
          OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED
        )
      ).toBe(false);
      expect(soClient.readDocument('default')).toMatchObject({
        state: 'enabled',
        handover: { state: 'retired', ruleIds: ['rule-1', 'rule-2'] },
      });
      // Promoting a query only marks it as watched from now on.
      await expect(service.getStatus({ request: REQUEST })).resolves.toMatchObject({
        discoveryCreatesRules: false,
      });
    });

    it('retires a space without workflows management, where no per-space workflow can exist', async () => {
      const { service } = makeService({ ruleBackedRuleIds: ['rule-1'] });

      await expect(service.retireDiscovery({ spaceId: SPACE_ID })).resolves.toMatchObject({
        state: 'retired',
        failures: [],
      });
    });

    it('does nothing in a space that is already retired', async () => {
      const { api, updateWorkflow } = makeManagementApi();
      const { service, internalRuleBackedRules } = makeService({
        management: api,
        ruleBackedRuleIds: ['rule-1'],
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });
      updateWorkflow.mockClear();
      internalRuleBackedRules.bulkDisableRules.mockClear();

      await expect(service.retireDiscovery({ spaceId: SPACE_ID })).resolves.toMatchObject({
        state: 'retired',
      });

      expect(updateWorkflow).not.toHaveBeenCalled();
      expect(internalRuleBackedRules.bulkDisableRules).not.toHaveBeenCalled();
    });

    it('stays retiring after a partial failure and finishes on the next call', async () => {
      const { api } = makeManagementApi();
      const { service, internalRuleBackedRules } = makeService({
        management: api,
        ruleBackedRuleIds: ['rule-1', 'rule-2'],
      });
      internalRuleBackedRules.bulkDisableRules.mockResolvedValueOnce({
        affected_count: 1,
        errors: [RULE_ERROR],
      });

      const failed = await service.retireDiscovery({ spaceId: SPACE_ID });

      expect(failed).toMatchObject({
        state: 'retiring',
        failures: [{ target: 'rule:rule-2', error: 'disable failed' }],
      });
      await expect(
        service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID })
      ).rejects.toBeInstanceOf(DiscoveryNotRetiredError);
      await expect(service.retireDiscovery({ spaceId: SPACE_ID })).resolves.toMatchObject({
        state: 'retired',
        failures: [],
      });
    });
  });

  describe('purgeDiscovery', () => {
    it('is refused in a space where Discovery was never retired', async () => {
      const { service, uninstallScheduledDiscovery } = makeService({
        management: makeManagementApi().api,
      });

      await expect(
        service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID })
      ).rejects.toBeInstanceOf(DiscoveryNotRetiredError);
      expect(uninstallScheduledDiscovery).not.toHaveBeenCalled();
    });

    it('uninstalls the workflows and deletes the rules retire turned off', async () => {
      const v2RulesClient = makeV2RulesClient();
      const { service, uninstallScheduledDiscovery, soClient } = makeService({
        management: makeManagementApi().api,
        ruleBackedRuleIds: ['rule-1', 'rule-2'],
        v2RulesClient,
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });

      const handover = await service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID });

      expect(handover).toEqual({ state: 'purged', workflowIds: [], ruleIds: [], failures: [] });
      expect(uninstallScheduledDiscovery).toHaveBeenCalledWith(SPACE_ID);
      expect(v2RulesClient.bulkDeleteRules).toHaveBeenCalledWith({ ids: ['rule-1', 'rule-2'] });
      expect(soClient.readDocument('default')).toMatchObject({ handover: { state: 'purged' } });
    });

    it('stays retired with the rules it could not delete, and deletes them on the next purge', async () => {
      const v2RulesClient = makeV2RulesClient({ deleteErrors: [RULE_ERROR] });
      const { service } = makeService({
        management: makeManagementApi().api,
        ruleBackedRuleIds: ['rule-1', 'rule-2'],
        v2RulesClient,
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });

      await expect(
        service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID })
      ).resolves.toMatchObject({ state: 'retired', ruleIds: ['rule-2'] });

      v2RulesClient.bulkDeleteRules.mockResolvedValueOnce({ affected_count: 2, errors: [] });
      await expect(
        service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID })
      ).resolves.toMatchObject({ state: 'purged' });
      expect(v2RulesClient.bulkDeleteRules).toHaveBeenLastCalledWith({
        ids: ['rule-2', 'rule-1'],
      });
    });

    it('purges a space with no rule left without alerting v2', async () => {
      const { service } = makeService({
        management: makeManagementApi().api,
        v2RulesClient: null,
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });

      await expect(
        service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID })
      ).resolves.toMatchObject({ state: 'purged', failures: [] });
    });

    it('stays retired with the workflows when uninstalling them fails, and removes them on the next purge', async () => {
      const { service, uninstallScheduledDiscovery } = makeService({
        management: makeManagementApi().api,
        ruleBackedRuleIds: ['rule-1'],
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });
      uninstallScheduledDiscovery.mockRejectedValueOnce(new Error('uninstall failed'));

      await expect(
        service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID })
      ).resolves.toEqual({
        state: 'retired',
        workflowIds: [SCHEDULED_DETECTION, SCHEDULED_REVIEW],
        ruleIds: [],
        failures: [{ target: 'workflows', error: 'uninstall failed' }],
      });
      await expect(
        service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID })
      ).resolves.toMatchObject({ state: 'purged' });
      expect(uninstallScheduledDiscovery).toHaveBeenCalledTimes(2);
    });

    it('stays purged through a second purge and a workflow install', async () => {
      const { service, uninstallScheduledDiscovery, soClient } = makeService({
        management: makeManagementApi().api,
        ruleBackedRuleIds: ['rule-1'],
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });
      await service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID });

      await service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID });
      await service.reassertPause();

      expect(uninstallScheduledDiscovery).toHaveBeenCalledTimes(1);
      expect(soClient.readDocument('default')).toMatchObject({ handover: { state: 'purged' } });
    });
  });

  describe('with a maintenance pause', () => {
    it('keeps Discovery off when a space paused before the retire is resumed', async () => {
      const { api, updateWorkflow } = makeManagementApi();
      const { service, v2RulesClient, spaceUiSettingsClient, soClient } = makeService({
        management: api,
        ruleBackedRuleIds: ['rule-1'],
        scheduledDiscoveryEnabled: true,
      });
      await service.pause({ request: REQUEST, updatedBy: 'marco' });
      await service.retireDiscovery({ spaceId: SPACE_ID });
      updateWorkflow.mockClear();

      await service.resume({ request: REQUEST, updatedBy: 'marco' });

      const reEnabled = updateWorkflow.mock.calls
        .filter(([, patch]) => patch.enabled === true)
        .map(([id]) => id);
      expect(reEnabled.length).toBeGreaterThan(0);
      expect(reEnabled).not.toContain(SCHEDULED_DETECTION);
      expect(reEnabled).not.toContain(SCHEDULED_REVIEW);
      expect(v2RulesClient?.bulkEnableRules).not.toHaveBeenCalled();
      expect(spaceUiSettingsClient.set).not.toHaveBeenCalledWith(
        OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED,
        true
      );
      expect(soClient.readDocument('default')).toMatchObject({
        state: 'enabled',
        handover: { state: 'retired' },
      });
    });
  });

  describe('reassertPause', () => {
    it('turns Discovery off again in a retired space after a workflow install', async () => {
      const { api, updateWorkflow } = makeManagementApi();
      const { service, internalRuleBackedRules } = makeService({
        management: api,
        ruleBackedRuleIds: ['rule-1'],
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });
      // A reinstall, or a node on an older build, turned the workflow back on.
      await api.updateWorkflow(SCHEDULED_DETECTION, { enabled: true }, 'default');
      updateWorkflow.mockClear();
      internalRuleBackedRules.bulkDisableRules.mockClear();

      await service.reassertPause();

      expect(disabledWorkflowIds(updateWorkflow)).toEqual([SCHEDULED_DETECTION]);
      expect(internalRuleBackedRules.bulkDisableRules).toHaveBeenCalledWith({ ids: ['rule-1'] });
    });

    it('finishes a retire that failed partway', async () => {
      const { service, internalRuleBackedRules, soClient } = makeService({
        management: makeManagementApi().api,
        ruleBackedRuleIds: ['rule-1', 'rule-2'],
      });
      internalRuleBackedRules.bulkDisableRules.mockResolvedValueOnce({
        affected_count: 1,
        errors: [RULE_ERROR],
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });

      await service.reassertPause();

      expect(soClient.readDocument('default')).toMatchObject({
        handover: { state: 'retired', failures: [] },
      });
    });

    it('keeps a recorded rule until it is gone, even without its query link', async () => {
      const ruleBackedRuleIds = ['rule-1', 'rule-2', 'rule-3'];
      const { service, internalRuleBackedRules, soClient } = makeService({
        management: makeManagementApi().api,
        ruleBackedRuleIds,
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });
      // rule-2 went with its deleted query; rule-3 lost its link when an uninstall failed.
      ruleBackedRuleIds.splice(1, 2);
      internalRuleBackedRules.bulkDisableRules.mockResolvedValueOnce({
        affected_count: 2,
        errors: [
          { id: 'rule-2', error: { code: ALERTING_ERROR_CODES.RULE_NOT_FOUND, message: 'gone' } },
        ],
      });

      await service.reassertPause();

      expect(internalRuleBackedRules.bulkDisableRules).toHaveBeenLastCalledWith({
        ids: ['rule-1', 'rule-2', 'rule-3'],
      });
      expect(soClient.readDocument('default')).toMatchObject({
        handover: { state: 'retired', ruleIds: ['rule-1', 'rule-3'] },
      });
    });

    it('keeps a space purged when another node purges it during the sweep', async () => {
      const { service, internalRuleBackedRules, soClient } = makeService({
        management: makeManagementApi().api,
        ruleBackedRuleIds: ['rule-1'],
      });
      await service.retireDiscovery({ spaceId: SPACE_ID });
      internalRuleBackedRules.bulkDisableRules.mockImplementationOnce(async ({ ids }) => {
        await storeHandover(soClient, { state: 'purged' });
        return { affected_count: ids.length, errors: [] };
      });

      await service.reassertPause();

      expect(soClient.readDocument('default')).toMatchObject({ handover: { state: 'purged' } });
    });

    it('keeps Discovery off without overwriting a handover state written by a newer node', async () => {
      const { service, internalRuleBackedRules, soClient } = makeService({
        management: makeManagementApi().api,
        ruleBackedRuleIds: ['rule-1'],
      });
      await storeHandover(soClient, { state: 'handed-back' });

      await service.reassertPause();
      await service.retireDiscovery({ spaceId: SPACE_ID });

      expect(internalRuleBackedRules.bulkDisableRules).toHaveBeenCalledWith({ ids: ['rule-1'] });
      expect(soClient.readDocument('default')).toMatchObject({
        handover: { state: 'handed-back' },
      });
      await expect(
        service.purgeDiscovery({ request: REQUEST, spaceId: SPACE_ID })
      ).rejects.toBeInstanceOf(DiscoveryNotRetiredError);
    });

    it('leaves a space alone when Discovery was never retired there', async () => {
      const { api, updateWorkflow } = makeManagementApi();
      const { service, internalRuleBackedRules } = makeService({
        management: api,
        ruleBackedRuleIds: ['rule-1'],
      });

      await service.reassertPause();

      expect(updateWorkflow).not.toHaveBeenCalled();
      expect(internalRuleBackedRules.bulkDisableRules).not.toHaveBeenCalled();
    });
  });

  describe('maintenance state writes', () => {
    it('refuse to replace a document created by another node since the read', async () => {
      const { savedObjects, soClient } = makeService();
      const store = createMaintenanceStateStore({
        core: { savedObjects },
      } as unknown as SignificantEventsServer);
      await storeHandover(soClient, { state: 'retired' });
      // The read happened before another node wrote its handover.
      soClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          SIGNIFICANT_EVENTS_MAINTENANCE_STATE_SO_TYPE,
          SIGNIFICANT_EVENTS_MAINTENANCE_STATE_SO_ID
        )
      );

      await expect(
        store.writeState(SPACE_ID, { state: 'paused', disabledWorkflows: [], disabledRules: [] })
      ).rejects.toThrow(/conflict/i);
      expect(soClient.readDocument('default')).toMatchObject({ handover: { state: 'retired' } });
    });
  });

  describe('mayDiscoveryCreateRules', () => {
    const NO_TARGETS = { disabledWorkflows: [], disabledRules: [] };

    it.each([
      ['a space with no maintenance document', undefined, true],
      ['an enabled space', { state: 'enabled' as const, ...NO_TARGETS }, true],
      ['a paused space', { state: 'paused' as const, ...NO_TARGETS }, false],
      [
        'a retired space',
        { state: 'enabled' as const, ...NO_TARGETS, handover: { ...HANDOVER, state: 'retired' } },
        false,
      ],
    ])('answers for %s', (_case, stored, expected) => {
      expect(mayDiscoveryCreateRules(stored)).toBe(expected);
    });
  });
});
