/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed } from '@elastic/eui';
import { isDynamicConnector, StepCategory } from '@kbn/workflows';
import type { WorkflowsExtensionsPublicPluginStart } from '@kbn/workflows-extensions/public';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/public/mocks';
import { z } from '@kbn/zod/v4';
import { flattenOptions, getActionOptions } from './get_action_options';
import { getAllConnectors, getStepExposure, isDeprecatedStepType } from '../../../../common/schema';
import { triggerSchemas } from '../../../trigger_schemas';
import type { ActionOptionData } from '../types';
import { isActionGroup, isActionOption } from '../types';

jest.mock('../../../../common/schema', () => ({
  getAllConnectors: jest.fn(),
  isDeprecatedStepType: jest.fn(() => false),
  getStepExposure: jest.fn(() => 'open'),
}));
jest.mock('../../../trigger_schemas', () => ({
  triggerSchemas: { getTriggerDefinitions: jest.fn(() => []) },
}));
jest.mock('@kbn/workflows', () => ({
  ...jest.requireActual('@kbn/workflows'),
  isDynamicConnector: jest.fn(),
}));
jest.mock('@kbn/i18n', () => ({
  i18n: {
    translate: jest.fn(
      (key: string, { defaultMessage }: { defaultMessage: string }) => defaultMessage
    ),
  },
}));

