/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ToolResultType,
  isErrorResult,
  type ToolResult,
} from '@kbn/agent-builder-common/tools/tool_result';
import { ATTACHMENT_REF_ACTOR } from '@kbn/agent-builder-common/attachments';
import { CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE } from '../../common/panel_context_attachment';
import { CUSTOM_CONTENT_UPDATED_UI_EVENT } from '../../common/ui_events';
import { createUpdateCustomContentTool } from './update_custom_content_tool';

const mockBuild = jest.fn();
jest.mock('@kbn/agent-builder-visualizations-server', () => ({
  buildCustomContentConfig: (params: unknown) => mockBuild(params),
}));

const makeAttachment = (data: Record<string, unknown>) => ({
  id: 'att-1',
  type: CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
  current_version: 1,
  versions: [{ version: 1, data }],
});

const makeContext = (attachmentData?: Record<string, unknown>) => {
  const attachment = attachmentData ? makeAttachment(attachmentData) : undefined;
  // `attachments.update` resolves the new versioned attachment; the tool reads `current_version`
  // off it so the agent can address that exact version in its render tag.
  const update = jest.fn().mockResolvedValue({ ...attachment, current_version: 2 });
  const sendUiEvent = jest.fn();
  return {
    attachments: {
      getAll: jest.fn().mockReturnValue(attachment ? [attachment] : []),
      update,
    },
    events: { sendUiEvent },
    logger: { warn: jest.fn(), error: jest.fn() },
    esClient: {},
    modelProvider: {},
    update,
    sendUiEvent,
    attachment,
  };
};

const callHandler = async (
  params: {
    embeddable_id?: string;
    prompt?: string;
    removeAllQueries?: boolean;
    dataQueries?: Array<{ description?: string; esql?: string; index?: string; remove?: true }>;
  },
  attachmentData?: Record<string, unknown>
) => {
  const tool = createUpdateCustomContentTool();
  type HandlerParams = Parameters<typeof tool.handler>[0];
  type HandlerCtx = Parameters<typeof tool.handler>[1];
  const ctx = makeContext(attachmentData);
  const ret = await tool.handler(params as HandlerParams, ctx as unknown as HandlerCtx);
  if (!('results' in ret)) throw new Error('Unexpected HITL return from tool handler');
  return { results: ret.results, ctx };
};

