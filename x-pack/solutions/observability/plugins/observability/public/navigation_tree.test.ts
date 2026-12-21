/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom, of } from 'rxjs';
import { AIChatExperience } from '@kbn/ai-assistant-common';
import type { NavigationTreeDefinition, NodeDefinition } from '@kbn/core-chrome-browser';
import { coreMock } from '@kbn/core/public/mocks';
import { STACK_MANAGEMENT_NAV_ID } from '@kbn/deeplinks-management';
import { createDefinition } from './navigation_tree';
import type { ObservabilityPublicPluginsStart } from './plugin';

const getInfrastructureSectionChildren = async (
  entityInventoryApp?: ObservabilityPublicPluginsStart['entityInventoryApp']
): Promise<NodeDefinition[]> => {
  const coreStart = coreMock.createStart();
  coreStart.settings.client.get$ = jest.fn().mockReturnValue(of(AIChatExperience.Classic));

  const definition = createDefinition(coreStart, {
    entityInventoryApp,
  } as unknown as ObservabilityPublicPluginsStart);

  const { body } = (await firstValueFrom(definition.navigationTree$)) as NavigationTreeDefinition;
  const metricsSection = body?.find((item) => item.id === 'metrics') as NodeDefinition | undefined;
  return (metricsSection?.children as NodeDefinition[]) ?? [];
};

const getStackManagementSectionLinks = async (
  sectionId: string,
  alertingV2Enabled = false
): Promise<Array<string | undefined>> => {
  const coreStart = coreMock.createStart();
  coreStart.featureFlags.getBooleanValue$ = jest.fn().mockReturnValue(of(false));
  coreStart.settings.client.get$ = jest.fn().mockReturnValue(of(AIChatExperience.Classic));
  coreStart.settings.globalClient.get.mockReturnValue(alertingV2Enabled);
  coreStart.settings.globalClient.isDeclared.mockReturnValue(true);

  const definition = createDefinition(coreStart, {
    streams: { navigationStatus$: of({ status: 'disabled' as const }) },
    fleet: { ingestHub: { navigationAvailable$: of(false) } },
    cloud: { isCloudEnabled: false },
  } as unknown as ObservabilityPublicPluginsStart);

  const { footer } = (await firstValueFrom(definition.navigationTree$)) as NavigationTreeDefinition;
  const stackManagement = footer?.find((item) => item.id === STACK_MANAGEMENT_NAV_ID);
  const section = stackManagement?.children?.find((item) => item.id === sectionId) as
    | NodeDefinition
    | undefined;

  return section?.children?.map((item) => item.link) ?? [];
};

describe('Observability solution navigation tree', () => {
  it('keeps Stack Rules and hides Stack Alerts while alerting v2 is disabled', async () => {
    const alertsLinks = await getStackManagementSectionLinks('alerts_and_insights', false);

    expect(alertsLinks).not.toContain('management:triggersActionsAlerts');
    expect(alertsLinks).toEqual(
      expect.arrayContaining([
        'management:triggersActions',
        'management:triggersActionsConnectors',
        'management:maintenanceWindows',
      ])
    );
  });

  it('hides Stack Alerts and Stack Rules when alerting v2 is enabled', async () => {
    const alertsLinks = await getStackManagementSectionLinks('alerts_and_insights', true);

    expect(alertsLinks).not.toContain('management:triggersActionsAlerts');
    expect(alertsLinks).not.toContain('management:triggersActions');
    expect(alertsLinks).toEqual(
      expect.arrayContaining([
        'management:triggersActionsConnectors',
        'management:maintenanceWindows',
      ])
    );
  });

  it('includes service accounts in Stack Management > Security', async () => {
    const securityLinks = await getStackManagementSectionLinks('security');

    expect(securityLinks).toContain('management:service_accounts');
  });

  describe('Entity Inventory navigation group', () => {
    it('does not include the Entity Inventory group when the plugin is absent', async () => {
      const children = await getInfrastructureSectionChildren(undefined);

      const entityGroup = children.find((item) => item.title === 'Entity Inventory');
      expect(entityGroup).toBeUndefined();
    });

    it('includes the group provided by the plugin, with its three links, when it is present', async () => {
      const navTreeGroup: NodeDefinition = {
        title: 'Entity Inventory',
        children: [
          { link: 'entityInventoryApp:allResources' as const },
          { link: 'entityInventoryApp:hosts' as const },
          { link: 'entityInventoryApp:kubernetes' as const },
        ],
      };

      const children = await getInfrastructureSectionChildren({
        navTreeGroup,
      } as unknown as ObservabilityPublicPluginsStart['entityInventoryApp']);

      expect(children).toContainEqual(navTreeGroup);
    });

    it('keeps the original Infrastructure links regardless of entity inventory plugin state', async () => {
      const children = await getInfrastructureSectionChildren(undefined);

      const infraGroup = children[0] as NodeDefinition;
      const infraLinks = (infraGroup?.children as NodeDefinition[])?.map((item) => item.link);
      expect(infraLinks).toContain('metrics:inventory');
      expect(infraLinks).toContain('metrics:hosts');
      expect(infraLinks).toContain('metrics:metrics-explorer');
    });
  });

  describe('Profiling navigation group', () => {
    const getProfilingGroup = async (): Promise<NodeDefinition> => {
      const children = await getInfrastructureSectionChildren(undefined);
      const profiling = children.find((item) => item.id === 'profiling');
      if (!profiling) {
        throw new Error('Profiling navigation group not found');
      }
      return profiling;
    };

    const isActive = (group: NodeDefinition, pathname: string, basePath = '') =>
      group.getIsActive?.({
        pathNameSerialized: pathname,
        location: {} as never,
        prepend: (path) => `${basePath}${path}`,
      });

    it('keeps the links to the three Profiling pages', async () => {
      const profiling = await getProfilingGroup();

      expect((profiling.children as NodeDefinition[]).map((item) => item.link)).toEqual([
        'profiling:stacktraces',
        'profiling:flamegraphs',
        'profiling:functions',
      ]);
    });

    it('stays active on the pages shown when there is no profiling data or profiling is disabled', async () => {
      const profiling = await getProfilingGroup();

      expect(isActive(profiling, '/app/profiling/add-data-instructions')).toBe(true);
      expect(isActive(profiling, '/app/profiling/profiling-not-enabled')).toBe(true);
    });

    it('takes the space base path into account', async () => {
      const profiling = await getProfilingGroup();

      expect(
        isActive(profiling, '/s/obs-space/app/profiling/add-data-instructions', '/s/obs-space')
      ).toBe(true);
      expect(isActive(profiling, '/app/profiling/add-data-instructions', '/s/obs-space')).toBe(
        false
      );
    });

    it('leaves the regular Profiling pages and other apps to the default matching', async () => {
      const profiling = await getProfilingGroup();

      expect(isActive(profiling, '/app/profiling/stacktraces')).toBe(false);
      expect(isActive(profiling, '/app/profiling/flamegraphs')).toBe(false);
      expect(isActive(profiling, '/app/metrics/hosts')).toBe(false);
    });
  });
});
