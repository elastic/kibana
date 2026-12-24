/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createNavigationTree, filterForFeatureAvailability } from './navigation_tree';
import type {
  NavigationTreeDefinition,
  NodeDefinition,
  PanelOpenerChildDefinition,
} from '@kbn/core-chrome-browser';
import type { CoreStart } from '@kbn/core/public';
import { coreMock } from '@kbn/core/public/mocks';
import { NightshiftNavigationIcon } from '@kbn/observability-plugin/public';

const getAdminSettingsNode = (
  options: Parameters<typeof createNavigationTree>[0]
): NodeDefinition => {
  const { footer } = createNavigationTree(options) as NavigationTreeDefinition;
  const adminSettingsNode = footer?.find((item) => item.id === 'admin_and_settings');

  if (!adminSettingsNode) {
    throw new Error('Admin and Settings footer node not found');
  }

  return adminSettingsNode;
};

describe('Navigation Tree', () => {
  let core: CoreStart;

  beforeEach(() => {
    core = coreMock.createStart();
    core.settings.globalClient.get = <T>(_key: string) => false as T;
  });

  it('should generate tree with overview', () => {
    const navigation = createNavigationTree({ core });
    const { body } = navigation;
    expect(body.length).toBeGreaterThan(0);
    const homeNode = body[0];
    expect(homeNode).toMatchObject({
      title: 'Overview',
      icon: 'home',
      link: 'observability-overview',
    });
  });

  it('includes service accounts in Admin and Settings', () => {
    const adminSettingsNode = getAdminSettingsNode({ core });
    const accessSection = adminSettingsNode.children?.find((item) => item.id === 'access');

    expect(accessSection?.children).toContainEqual(
      expect.objectContaining({ link: 'management:service_accounts' })
    );
  });

  it('shows Nightshift first when significant events are available', () => {
    const navigation = createNavigationTree({
      core,
      significantEventsAvailable: true,
    });

    expect(navigation.body[0]).toMatchObject({
      link: 'nightshift',
      icon: NightshiftNavigationIcon,
    });
    expect(navigation.body[1]).toMatchObject({
      link: 'observability-overview',
    });
  });

  it('hides Nightshift when significant events are unavailable', () => {
    const navigation = createNavigationTree({
      core,
      significantEventsAvailable: false,
    });

    expect(navigation.body.find((item) => item.link === 'nightshift')).toBeUndefined();
  });

  it('lists Manage jobs to Stack Management anomaly detection jobs first under ML anomaly detection nav', () => {
    const { body } = createNavigationTree({ core }) as NavigationTreeDefinition;
    const mlNode = body.find((item) => item.id === 'machine_learning-landing');
    const anomalySection = mlNode?.children?.find(
      (item) => item.id === 'category-anomaly_detection'
    );

    expect(anomalySection?.children?.[0]).toEqual(
      expect.objectContaining({
        link: 'management:anomaly_detection',
        title: 'Manage jobs',
      })
    );
  });

  it('should not generate tree with overview', () => {
    const navigation = createNavigationTree({ core, overviewAvailable: false });
    expect(navigation.body).not.toEqual(
      expect.arrayContaining([
        {
          title: 'Overview',
          link: 'observability-overview',
        },
      ])
    );
    expect(navigation.body[0]).toMatchObject({
      title: 'Get started',
      icon: 'rocket',
      link: 'observabilityOnboarding',
    });
  });

  it('shows AI Assistant and hides Agents when AI Assistant is enabled', () => {
    const { body } = createNavigationTree({ core }) as NavigationTreeDefinition;

    const aiAssistantNode = body.find((item) => item.link === 'observabilityAIAssistant');
    const agentsNode = body.find((item) => item.link === 'agent_builder');
    const contextEngineNode = body.find((item) => item.link === 'context_engine');

    expect(aiAssistantNode).toBeDefined();
    expect(agentsNode).toBeUndefined();
    expect(contextEngineNode).toMatchObject({ icon: 'tableSparkles', link: 'context_engine' });
  });

  it('shows Agents and hides AI Assistant when AI Assistant is disabled', () => {
    const { body } = createNavigationTree({
      core,
      showAiAssistant: false,
    }) as NavigationTreeDefinition;

    const aiAssistantNode = body.find((item) => item.link === 'observabilityAIAssistant');
    const agentsNode = body.find((item) => item.link === 'agent_builder');
    const contextEngineNode = body.find((item) => item.link === 'context_engine');
    const agentsIndex = body.findIndex((item) => item.link === 'agent_builder');
    const contextEngineIndex = body.findIndex((item) => item.link === 'context_engine');

    expect(aiAssistantNode).toBeUndefined();
    expect(agentsNode).toBeDefined();
    expect(contextEngineNode).toMatchObject({ icon: 'tableSparkles', link: 'context_engine' });
    expect(contextEngineIndex).toBe(agentsIndex + 1);
  });

  it('hides GenAI Settings in admin settings when unavailable', () => {
    const adminSettingsNode = getAdminSettingsNode({ core, genAiSettingsAvailable: false });
    const aiSection = adminSettingsNode?.children?.find(
      (item) => item.title === 'AI' && 'children' in item
    );

    expect(aiSection).toBeUndefined();
  });

  it('hides ML and AI related admin settings when unavailable', () => {
    const adminSettingsNode = getAdminSettingsNode({
      core,
      overviewAvailable: false,
      genAiSettingsAvailable: false,
    });

    expect(adminSettingsNode.children).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'machine_learning' }),
        expect.objectContaining({ id: 'model_management' }),
        expect.objectContaining({ title: 'AI' }),
      ])
    );
  });

  it('opens an Alerts panel pointing at v1 pages when alerting v2 is disabled', () => {
    core.application.capabilities = {
      ...core.application.capabilities,
      observabilityAlerts: { show: true },
      management: {
        ...core.application.capabilities.management,
        insightsAndAlerting: {
          ...core.application.capabilities.management?.insightsAndAlerting,
          triggersActionsRules: true,
          maintenanceWindows: true,
        },
      },
    };

    const { body } = createNavigationTree({ core }) as NavigationTreeDefinition;
    const alertsPanel = body.find(
      (item) => 'id' in item && item.id === 'alerting' && item.renderAs === 'panelOpener'
    );

    expect(body.find((item) => item.link === 'observability-overview:alerts')).toBeUndefined();
    expect(alertsPanel).toEqual(
      expect.objectContaining({
        id: 'alerting',
        title: 'Alerting',
        icon: 'warning',
        renderAs: 'panelOpener',
      })
    );
    expect(alertsPanel?.children).toEqual([
      expect.objectContaining({
        children: [{ link: 'observability-overview:alerts', title: 'Alerts' }],
      }),
      expect.objectContaining({
        title: 'Rule Management',
        children: [{ link: 'management:triggersActions', title: 'Rules' }],
      }),
      expect.objectContaining({
        title: 'Notifications and Suppressions',
        children: [{ link: 'management:maintenanceWindows' }],
      }),
    ]);
  });

  it('opens an Alerts panel pointing at observability alerting deep links when alerting v2 is enabled', () => {
    core.settings.globalClient.get = <T>(_key: string) => true as T;
    core.settings.globalClient.isDeclared = () => true;
    core.application.capabilities = {
      ...core.application.capabilities,
      alerting_v2_alerts: { read: true },
      alerting_v2_rules: { read: true },
      alerting_v2_action_policies: { read: true },
      alerting_v2_execution_history: { read: true },
      observabilityAlerts: { show: true },
      management: {
        ...core.application.capabilities.management,
        insightsAndAlerting: {
          ...core.application.capabilities.management?.insightsAndAlerting,
          triggersActionsAlerts: true,
          triggersActionsRules: true,
          maintenanceWindows: true,
        },
      },
    };

    const { body } = createNavigationTree({ core }) as NavigationTreeDefinition;
    const alertsPanel = body.find(
      (item) => 'id' in item && item.id === 'alerting' && item.renderAs === 'panelOpener'
    );

    expect(alertsPanel).toEqual(
      expect.objectContaining({
        id: 'alerting',
        title: 'Alerting',
        icon: 'warning',
        renderAs: 'panelOpener',
      })
    );
    expect(alertsPanel).not.toHaveProperty('link');
    expect(alertsPanel?.children).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          children: expect.arrayContaining([
            expect.objectContaining({ link: 'observabilityAlerting:alerts' }),
          ]),
        }),
        expect.objectContaining({
          title: 'Rule Management',
          children: expect.arrayContaining([
            expect.objectContaining({ link: 'observabilityAlerting:rules-v2' }),
            expect.objectContaining({ link: 'observabilityAlerting:rule-library' }),
            expect.objectContaining({
              link: 'observabilityAlerting:rules-v1',
              sideNavStatus: 'hidden',
            }),
          ]),
        }),
        expect.objectContaining({
          title: 'Notifications and Suppressions',
          children: expect.arrayContaining([
            expect.objectContaining({ link: 'observabilityAlerting:action-policies' }),
            expect.objectContaining({ link: 'management:maintenanceWindows' }),
          ]),
        }),
        expect.objectContaining({
          title: 'Operations',
          children: expect.arrayContaining([
            expect.objectContaining({ link: 'observabilityAlerting:execution-history' }),
          ]),
        }),
      ])
    );
  });

  it('omits Alerting V2 Preview from Admin and Settings when alerting v2 is enabled', () => {
    core.settings.globalClient.get = <T>(_key: string) => true as T;
    core.settings.globalClient.isDeclared = () => true;

    const adminSettingsNode = getAdminSettingsNode({ core });

    expect(adminSettingsNode.children).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'alerting_v2_panel' })])
    );
    expect(adminSettingsNode.children).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'alerts_and_insights' })])
    );
  });

  it.each([false, true])(
    'hides Stack Alerts and Stack Rules when alerting v2 enabled is %s',
    (alertingV2Enabled) => {
      core.settings.globalClient.get = <T>(_key: string) => alertingV2Enabled as T;
      core.settings.globalClient.isDeclared = () => true;

      const adminSettingsNode = getAdminSettingsNode({ core });
      const alertsSection = adminSettingsNode.children?.find(
        (item) => item.id === 'alerts_and_insights'
      );
      const alertsLinks = alertsSection?.children?.map((item) => item.link) ?? [];

      expect(alertsLinks).not.toContain('management:triggersActionsAlerts');
      expect(alertsLinks).not.toContain('management:triggersActions');
      expect(alertsLinks).toEqual(
        expect.arrayContaining([
          'management:triggersActionsConnectors',
          'management:maintenanceWindows',
        ])
      );
    }
  );

  it('includes Data Federation under Data management > Indices and data streams', () => {
    const { footer } = createNavigationTree({ core }) as NavigationTreeDefinition;
    const dataManagement = footer?.find((item: any) => item.title === 'Data management');
    const indicesSection = dataManagement?.children?.find((item: any) => {
      return (
        item.title === 'Indices and data streams' &&
        Array.isArray(item.children) &&
        item.children.some((child: any) => child.link === 'management:data_federation')
      );
    });

    expect(indicesSection).toBeDefined();
    expect((indicesSection as any).children).toContainEqual(
      expect.objectContaining({ link: 'management:data_federation' })
    );
  });

  describe('Entity Inventory navigation group', () => {
    const getInfrastructureSectionChildren = (
      options: Parameters<typeof createNavigationTree>[0]
    ): NodeDefinition[] => {
      const { body } = createNavigationTree(options) as NavigationTreeDefinition;
      const infrastructure = body.find((item) => item.id === 'metrics');

      return (infrastructure?.children as NodeDefinition[]) ?? [];
    };

    it('does not include the group when the plugin is absent', () => {
      const children = getInfrastructureSectionChildren({ core });

      expect(children.find((item) => item.title === 'Entity Inventory')).toBeUndefined();
    });

    it('includes the group provided by the plugin when it is present', () => {
      const entityInventoryNavGroup: PanelOpenerChildDefinition = {
        title: 'Entity Inventory',
        children: [
          { link: 'entityInventoryApp:allResources' as const },
          { link: 'entityInventoryApp:hosts' as const },
          { link: 'entityInventoryApp:kubernetes' as const },
        ],
      };

      const children = getInfrastructureSectionChildren({ core, entityInventoryNavGroup });

      expect(children).toContainEqual(entityInventoryNavGroup);
    });

    it('keeps the original Infrastructure links when the plugin is present', () => {
      const children = getInfrastructureSectionChildren({
        core,
        entityInventoryNavGroup: {
          title: 'Entity Inventory',
          children: [{ link: 'entityInventoryApp:allResources' as const }],
        },
      });
      const infrastructureLinks = children[0].children?.map((item) => item.link);

      expect(infrastructureLinks).toEqual(
        expect.arrayContaining(['metrics:inventory', 'metrics:hosts'])
      );
    });
  });

  describe('Profiling navigation group', () => {
    const getProfilingGroup = (): NodeDefinition => {
      const { body } = createNavigationTree({ core }) as NavigationTreeDefinition;
      const infrastructure = body.find((item) => item.id === 'metrics');
      const profiling = (infrastructure?.children as NodeDefinition[] | undefined)?.find(
        (item) => item.id === 'profiling'
      );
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

    it('keeps the links to the three Profiling pages', () => {
      const profiling = getProfilingGroup();

      expect((profiling.children as NodeDefinition[]).map((item) => item.link)).toEqual([
        'profiling:stacktraces',
        'profiling:flamegraphs',
        'profiling:functions',
      ]);
    });

    it('stays active on the pages shown when there is no profiling data or profiling is disabled', () => {
      const profiling = getProfilingGroup();

      expect(isActive(profiling, '/app/profiling/add-data-instructions')).toBe(true);
      expect(isActive(profiling, '/app/profiling/profiling-not-enabled')).toBe(true);
    });

    it('leaves the regular Profiling pages and other apps to the default matching', () => {
      const profiling = getProfilingGroup();

      expect(isActive(profiling, '/app/profiling/stacktraces')).toBe(false);
      expect(isActive(profiling, '/app/metrics/hosts')).toBe(false);
    });
  });

  describe('filterForFeatureAvailability', () => {
    it('should return empty array if feature flag is false', () => {
      const node = {
        title: 'Test',
        link: 'test',
      };
      expect(filterForFeatureAvailability(node as NodeDefinition, false)).toEqual([]);
    });

    it('should return node in array if feature flag is true', () => {
      const node = {
        title: 'Test',
        link: 'test',
      };
      expect(filterForFeatureAvailability(node as NodeDefinition, true)).toEqual([node]);
    });
  });
});