describe('createUpdateCustomContentTool handler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBuild.mockResolvedValue({
      esqlQueries: ['FROM logs'],
      template: '<div>generated</div>',
      height: 320,
    });
  });

  describe('missing attachment', () => {
    it('returns an error when no context attachment exists', async () => {
      const { results, ctx } = await callHandler({ embeddable_id: 'p1', prompt: 'Show KPIs' });
      expect(results[0].type).toBe(ToolResultType.error);
      expect(ctx.update).not.toHaveBeenCalled();
    });

    // A miss is routine — most panels on a dashboard were never sent to chat — so the error has to
    // name the route that does work, or the agent dead-ends and invents its own advice.
    it('points at the dashboard tool rather than dead-ending', async () => {
      const { results } = await callHandler({ embeddable_id: 'p1', prompt: 'Show KPIs' });
      const result = results[0] as ToolResult;
      if (!isErrorResult(result)) throw new Error('Expected error result');
      expect(result.data.message).toContain('platform.dashboard.generate_dashboard');
    });

    it('lists the attached panels so a wrong id is recoverable', async () => {
      const { results } = await callHandler(
        { embeddable_id: 'wrong-id', prompt: 'Show KPIs' },
        {
          panel_template: '<p>old</p>',
          embeddable_id: 'p1',
        }
      );
      const result = results[0] as ToolResult;
      if (!isErrorResult(result)) throw new Error('Expected error result');
      expect(result.data.message).toContain('p1');
    });
  });

  describe('building the panel', () => {
    const existing = {
      panel_template: '<p>old</p>',
      esql_query: 'FROM logs',
      panel_title: 'My Panel',
      embeddable_id: 'p1',
    };

    it('hands the prompt and the stored query and template to the builder', async () => {
      await callHandler({ embeddable_id: 'p1', prompt: 'Show KPIs' }, existing);

      expect(mockBuild).toHaveBeenCalledWith(
        expect.objectContaining({
          nlQuery: 'Show KPIs',
          existing: { esqlQueries: ['FROM logs'], template: '<p>old</p>' },
        })
      );
    });

    it('hands the additional queries of the panel to the builder, to keep through the edit', async () => {
      await callHandler(
        { embeddable_id: 'p1', prompt: 'Restyle' },
        { ...existing, additional_esql_queries: ['FROM metrics', 'FROM traces'] }
      );

      expect(mockBuild).toHaveBeenCalledWith(
        expect.objectContaining({
          existing: expect.objectContaining({
            esqlQueries: ['FROM logs', 'FROM metrics', 'FROM traces'],
          }),
        })
      );
    });

    it('stores the additional queries the builder keeps, and none when it returns none', async () => {
      mockBuild.mockResolvedValueOnce({
        esqlQueries: ['FROM logs', 'FROM metrics'],
        template: '<div>kept</div>',
        height: 320,
      });
      const kept = await callHandler({ embeddable_id: 'p1', prompt: 'Restyle' }, existing);

      expect(kept.ctx.update).toHaveBeenCalledWith(
        'att-1',
        expect.objectContaining({
          data: expect.objectContaining({ additional_esql_queries: ['FROM metrics'] }),
        }),
        ATTACHMENT_REF_ACTOR.agent
      );
      expect(kept.ctx.sendUiEvent).toHaveBeenCalledWith(
        CUSTOM_CONTENT_UPDATED_UI_EVENT,
        expect.objectContaining({
          data: expect.objectContaining({ additional_esql_queries: ['FROM metrics'] }),
        })
      );

      const none = await callHandler({ embeddable_id: 'p1', prompt: 'Restyle' }, existing);
      const [, { data }] = none.ctx.update.mock.calls[0];
      expect(data).not.toHaveProperty('additional_esql_queries');
    });

    it('hands the data queries to the builder, in place of the single-query fields', async () => {
      const dataQueries = [{}, { description: 'the ten busiest services' }];

      await callHandler(
        { embeddable_id: 'p1', prompt: 'Show the busiest services', dataQueries },
        { ...existing, additional_esql_queries: ['FROM metrics'] }
      );

      expect(mockBuild).toHaveBeenCalledWith(
        expect.objectContaining({
          dataQueries,
          existing: expect.objectContaining({ esqlQueries: ['FROM logs', 'FROM metrics'] }),
        })
      );
    });

    it('stores the queries the builder returns after a data query adds one', async () => {
      mockBuild.mockResolvedValueOnce({
        esqlQueries: ['FROM logs', 'FROM metrics', 'FROM errors'],
        template: '<div>three tables</div>',
        height: 320,
      });

      const { ctx } = await callHandler(
        {
          embeddable_id: 'p1',
          prompt: 'Add an errors table',
          dataQueries: [{}, {}, { description: 'errors by service' }],
        },
        { ...existing, additional_esql_queries: ['FROM metrics'] }
      );

      expect(ctx.update).toHaveBeenCalledWith(
        'att-1',
        expect.objectContaining({
          data: expect.objectContaining({
            esql_query: 'FROM logs',
            additional_esql_queries: ['FROM metrics', 'FROM errors'],
          }),
        }),
        ATTACHMENT_REF_ACTOR.agent
      );
    });

    it('stores the template and the query the builder returns', async () => {
      mockBuild.mockResolvedValue({
        esqlQueries: ['FROM logs | STATS count = COUNT(*) BY host'],
        template: '<div>generated</div>',
        height: 320,
      });

      const { ctx } = await callHandler({ embeddable_id: 'p1', prompt: 'Show KPIs' }, existing);

      expect(ctx.update).toHaveBeenCalledWith(
        'att-1',
        expect.objectContaining({
          data: expect.objectContaining({
            panel_template: '<div>generated</div>',
            esql_query: 'FROM logs | STATS count = COUNT(*) BY host',
          }),
        }),
        ATTACHMENT_REF_ACTOR.agent
      );
    });

    it('forwards the data queries to the builder, as they are', async () => {
      const dataQueries = [{}, { description: 'Also show the error count', index: 'logs-*' }];

      await callHandler(
        { embeddable_id: 'p1', prompt: 'Also show the errors', dataQueries },
        existing
      );

      expect(mockBuild).toHaveBeenCalledWith(expect.objectContaining({ dataQueries }));
    });

    it('lets the builder read the control values the panel was sent with', async () => {
      const esqlVariables = [{ key: 'host', value: 'web-1', type: 'values' }];
      await callHandler(
        { embeddable_id: 'p1', prompt: 'Show hits for the selected host' },
        { ...existing, esql_variables: esqlVariables }
      );

      const { resolveEsqlVariables } = mockBuild.mock.calls[0][0];
      expect(await resolveEsqlVariables(['FROM logs'])).toEqual(esqlVariables);
    });

    it('gives the builder no control values when the panel was sent with none', async () => {
      await callHandler({ embeddable_id: 'p1', prompt: 'Show KPIs' }, existing);

      expect(mockBuild.mock.calls[0][0].resolveEsqlVariables).toBeUndefined();
    });

    it('needs a prompt when a data query adds a query, since the template must learn how to use it', async () => {
      const { results, ctx } = await callHandler(
        { embeddable_id: 'p1', dataQueries: [{}, { esql: 'FROM metrics-*' }] },
        existing
      );

      const result = results[0] as ToolResult;
      if (!isErrorResult(result)) throw new Error('Expected error result');
      expect(result.data.message).toContain('needs a "prompt"');
      expect(mockBuild).not.toHaveBeenCalled();
      expect(ctx.update).not.toHaveBeenCalled();
    });

    it('lets data queries that only replace existing queries go without a prompt', async () => {
      await callHandler(
        { embeddable_id: 'p1', dataQueries: [{ esql: 'FROM metrics-*' }] },
        existing
      );

      expect(mockBuild).toHaveBeenCalled();
    });

    it('hands a removal past the current queries to the builder instead of asking for a prompt', async () => {
      const { results } = await callHandler(
        { embeddable_id: 'p1', dataQueries: [{}, {}, { remove: true }] },
        { ...existing, additional_esql_queries: ['FROM metrics'] }
      );

      expect(JSON.stringify(results)).not.toContain('needs a "prompt"');
      expect(mockBuild).toHaveBeenCalledWith(
        expect.objectContaining({ nlQuery: undefined, dataQueries: [{}, {}, { remove: true }] })
      );
    });

    it('forwards removeAllQueries, which removes the queries, and stores none', async () => {
      mockBuild.mockResolvedValue({
        esqlQueries: [],
        template: '<p>static</p>',
        height: 200,
      });

      const { ctx } = await callHandler({ embeddable_id: 'p1', removeAllQueries: true }, existing);

      expect(mockBuild).toHaveBeenCalledWith(expect.objectContaining({ removeAllQueries: true }));
      expect(ctx.update).toHaveBeenCalledWith(
        'att-1',
        expect.objectContaining({
          data: expect.objectContaining({ esql_query: undefined }),
        }),
        ATTACHMENT_REF_ACTOR.agent
      );
    });

    it('passes no template when the panel has none stored', async () => {
      await callHandler(
        { embeddable_id: 'p1', prompt: 'Show KPIs' },
        {
          panel_template: '',
          embeddable_id: 'p1',
        }
      );

      expect(mockBuild).toHaveBeenCalledWith(
        expect.objectContaining({ existing: { esqlQueries: [], template: undefined } })
      );
    });

    it('returns an error with the message and stores nothing when the builder fails', async () => {
      mockBuild.mockRejectedValue(
        new Error('Could not generate an ES|QL query for this panel: no suitable index')
      );

      const { results, ctx } = await callHandler(
        { embeddable_id: 'p1', prompt: 'Show hosts', dataQueries: [{ description: 'hosts' }] },
        existing
      );

      const result = results[0] as ToolResult;
      if (!isErrorResult(result)) throw new Error('Expected error result');
      expect(result.data.message).toContain('Could not generate an ES|QL query');
      expect(result.data.message).toContain('no suitable index');
      expect(ctx.update).not.toHaveBeenCalled();
    });
  });

  describe('metadata preservation', () => {
    const existing = {
      panel_template: '<p>old</p>',
      esql_query: 'FROM logs',
      panel_title: 'My Panel',
      embeddable_id: 'p1',
    };

    it('preserves panel_title and embeddable_id', async () => {
      const { ctx } = await callHandler({ embeddable_id: 'p1', prompt: 'Show KPIs' }, existing);
      expect(ctx.update).toHaveBeenCalledWith(
        'att-1',
        expect.objectContaining({
          data: expect.objectContaining({
            panel_title: 'My Panel',
            embeddable_id: 'p1',
          }),
        }),
        ATTACHMENT_REF_ACTOR.agent
      );
    });

    it('returns success on valid update', async () => {
      const { results } = await callHandler({ embeddable_id: 'p1', prompt: 'Show KPIs' }, existing);
      expect(results[0].type).toBe(ToolResultType.other);
    });
  });

  describe('render coordinates', () => {
    const existing = {
      panel_template: '<p>old</p>',
      esql_query: 'FROM logs',
      panel_title: 'My Panel',
      embeddable_id: 'p1',
    };

    // Without these the agent cannot emit `<render_attachment id version />`, and no preview card
    // is rendered for the round.
    it('returns the attachment id and the newly created version', async () => {
      const { results } = await callHandler({ embeddable_id: 'p1', prompt: 'Show KPIs' }, existing);
      expect(results[0].data).toEqual(
        expect.objectContaining({ attachment_id: 'att-1', version: 2 })
      );
    });

    it('sends a custom content updated UI event with the new panel data', async () => {
      const { ctx } = await callHandler({ embeddable_id: 'p1', prompt: 'Show KPIs' }, existing);
      expect(ctx.sendUiEvent).toHaveBeenCalledWith(CUSTOM_CONTENT_UPDATED_UI_EVENT, {
        attachmentId: 'att-1',
        data: expect.objectContaining({
          panel_template: '<div>generated</div>',
          embeddable_id: 'p1',
        }),
      });
    });

    it('omits the version when the update produced no new one', async () => {
      const tool = createUpdateCustomContentTool();
      const ctx = makeContext(existing);
      ctx.attachments.update = jest.fn().mockResolvedValue(undefined);

      type HandlerParams = Parameters<typeof tool.handler>[0];
      type HandlerCtx = Parameters<typeof tool.handler>[1];
      const ret = await tool.handler(
        { embeddable_id: 'p1', prompt: 'Show KPIs' } as HandlerParams,
        ctx as unknown as HandlerCtx
      );
      if (!('results' in ret)) throw new Error('Unexpected HITL return from tool handler');

      expect(ret.results[0].data).toEqual(
        expect.objectContaining({ attachment_id: 'att-1', version: undefined })
      );
      expect(ctx.sendUiEvent).not.toHaveBeenCalled();
    });
  });

  describe('multi-panel disambiguation', () => {
    it('targets the attachment whose embeddable_id matches, ignoring other panels', async () => {
      const panelA = {
        id: 'att-A',
        type: CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
        current_version: 1,
        versions: [
          {
            version: 1,
            data: { panel_template: '<p>a</p>', panel_title: 'A', embeddable_id: 'p1' },
          },
        ],
      };
      const panelB = {
        id: 'att-B',
        type: CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
        current_version: 1,
        versions: [
          {
            version: 1,
            data: { panel_template: '<p>b</p>', panel_title: 'B', embeddable_id: 'p2' },
          },
        ],
      };
      const update = jest.fn().mockResolvedValue({ ...panelB, current_version: 2 });
      const ctx = {
        attachments: { getAll: jest.fn().mockReturnValue([panelA, panelB]), update },
        events: { sendUiEvent: jest.fn() },
        logger: { warn: jest.fn(), error: jest.fn() },
        esClient: {},
        modelProvider: {},
      };

      const tool = createUpdateCustomContentTool();
      type HandlerParams = Parameters<typeof tool.handler>[0];
      type HandlerCtx = Parameters<typeof tool.handler>[1];
      await tool.handler(
        { embeddable_id: 'p2', prompt: 'Make it red' } as HandlerParams,
        ctx as unknown as HandlerCtx
      );

      expect(update).toHaveBeenCalledWith('att-B', expect.anything(), expect.anything());
      expect(update).not.toHaveBeenCalledWith('att-A', expect.anything(), expect.anything());
    });

    it('returns error when embeddable_id does not match any attachment', async () => {
      const { results } = await callHandler(
        { embeddable_id: 'unknown', prompt: 'Show KPIs' },
        { panel_template: '<p>old</p>', embeddable_id: 'p1' }
      );
      expect(results[0].type).toBe(ToolResultType.error);
    });
  });

  describe('time range', () => {
    // A refined version previews in the same chat card, so losing the range would make the
    // preview silently jump to a default window after the first edit.
    it('carries the panel time range through an update', async () => {
      const { ctx } = await callHandler(
        { embeddable_id: 'panel-1', prompt: 'make it darker' },
        {
          panel_template: '<div>old</div>',
          esql_query: 'FROM logs',
          embeddable_id: 'panel-1',
          time_range: { from: 'now-7d', to: 'now' },
        }
      );

      expect(ctx.update).toHaveBeenCalledWith(
        expect.anything(),
        { data: expect.objectContaining({ time_range: { from: 'now-7d', to: 'now' } }) },
        expect.anything()
      );
    });

    it('lets the builder sample the queries over the range the panel was sent with', async () => {
      await callHandler(
        { embeddable_id: 'panel-1', prompt: 'show the top 10 hosts' },
        {
          panel_template: '<div>old</div>',
          esql_query: 'FROM logs',
          embeddable_id: 'panel-1',
          time_range: { from: 'now-7d', to: 'now' },
        }
      );

      expect(mockBuild).toHaveBeenCalledWith(
        expect.objectContaining({ timeRange: { from: 'now-7d', to: 'now' } })
      );
    });

    it('gives the builder no range when the panel was sent with none', async () => {
      await callHandler(
        { embeddable_id: 'panel-1', prompt: 'show the top 10 hosts' },
        { panel_template: '<div>old</div>', esql_query: 'FROM logs', embeddable_id: 'panel-1' }
      );

      expect(mockBuild.mock.calls[0][0].timeRange).toBeUndefined();
    });

    // Asserted as a whole rather than field by field: the failure this guards against is
    // adding a snapshot field and forgetting the carry-through, so a refined version would
    // silently lose it.
    it('carries the whole captured snapshot through an update', async () => {
      const snapshot = {
        time_range: { from: 'now-7d', to: 'now' },
        panel_height: 480,
        esql_variables: [{ key: 'host', value: 'host-1', type: 'values' }],
        filters: [{ meta: { key: 'host.name' } }],
        query: { query: 'status:200', language: 'kuery' },
        is_approximate: true,
        project_routing: 'project-1',
      };

      const { ctx } = await callHandler(
        { embeddable_id: 'panel-1', prompt: 'make it darker' },
        { panel_template: '<div>old</div>', embeddable_id: 'panel-1', ...snapshot }
      );

      expect(ctx.update).toHaveBeenCalledWith(
        expect.anything(),
        { data: expect.objectContaining(snapshot) },
        expect.anything()
      );
    });

    it('carries the captured panel height through an update', async () => {
      const { ctx } = await callHandler(
        { embeddable_id: 'panel-1', prompt: 'make it darker' },
        {
          panel_template: '<div>old</div>',
          embeddable_id: 'panel-1',
          panel_height: 480,
        }
      );

      expect(ctx.update).toHaveBeenCalledWith(
        expect.anything(),
        { data: expect.objectContaining({ panel_height: 480 }) },
        expect.anything()
      );
    });
  });
});
