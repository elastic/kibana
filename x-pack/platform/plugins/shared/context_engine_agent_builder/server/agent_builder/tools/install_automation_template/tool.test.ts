/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { installAutomationTemplateHandler } from './handler';
import { createInstallAutomationTemplateTool } from './tool';

jest.mock('./handler', () => ({
  installAutomationTemplateHandler: jest
    .fn()
    .mockResolvedValue({ workflowId: 'wf-saved', replaced: false }),
}));

const installHandlerMock = installAutomationTemplateHandler as jest.MockedFunction<
  typeof installAutomationTemplateHandler
>;

const createTool = () =>
  createInstallAutomationTemplateTool({
    getAiIndexService: async () => {
      throw new Error('not used');
    },
    getCoreStart: async () => {
      throw new Error('not used');
    },
    getSecurityStart: async () => undefined,
    getWorkflowsManagement: () => {
      throw new Error('not used');
    },
  });

describe('install_automation_template description', () => {
  it('carries no migration note about automations installed before names were required', () => {
    expect(createTool().description).not.toMatch(/pre-name|Document KI automation/);
  });
});

describe('install_automation_template schema', () => {
  const schema = createTool().schema;

  it('defaults the document bounds and does not ask for an AI index id', () => {
    const parsed = schema.safeParse({
      template: 'document_orchestration',
      name: 'flight-activity-docs',
      sourceIndex: 'loyalty-docs',
      titleField: 'title',
      bodyField: 'body',
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).not.toHaveProperty('aiIndexId');
      expect(parsed.data.corpusFilter).toBeUndefined();
      expect(parsed.data.maxDocuments).toBeUndefined();
      expect(parsed.data.bodyMaxChars).toBeUndefined();
    }
    expect(createTool().confirmation).toBeUndefined();
  });

  it('caps maxDocuments at 2,000', () => {
    const base = {
      template: 'document_orchestration',
      name: 'flight-activity-docs',
      sourceIndex: 'loyalty-docs',
      titleField: 'title',
      bodyField: 'body',
    };

    expect(schema.safeParse({ ...base, maxDocuments: 2000 }).success).toBe(true);
    expect(schema.safeParse({ ...base, maxDocuments: 2001 }).success).toBe(false);
  });

  it('rejects index metadata arguments on a document install', () => {
    const parsed = schema.safeParse({
      template: 'document_orchestration',
      name: 'flight-activity-docs',
      sourceIndex: 'loyalty-docs',
      titleField: 'title',
      bodyField: 'body',
      categoryField: 'tier',
    });

    expect(parsed.success).toBe(false);
  });

  it('rejects document arguments on an index metadata install', () => {
    const parsed = schema.safeParse({
      template: 'index_metadata',
      name: 'loyalty-index-metadata',
      sourceIndex: 'loyalty-docs',
      categoryField: 'tier',
      corpusFilter: '| WHERE tier == "gold"',
    });

    expect(parsed.success).toBe(false);
  });

  it('requires the fields the template fills', () => {
    expect(
      schema.safeParse({
        template: 'document_orchestration',
        name: 'flight-activity-docs',
        sourceIndex: 'loyalty-docs',
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        template: 'index_metadata',
        name: 'loyalty-index-metadata',
        sourceIndex: 'loyalty-docs',
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        template: 'unit_profile',
        name: 'loyalty-province-profile',
        sourceIndex: 'loyalty-history',
      }).success
    ).toBe(false);
  });

  it('rejects a whitespace-only name', () => {
    expect(
      schema.safeParse({
        template: 'document_orchestration',
        name: '   ',
        sourceIndex: 'loyalty-docs',
        titleField: 'title',
        bodyField: 'body',
      }).success
    ).toBe(false);
  });

  it('rejects a name containing a forward slash', () => {
    expect(
      schema.safeParse({
        template: 'document_orchestration',
        name: 'flight/activity',
        sourceIndex: 'loyalty-docs',
        titleField: 'title',
        bodyField: 'body',
      }).success
    ).toBe(false);
  });

  it('rejects a call without name on any template', () => {
    expect(
      schema.safeParse({
        template: 'document_orchestration',
        sourceIndex: 'loyalty-docs',
        titleField: 'title',
        bodyField: 'body',
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        template: 'index_metadata',
        sourceIndex: 'loyalty-docs',
        categoryField: 'tier',
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        template: 'targeted_ki_writer',
        kis: 'some-yaml',
      }).success
    ).toBe(false);
  });

  it('takes a unit profile install with only the required fields', () => {
    const parsed = schema.safeParse({
      template: 'unit_profile',
      name: 'loyalty-province-profile',
      sourceIndex: 'loyalty-history',
      unitKey: 'Province',
      activityField: 'Enrollment Date',
      breakdownField: 'Loyalty Card',
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.maxUnits).toBeUndefined();
    }
  });

  it('rejects arguments belonging to either other template on a unit install', () => {
    const base = {
      template: 'unit_profile',
      name: 'loyalty-province-profile',
      sourceIndex: 'loyalty-history',
      unitKey: 'Province',
      activityField: 'Enrollment Date',
      breakdownField: 'Loyalty Card',
    };

    expect(schema.safeParse({ ...base, categoryField: 'tier' }).success).toBe(false);
    expect(schema.safeParse({ ...base, maxDocuments: 10 }).success).toBe(false);
  });

  it('rejects unit arguments on the other two templates', () => {
    expect(
      schema.safeParse({
        template: 'index_metadata',
        name: 'loyalty-index-metadata',
        sourceIndex: 'loyalty-docs',
        categoryField: 'tier',
        maxUnits: 10,
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        template: 'document_orchestration',
        name: 'flight-activity-docs',
        sourceIndex: 'loyalty-docs',
        titleField: 'title',
        bodyField: 'body',
        unitKey: 'Province',
      }).success
    ).toBe(false);
  });

  it('accepts targeted_ki_writer with a kis string', () => {
    const parsed = schema.safeParse({
      template: 'targeted_ki_writer',
      name: 'loyalty-constraints',
      kis: '- ki_id: foo\n  ki:\n    type: constraint\n    title: "T"\n    description: "D"\n    content: "C"\n    tags:\n      - constraint\n    references:\n      - uri: index://foo\n        relation: derived_from',
    });

    expect(parsed.success).toBe(true);
  });

  it('accepts a name on any template and preserves it in the parsed output', () => {
    const parsed = schema.safeParse({
      template: 'document_orchestration',
      sourceIndex: 'loyalty-docs',
      titleField: 'title',
      bodyField: 'body',
      name: 'flight-activity-docs',
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.name).toBe('flight-activity-docs');
    }
  });

  it('rejects targeted_ki_writer without kis', () => {
    const parsed = schema.safeParse({
      template: 'targeted_ki_writer',
      name: 'loyalty-constraints',
    });

    expect(parsed.success).toBe(false);
  });

  it('rejects targeted_ki_writer with sourceIndex', () => {
    const parsed = schema.safeParse({
      template: 'targeted_ki_writer',
      name: 'loyalty-constraints',
      sourceIndex: 'my-index',
      kis: '- ki_id: foo\n  ki:\n    type: constraint\n    title: "T"\n    description: "D"\n    content: "C"\n    tags:\n      - constraint\n    references:\n      - uri: index://foo\n        relation: derived_from',
    });

    expect(parsed.success).toBe(false);
  });

  it('rejects document_orchestration without sourceIndex', () => {
    const parsed = schema.safeParse({
      template: 'document_orchestration',
      name: 'flight-activity-docs',
      titleField: 'title',
      bodyField: 'body',
    });

    expect(parsed.success).toBe(false);
  });

  describe('index metadata sources', () => {
    const base = { template: 'index_metadata', name: 'loyalty-index-metadata' };
    const sources = [
      { index: 'loyalty-docs', categoryField: 'tier' },
      { index: 'flight-activity', categoryField: 'Loyalty Card' },
    ];

    it('takes every source of the AI index in one install', () => {
      expect(schema.safeParse({ ...base, sources }).success).toBe(true);
    });

    it('still takes a single sourceIndex and categoryField', () => {
      expect(
        schema.safeParse({ ...base, sourceIndex: 'loyalty-docs', categoryField: 'tier' }).success
      ).toBe(true);
    });

    it('takes one form or the other, never both and never neither', () => {
      expect(
        schema.safeParse({ ...base, sources, sourceIndex: 'loyalty-docs', categoryField: 'tier' })
          .success
      ).toBe(false);
      expect(schema.safeParse({ ...base, sources, categoryField: 'tier' }).success).toBe(false);
      expect(schema.safeParse(base).success).toBe(false);
    });

    it('names both forms in one issue when neither is given', () => {
      const result = schema.safeParse(base);

      expect(result.error?.issues.map(({ message }) => message)).toEqual([
        'index_metadata needs sources, or both sourceIndex and categoryField.',
      ]);
    });

    it('rejects the same index twice, naming it', () => {
      const result = schema.safeParse({
        ...base,
        sources: [...sources, { index: 'loyalty-docs', categoryField: 'status' }],
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toMatch(/loyalty-docs/);
    });

    it('bounds the list: at least one source, at most the KI budget', () => {
      expect(schema.safeParse({ ...base, sources: [] }).success).toBe(false);
      const tooMany = Array.from({ length: 101 }, (_, i) => ({
        index: `index-${i}`,
        categoryField: 'tier',
      }));
      expect(schema.safeParse({ ...base, sources: tooMany }).success).toBe(false);
    });

    it('rejects sources on another template', () => {
      expect(
        schema.safeParse({
          template: 'unit_profile',
          name: 'loyalty-province-profile',
          sourceIndex: 'loyalty-history',
          unitKey: 'Province',
          activityField: 'Enrollment Date',
          breakdownField: 'Loyalty Card',
          sources,
        }).success
      ).toBe(false);
    });
  });
});

describe('install_automation_template unit profile arguments', () => {
  const schema = createTool().schema;
  const base = {
    template: 'unit_profile',
    name: 'loyalty-province-profile',
    sourceIndex: 'loyalty-history',
    unitKey: 'Province',
    activityField: 'Enrollment Date',
    breakdownField: 'Loyalty Card',
  };

  it('takes a corpus filter and metric fields', () => {
    expect(
      schema.safeParse({
        ...base,
        corpusFilter: 'WHERE Country == "Canada"',
        metricFields: ['Points Accumulated'],
      }).success
    ).toBe(true);
  });

  it('caps maxUnits at 2,000', () => {
    expect(schema.safeParse({ ...base, maxUnits: 2000 }).success).toBe(true);
    expect(schema.safeParse({ ...base, maxUnits: 2001 }).success).toBe(false);
  });

  it('bounds the metric fields', () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `metric_${i}`);
    expect(schema.safeParse({ ...base, metricFields: eleven }).success).toBe(false);
    expect(schema.safeParse({ ...base, metricFields: ['x'.repeat(257)] }).success).toBe(false);
  });

  it('rejects a metric field listed twice, which would produce two identical columns', () => {
    const result = schema.safeParse({
      ...base,
      metricFields: ['Points Accumulated', 'Points Accumulated'],
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toMatch(/Points Accumulated/);
  });

  it('rejects metric fields on another template', () => {
    expect(
      schema.safeParse({
        template: 'document_orchestration',
        name: 'flight-activity-docs',
        sourceIndex: 'loyalty-docs',
        titleField: 'title',
        bodyField: 'body',
        metricFields: ['Points Accumulated'],
      }).success
    ).toBe(false);
  });
});

describe('install_automation_template handler arguments', () => {
  const runTool = (params: Record<string, unknown>) =>
    createTool().handler(
      params as never,
      {
        request: httpServerMock.createKibanaRequest(),
        spaceId: 'default',
        attachments: {} as never,
        logger: loggingSystemMock.createLogger(),
      } as never
    );

  beforeEach(() => {
    installHandlerMock.mockClear();
  });

  it('passes the sources list through for index metadata', async () => {
    await runTool({
      template: 'index_metadata',
      name: 'loyalty-index-metadata',
      sources: [
        { index: 'loyalty-docs', categoryField: 'tier' },
        { index: 'flight-activity', categoryField: 'Loyalty Card' },
      ],
    });

    expect(installHandlerMock.mock.calls[0][0].params).toEqual({
      template: 'index_metadata',
      name: 'loyalty-index-metadata',
      sources: [
        { index: 'loyalty-docs', categoryField: 'tier' },
        { index: 'flight-activity', categoryField: 'Loyalty Card' },
      ],
    });
  });

  it('passes the corpus filter and metric fields through for unit profile', async () => {
    await runTool({
      template: 'unit_profile',
      name: 'loyalty-province-profile',
      sourceIndex: 'loyalty-history',
      unitKey: 'Province',
      activityField: 'Enrollment Date',
      breakdownField: 'Loyalty Card',
      corpusFilter: 'WHERE Country == "Canada"',
      metricFields: ['Points Accumulated'],
    });

    expect(installHandlerMock.mock.calls[0][0].params).toEqual(
      expect.objectContaining({
        template: 'unit_profile',
        corpusFilter: 'WHERE Country == "Canada"',
        metricFields: ['Points Accumulated'],
      })
    );
  });

  it('defaults unit profile to no filter and no metric fields', async () => {
    await runTool({
      template: 'unit_profile',
      name: 'loyalty-province-profile',
      sourceIndex: 'loyalty-history',
      unitKey: 'Province',
      activityField: 'Enrollment Date',
      breakdownField: 'Loyalty Card',
    });

    expect(installHandlerMock.mock.calls[0][0].params).toEqual(
      expect.objectContaining({ corpusFilter: '', metricFields: [] })
    );
  });

  it('turns a single sourceIndex and categoryField into a one-source list', async () => {
    await runTool({
      template: 'index_metadata',
      name: 'loyalty-index-metadata',
      sourceIndex: 'loyalty-docs',
      categoryField: 'tier',
    });

    expect(installHandlerMock.mock.calls[0][0].params).toEqual({
      template: 'index_metadata',
      name: 'loyalty-index-metadata',
      sources: [{ index: 'loyalty-docs', categoryField: 'tier' }],
    });
  });

  it('reports an error with diagnostics when the installed workflow is invalid', async () => {
    installHandlerMock.mockResolvedValueOnce({
      aiIndexId: 'my-ai-index',
      workflowId: 'wf-saved',
      status: 'saved_and_attached',
      replaced: false,
      valid: false,
      validationErrors: ['Unknown connector id'],
    } as never);

    const result = (await runTool({
      template: 'index_metadata',
      name: 'loyalty-index-metadata',
      sourceIndex: 'loyalty-docs',
      categoryField: 'tier',
    })) as { results: Array<{ type: string; data: { message?: string } }> };

    expect(result.results).toHaveLength(1);
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect(result.results[0].data.message).toContain('invalid');
    expect(result.results[0].data.message).toContain('Unknown connector id');
  });

  it('reports success when the installed workflow is valid', async () => {
    installHandlerMock.mockResolvedValueOnce({
      aiIndexId: 'my-ai-index',
      workflowId: 'wf-saved',
      status: 'saved_and_attached',
      replaced: false,
    } as never);

    const result = (await runTool({
      template: 'index_metadata',
      name: 'loyalty-index-metadata',
      sourceIndex: 'loyalty-docs',
      categoryField: 'tier',
    })) as { results: Array<{ type: string; data: { message?: string } }> };

    expect(result.results[0].type).toBe(ToolResultType.other);
  });
});