describe('getActionOptions', () => {
  const mockEuiTheme = {
    colors: {
      vis: {
        euiColorVis0: '#color0',
        euiColorVis6: '#color6',
      },
      textParagraph: '#textColor',
      textInverse: '#inverse',
      textAccent: '#accent',
      textPrimary: '#primary',
      textAssistance: '#assistance',
      textWarning: '#warning',
      textAccentSecondary: '#accentSecondary',
    },
  } as unknown as EuiThemeComputed<{}>;

  let mockWorkflowsExtensions: jest.Mocked<WorkflowsExtensionsPublicPluginStart>;

  beforeEach(() => {
    jest.clearAllMocks();

    mockWorkflowsExtensions = workflowsExtensionsMock.createStart();

    (getAllConnectors as jest.Mock).mockReturnValue([]);
    (isDeprecatedStepType as jest.Mock).mockReturnValue(false);
    (getStepExposure as jest.Mock).mockReturnValue('open');
    (isDynamicConnector as jest.MockedFunction<typeof isDynamicConnector>).mockImplementation(
      () => false
    );
  });

  it('should return all base action groups', () => {
    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);

    expect(result).toHaveLength(8);
    expect(result[0].id).toBe('triggers');
    expect(result[1].id).toBe('elasticsearch');
    expect(result[2].id).toBe('kibana');
    expect(result[3].id).toBe('external');
    expect(result[4].id).toBe('ai');
    expect(result[5].id).toBe('data');
    expect(result[6].id).toBe('flowControl');
    expect(result[7].id).toBe('misc');
  });

  it('should list the console step under the misc group', () => {
    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const miscGroup = result.find((group) => group.id === 'misc');

    expect(miscGroup).toBeDefined();
    if (miscGroup && isActionGroup(miscGroup)) {
      expect(miscGroup.iconType).toBe('ellipsis');
      expect(miscGroup.iconVariant).toBe('neutral');
      expect(miscGroup.options).toHaveLength(1);
      expect(miscGroup.options[0]).toMatchObject({
        id: 'console',
        iconType: 'commandLine',
        iconVariant: 'neutral',
        pathIds: ['misc', 'console'],
      });
    }
  });

  it('should not duplicate console when it is also returned as a connector', () => {
    (getAllConnectors as jest.Mock).mockReturnValue([
      { type: 'console', summary: 'Console', description: 'Log a message' },
    ]);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);

    expect(flattenOptions(result).filter((option) => option.id === 'console')).toHaveLength(1);
  });

  it('should include trigger options', () => {
    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const triggersGroup = result.find((group) => group.id === 'triggers');

    expect(triggersGroup).toBeDefined();
    if (triggersGroup && 'options' in triggersGroup) {
      // Built-in triggers keep a fixed Manual → Alert → Schedule order (not A–Z).
      expect(triggersGroup.options.map((opt) => opt.id)).toEqual(['manual', 'alert', 'scheduled']);
    }
  });

  it('should add the form trigger with includeFormTrigger', () => {
    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions, {
      includeFormTrigger: true,
    });
    const triggersGroup = result.find((group) => group.id === 'triggers');

    expect(triggersGroup && isActionGroup(triggersGroup)).toBe(true);
    if (triggersGroup && isActionGroup(triggersGroup)) {
      expect(triggersGroup.options.map((opt) => opt.id)).toEqual([
        'manual',
        'alert',
        'scheduled',
        'form',
      ]);
    }
  });

  it('should set stability tech_preview for registered event-driven trigger options', () => {
    (triggerSchemas.getTriggerDefinitions as jest.Mock).mockReturnValueOnce([
      {
        id: 'cases.updated',
        title: 'Case updated',
        description: 'When a case is created or updated.',
        stability: 'tech_preview',
      },
    ]);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const triggersGroup = result.find((group) => group.id === 'triggers');

    expect(triggersGroup).toBeDefined();
    if (triggersGroup && isActionGroup(triggersGroup)) {
      const builtInCount = 3;
      expect(triggersGroup.options).toHaveLength(builtInCount + 1);

      const casesOption = triggersGroup.options.find((opt) => opt.id === 'cases.updated');
      expect(casesOption).toBeDefined();
      if (casesOption && isActionOption(casesOption)) {
        expect(casesOption.stability).toBe('tech_preview');
      }
      expect(triggersGroup.options.find((opt) => opt.id === 'triggers.cases')).toBeUndefined();
    }
  });

  it('should group registered triggers by namespace inside the triggers menu', () => {
    (triggerSchemas.getTriggerDefinitions as jest.Mock).mockReturnValueOnce([
      {
        id: 'cases.caseCreated',
        title: 'Cases - Case created',
        description: 'When a case is created.',
        stability: 'tech_preview',
      },
      {
        id: 'cases.caseUpdated',
        title: 'Cases - Case updated',
        description: 'When a case is updated.',
        stability: 'tech_preview',
      },
      {
        id: 'alerting.ruleCreated',
        title: 'Alerting - Rule created',
        description: 'When a rule is created.',
        stability: 'tech_preview',
      },
    ]);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const triggersGroup = result.find((group) => group.id === 'triggers');

    expect(triggersGroup).toBeDefined();
    if (triggersGroup && isActionGroup(triggersGroup)) {
      expect(triggersGroup.options.slice(0, 3).map((opt) => opt.id)).toEqual([
        'manual',
        'alert',
        'scheduled',
      ]);
      expect(triggersGroup.options.slice(3).map((opt) => opt.id)).toEqual([
        'alerting.ruleCreated',
        'triggers.cases',
      ]);
    }
  });

  it('should set pathIds on trigger namespace groups for navigation from search', () => {
    (triggerSchemas.getTriggerDefinitions as jest.Mock).mockReturnValueOnce([
      {
        id: 'cases.caseCreated',
        title: 'Cases - Case created',
        description: 'When a case is created.',
        stability: 'tech_preview',
      },
      {
        id: 'cases.caseUpdated',
        title: 'Cases - Case updated',
        description: 'When a case is updated.',
        stability: 'tech_preview',
      },
    ]);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const triggersGroup = result.find((group) => group.id === 'triggers');

    expect(triggersGroup).toBeDefined();
    if (triggersGroup && isActionGroup(triggersGroup)) {
      expect(triggersGroup.pathIds).toEqual(['triggers']);
      const casesGroup = triggersGroup.options.find((opt) => opt.id === 'triggers.cases');
      expect(casesGroup).toBeDefined();
      if (casesGroup && isActionGroup(casesGroup)) {
        expect(casesGroup.pathIds).toEqual(['triggers', 'triggers.cases']);
      }
    }
  });

  it('should include flow control options', () => {
    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const flowControlGroup = result.find((group) => group.id === 'flowControl');

    expect(flowControlGroup).toBeDefined();
    if (flowControlGroup && 'options' in flowControlGroup) {
      expect(flowControlGroup.options).toHaveLength(16);
      const labels = flowControlGroup.options.map((opt) => opt.label);
      expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
      expect(flowControlGroup.options.map((opt) => opt.id).sort()).toEqual(
        [
          'foreach',
          'if',
          'loop.break',
          'loop.continue',
          'parallel',
          'section',
          'switch',
          'wait',
          'waitForApproval',
          'waitForInput',
          'while',
          'workflow.execute',
          'workflow.executeAsync',
          'workflow.awaitExecutions',
          'workflow.fail',
          'workflow.output',
        ].sort()
      );
    }
  });

  it('should add connectors with custom step definitions to appropriate groups', () => {
    const mockConnector = {
      type: 'custom.connector',
      description: 'Custom Connector',
    };

    const mockStepDefinition = {
      id: 'custom.connector',
      label: 'Custom Connector Label',
      description: 'Custom Connector Description',
      icon: 'customIcon',
      category: StepCategory.Kibana,
      inputSchema: z.object({}),
      outputSchema: z.object({}),
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(mockStepDefinition as any);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.options).toHaveLength(1);
      const option = kibanaGroup.options[0];
      expect(option.id).toBe('custom.connector');
      expect(option.label).toBe('Custom Connector Label');
      if (isActionOption(option)) {
        expect(option.iconType).toBe('customIcon');
      }
    }
  });

  it('should not show Cases nested group when no cases steps are registered', () => {
    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.options).toHaveLength(0);
      expect(kibanaGroup.options.find((opt) => opt.id === 'kibana.cases')).toBeUndefined();
    }
  });

  it('should place KibanaCases steps in nested Cases group under Kibana', () => {
    const mockConnector = {
      type: 'cases.createCase',
      description: 'Create case',
    };

    const mockStepDefinition = {
      id: 'cases.createCase',
      label: 'Create case',
      description: 'Create a case',
      icon: 'casesApp',
      category: StepCategory.KibanaCases,
      inputSchema: z.object({}),
      outputSchema: z.object({}),
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(mockStepDefinition as any);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.options).toHaveLength(1);
      const casesNested = kibanaGroup.options[0];
      expect(casesNested.id).toBe('kibana.cases');
      expect(casesNested.iconVariant).toBe('neutral');
      expect(casesNested.iconColor).toBe(mockEuiTheme.colors.textParagraph);
      if (isActionGroup(casesNested)) {
        expect(casesNested.options).toHaveLength(1);
        expect(casesNested.options[0].id).toBe('cases.createCase');
        expect(casesNested.options[0].iconVariant).toBe('neutral');
        expect(casesNested.options[0].iconColor).toBe(mockEuiTheme.colors.textParagraph);
      }
    }
  });

  it('should set pathIds on groups for navigation from search', () => {
    const mockConnector = {
      type: 'cases.createCase',
      description: 'Create case',
    };

    const mockStepDefinition = {
      id: 'cases.createCase',
      label: 'Create case',
      description: 'Create a case',
      icon: 'casesApp',
      category: StepCategory.KibanaCases,
      inputSchema: z.object({}),
      outputSchema: z.object({}),
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(mockStepDefinition as any);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.pathIds).toEqual(['kibana']);
      const casesNested = kibanaGroup.options.find((opt) => opt.id === 'kibana.cases');
      expect(casesNested).toBeDefined();
      if (casesNested && isActionGroup(casesNested)) {
        expect(casesNested.pathIds).toEqual(['kibana', 'kibana.cases']);
        const createCase = casesNested.options.find((opt) => opt.id === 'cases.createCase');
        expect(createCase?.pathIds).toEqual(['kibana', 'kibana.cases', 'cases.createCase']);
      }
    }
  });

  it('should list nested Cases group alphabetically among other Kibana options', () => {
    const mockConnectors = [
      {
        type: 'kibana.saved_object',
        description: 'Saved Object',
        summary: 'Kibana Summary',
      },
      {
        type: 'cases.createCase',
        description: 'Create case',
      },
    ];

    const mockCasesStepDefinition = {
      id: 'cases.createCase',
      label: 'Create case',
      description: 'Create a case',
      icon: 'casesApp',
      category: StepCategory.KibanaCases,
      inputSchema: z.object({}),
      outputSchema: z.object({}),
    };

    (getAllConnectors as jest.Mock).mockReturnValue(mockConnectors);
    mockWorkflowsExtensions.getStepDefinition.mockImplementation((type: string) => {
      if (type === 'cases.createCase') {
        return mockCasesStepDefinition as any;
      }
      return undefined;
    });

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.options).toHaveLength(2);
      // "Cases" comes before "Kibana Summary" alphabetically
      expect(kibanaGroup.options[0].id).toBe('kibana.cases');
      expect(kibanaGroup.options[1].id).toBe('kibana.saved_object');
      const labels = kibanaGroup.options.map((o) => o.label);
      expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
    }
  });

  it('should sort subcategory items alphabetically by label', () => {
    const mockConnectors = [
      {
        type: 'data.zeta',
        description: 'Zeta step',
      },
      {
        type: 'data.alpha',
        description: 'Alpha step',
      },
      {
        type: 'data.middle',
        description: 'Middle step',
      },
    ];

    mockWorkflowsExtensions.getStepDefinition.mockImplementation((type: string) => {
      const labels: Record<string, string> = {
        'data.zeta': 'Zeta Transform',
        'data.alpha': 'Alpha Transform',
        'data.middle': 'Middle Transform',
      };
      if (!(type in labels)) return undefined;
      return {
        id: type,
        label: labels[type],
        description: `${labels[type]} description`,
        icon: 'database',
        category: StepCategory.Data,
        inputSchema: z.object({}),
        outputSchema: z.object({}),
      } as any;
    });
    (getAllConnectors as jest.Mock).mockReturnValue(mockConnectors);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const dataGroup = result.find((group) => group.id === 'data');

    expect(dataGroup).toBeDefined();
    if (dataGroup && isActionGroup(dataGroup)) {
      // Built-in "Set Variables" plus three custom steps, A–Z
      const labels = dataGroup.options.map((o) => o.label);
      expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
      expect(labels[0]).toBe('Alpha Transform');
      expect(labels[labels.length - 1]).toBe('Zeta Transform');
    }
  });

  it('should add elasticsearch connectors to elasticsearch group', () => {
    const mockConnector = {
      type: 'elasticsearch.search',
      description: 'Elasticsearch Search',
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const elasticsearchGroup = result.find((group) => group.id === 'elasticsearch');

    expect(elasticsearchGroup).toBeDefined();
    if (elasticsearchGroup && isActionGroup(elasticsearchGroup)) {
      expect(elasticsearchGroup.options).toHaveLength(1);
      const option = elasticsearchGroup.options[0];
      expect(option.id).toBe('elasticsearch.search');
      expect(option.label).toBe('Elasticsearch Search');
      if (isActionOption(option)) {
        expect(option.iconType).toBe('logoElasticsearch');
      }
    }
  });

  it('should not double-decode connector descriptions', () => {
    const mockConnector = {
      type: 'elasticsearch.search',
      description: '<strong>Search</strong> &amp; inspect &amp;lt;safe&amp;gt;.',
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const elasticsearchGroup = result.find((group) => group.id === 'elasticsearch');

    expect(elasticsearchGroup).toBeDefined();
    if (elasticsearchGroup && isActionGroup(elasticsearchGroup)) {
      expect(elasticsearchGroup.options[0].description).toBe('Search & inspect &lt;safe&gt;.');
    }
  });

  it('should add kibana connectors to kibana group', () => {
    const mockConnector = {
      type: 'kibana.saved_object',
      description: 'Kibana Saved Object',
      summary: 'Kibana Summary',
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.options).toHaveLength(1);
      const option = kibanaGroup.options[0];
      expect(option.id).toBe('kibana.saved_object');
      expect(option.label).toBe('Kibana Summary');
      if (isActionOption(option)) {
        expect(option.iconType).toBe('logoKibana');
      }
    }
  });

  it('should hide deprecated connectors from the actions menu', () => {
    const mockConnector = {
      type: 'kibana.createCase',
      description: 'Create a case',
      summary: 'Create a case',
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    (isDeprecatedStepType as jest.Mock).mockImplementation(
      (stepType: string) => stepType === 'kibana.createCase'
    );
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.options).toHaveLength(0);
    }
  });

  it('should hide internal and managed-only custom steps from the actions menu', () => {
    const createStepDefinition = (id: string) => ({
      id,
      label: id,
      description: id,
      category: StepCategory.Kibana,
      inputSchema: z.object({}),
      outputSchema: z.object({}),
    });

    const stepExposures: Record<string, string> = {
      'custom.internal': 'internal',
      'custom.managedOnly': 'managed_only',
    };

    (getAllConnectors as jest.Mock).mockReturnValue([
      { type: 'custom.open', description: 'Open step' },
      { type: 'custom.internal', description: 'Internal step' },
      { type: 'custom.managedOnly', description: 'Managed-only step' },
    ]);
    (getStepExposure as jest.Mock).mockImplementation(
      (stepType: string) => stepExposures[stepType] ?? 'open'
    );
    mockWorkflowsExtensions.getStepDefinition.mockImplementation(
      (type: string) => createStepDefinition(type) as any
    );

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.options.map((option) => option.id)).toEqual(['custom.open']);
    }
  });

  it('should pass tech_preview stability for kibana connectors with tech_preview stability', () => {
    const mockConnector = {
      type: 'kibana.streams.list',
      summary: 'Get stream list',
      description: 'Fetches list of all streams',
      methods: ['GET'],
      patterns: ['/api/streams'],
      stability: 'tech_preview' as const,
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.options).toHaveLength(1);
      const option = kibanaGroup.options[0];
      expect(option.id).toBe('kibana.streams.list');
      expect(option.stability).toBe('tech_preview');
    }
  });

  it('should not set stability for kibana connectors without stability', () => {
    const mockConnector = {
      type: 'kibana.saved_object',
      summary: 'Kibana Saved Object',
      description: 'A saved object',
      methods: ['GET'],
      patterns: ['/api/saved_objects'],
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const kibanaGroup = result.find((group) => group.id === 'kibana');

    expect(kibanaGroup).toBeDefined();
    if (kibanaGroup && isActionGroup(kibanaGroup)) {
      expect(kibanaGroup.options).toHaveLength(1);
      const option = kibanaGroup.options[0];
      expect(option.stability).toBeUndefined();
    }
  });

  it('should add dynamic connectors to external group', () => {
    const mockConnector = {
      actionTypeId: '.slack',
      displayName: 'Slack',
      type: 'slack.api',
      summary: 'API',
      description: 'Slack - API',
      instances: [{ id: 'instance1' }, { id: 'instance2' }],
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);
    (isDynamicConnector as jest.MockedFunction<typeof isDynamicConnector>).mockImplementation(
      () => true
    );

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const externalGroup = result.find((group) => group.id === 'external');

    expect(externalGroup).toBeDefined();
    if (externalGroup && isActionGroup(externalGroup)) {
      expect(externalGroup.options).toHaveLength(1);
      const option = externalGroup.options[0];
      expect(option.id).toBe('slack');
      expect(option.label).toBe('Slack');
      expect(option.description).toBe('slack');
    }
  });

  it('should create connector groups for dynamic connectors with subtypes', () => {
    const mockConnector = {
      actionTypeId: '.sharepoint-online',
      displayName: 'SharePoint Online',
      type: 'sharepoint-online.getAllSites',
      summary: 'Get All Sites',
      description: 'SharePoint Online - Get All Sites',
      instances: [{ id: 'instance1' }],
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);
    (isDynamicConnector as jest.MockedFunction<typeof isDynamicConnector>).mockImplementation(
      () => true
    );

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const externalGroup = result.find((group) => group.id === 'external');

    expect(externalGroup).toBeDefined();
    if (externalGroup && isActionGroup(externalGroup)) {
      const sharepointGroup = externalGroup.options.find((opt) => opt.id === 'sharepoint-online');
      expect(sharepointGroup).toBeDefined();
      if (sharepointGroup && isActionGroup(sharepointGroup)) {
        expect(sharepointGroup.label).toBe('SharePoint Online');
        expect(sharepointGroup.description).toBe('sharepoint-online');
        expect(sharepointGroup.options).toHaveLength(1);
        expect(sharepointGroup.options[0].id).toBe('sharepoint-online.getAllSites');
        expect(sharepointGroup.options[0].label).toBe('Get All Sites');
        expect(sharepointGroup.options[0].description).toBe('sharepoint-online.getAllSites');
      }
    }
  });

  it('should sort External systems & apps items alphabetically by label', () => {
    const mockConnectors = [
      {
        actionTypeId: '.slack',
        displayName: 'Slack',
        type: 'slack.api',
        description: 'Slack - Post message',
        summary: 'Post message',
      },
      {
        actionTypeId: '.zendesk',
        displayName: 'Zendesk',
        type: 'zendesk.create',
        description: 'Zendesk - Create ticket',
        summary: 'Create ticket',
      },
      {
        actionTypeId: '.aws_lambda',
        displayName: 'AWS Lambda',
        type: 'aws_lambda.invoke',
        description: 'AWS Lambda - Invoke',
        summary: 'Invoke',
      },
      {
        actionTypeId: '.teams',
        displayName: 'Teams',
        type: 'teams.message',
        description: 'Teams - Send message',
        summary: 'Send message',
      },
    ];

    (getAllConnectors as jest.Mock).mockReturnValue(mockConnectors);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);
    (isDynamicConnector as jest.MockedFunction<typeof isDynamicConnector>).mockImplementation(
      () => true
    );

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const externalGroup = result.find((group) => group.id === 'external');

    expect(externalGroup).toBeDefined();
    if (externalGroup && isActionGroup(externalGroup)) {
      const labels = externalGroup.options.map((o) => o.label);
      expect(labels).toEqual(['AWS Lambda', 'Slack', 'Teams', 'Zendesk']);
      expect(labels).toEqual(
        [...labels].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
      );

      // Nested sub-actions are also A–Z
      const slack = externalGroup.options.find((o) => o.id === 'slack');
      if (slack && isActionGroup(slack)) {
        const childLabels = slack.options.map((o) => o.label);
        expect(childLabels).toEqual(
          [...childLabels].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
        );
      }
    }
  });

  it('should add connectors to the correct group based on category', () => {
    const mockConnector = {
      type: 'custom.connector',
      description: 'Custom Connector',
    };

    const mockStepDefinition = {
      id: 'custom.connector',
      label: 'Custom Connector Label',
      description: 'Custom Connector Description',
      icon: 'customIcon',
      category: StepCategory.External,
      inputSchema: z.object({}),
      outputSchema: z.object({}),
    };

    (getAllConnectors as jest.Mock).mockReturnValue([mockConnector]);
    mockWorkflowsExtensions.getStepDefinition.mockReturnValue(mockStepDefinition as any);

    const result = getActionOptions(mockEuiTheme, mockWorkflowsExtensions);
    const externalGroup = result.find((group) => group.id === 'external');

    expect(externalGroup).toBeDefined();
    if (externalGroup && isActionGroup(externalGroup)) {
      expect(externalGroup.options).toHaveLength(1);
      expect(externalGroup.options[0].id).toBe('custom.connector');
    }
  });

  describe('labels of the catalog entries', () => {
    const labelOf = (groupId: string, config?: { useCatalogDisplayNames?: boolean }) => {
      const group = getActionOptions(mockEuiTheme, mockWorkflowsExtensions, config).find(
        (option) => option.id === groupId
      );
      return group && isActionGroup(group) ? group.options[0].label : undefined;
    };

    beforeEach(() => {
      mockWorkflowsExtensions.getStepDefinition.mockReturnValue(undefined);
    });

    it('labels an Elasticsearch step with its summary, then its description, then its type', () => {
      (getAllConnectors as jest.Mock).mockReturnValue([
        { type: 'elasticsearch.search', description: '<b>Search</b> - Run a search' },
      ]);
      expect(labelOf('elasticsearch')).toBe('<b>Search</b> - Run a search');

      (getAllConnectors as jest.Mock).mockReturnValue([{ type: 'elasticsearch.search' }]);
      expect(labelOf('elasticsearch')).toBe('elasticsearch.search');
    });

    it('labels a Kibana step the same way', () => {
      (getAllConnectors as jest.Mock).mockReturnValue([{ type: 'kibana.createCaseDefaultSpace' }]);

      expect(labelOf('kibana')).toBe('kibana.createCaseDefaultSpace');
    });

    it('labels a connector action with its summary, then its display name', () => {
      (isDynamicConnector as jest.MockedFunction<typeof isDynamicConnector>).mockReturnValue(true);
      (getAllConnectors as jest.Mock).mockReturnValue([
        {
          actionTypeId: '.sharepoint-online',
          displayName: 'SharePoint Online',
          type: 'sharepoint-online.getAllSites',
          summary: 'sharepoint-online.getAllSites',
          instances: [],
        },
      ]);
      const external = getActionOptions(mockEuiTheme, mockWorkflowsExtensions).find(
        (option) => option.id === 'external'
      );
      const family = external && isActionGroup(external) ? external.options[0] : undefined;

      expect(family && isActionGroup(family) ? family.options[0].label : undefined).toBe(
        'sharepoint-online.getAllSites'
      );
    });

    describe('with the catalog display names', () => {
      const config = { useCatalogDisplayNames: true };

      it('shows the head of the description, stripped of markup, or the prettified type', () => {
        (getAllConnectors as jest.Mock).mockReturnValue([
          { type: 'elasticsearch.search', description: '<b>Search</b> - Run a search' },
        ]);
        expect(labelOf('elasticsearch', config)).toBe('Search');

        (getAllConnectors as jest.Mock).mockReturnValue([
          { type: 'kibana.createCaseDefaultSpace' },
        ]);
        expect(labelOf('kibana', config)).toBe('Create case default space');
      });

      it('skips a summary that only repeats the type', () => {
        (isDynamicConnector as jest.MockedFunction<typeof isDynamicConnector>).mockReturnValue(
          true
        );
        (getAllConnectors as jest.Mock).mockReturnValue([
          {
            actionTypeId: '.sharepoint-online',
            displayName: 'SharePoint Online',
            type: 'sharepoint-online.getAllSites',
            summary: 'sharepoint-online.getAllSites',
            instances: [],
          },
        ]);
        const external = getActionOptions(mockEuiTheme, mockWorkflowsExtensions, config).find(
          (option) => option.id === 'external'
        );
        const family = external && isActionGroup(external) ? external.options[0] : undefined;

        expect(family && isActionGroup(family) ? family.options[0].label : undefined).toBe(
          'SharePoint Online'
        );
      });
    });
  });
});

describe('flattenOptions', () => {
  it('should flatten a simple array of options', () => {
    const options: ActionOptionData[] = [
      { id: 'option1', label: 'Option 1', iconType: 'globe' },
      { id: 'option2', label: 'Option 2', iconType: 'bolt' },
    ];

    const flattened = flattenOptions(options);

    expect(flattened).toHaveLength(2);
    expect(flattened.map((opt) => opt.id)).toEqual(['option1', 'option2']);
  });

  it('should flatten nested options', () => {
    const options: ActionOptionData[] = [
      {
        id: 'group1',
        label: 'Group 1',
        iconType: 'folder',
        options: [
          { id: 'option1', label: 'Option 1', iconType: 'globe' },
          { id: 'option2', label: 'Option 2', iconType: 'bolt' },
        ],
      },
      { id: 'option3', label: 'Option 3', iconType: 'star' },
    ];

    const flattened = flattenOptions(options);

    expect(flattened).toHaveLength(4);
    expect(flattened.map((opt) => opt.id)).toEqual(['group1', 'option1', 'option2', 'option3']);
  });

  it('should flatten deeply nested options', () => {
    const options: ActionOptionData[] = [
      {
        id: 'group1',
        label: 'Group 1',
        iconType: 'folder',
        options: [
          {
            id: 'subgroup1',
            label: 'Subgroup 1',
            iconType: 'folder',
            options: [{ id: 'option1', label: 'Option 1', iconType: 'globe' }],
          },
          { id: 'option2', label: 'Option 2', iconType: 'bolt' },
        ],
      },
    ];

    const flattened = flattenOptions(options);

    expect(flattened).toHaveLength(4);
    expect(flattened.map((opt) => opt.id)).toEqual(['group1', 'subgroup1', 'option1', 'option2']);
  });

  it('should handle empty arrays', () => {
    const flattened = flattenOptions([]);
    expect(flattened).toHaveLength(0);
  });

  it('should handle groups with empty options', () => {
    const options: ActionOptionData[] = [
      {
        id: 'group1',
        label: 'Group 1',
        iconType: 'folder',
        options: [],
      },
    ];

    const flattened = flattenOptions(options);
    expect(flattened).toHaveLength(1);
    expect(flattened[0].id).toBe('group1');
  });
});
