/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { AggregateQuery } from '@kbn/es-query';
import type { AnalyticsServiceStart } from '@kbn/core/public';
import type { ActiveConversation } from '@kbn/agent-builder-browser';
import { AGENT_BUILDER_EVENT_TYPES, type Conversation } from '@kbn/agent-builder-common';
import {
  DASHBOARD_PANEL_ATTACHMENT_TYPE,
  getDashboardPanelAttachmentId,
} from '@kbn/agent-builder-dashboards-common';
import { CUSTOM_CONTENT_EMBEDDABLE_TYPE } from '@kbn/custom-content-common';
import type { DashboardApi } from '@kbn/dashboard-plugin/public';
import { LENS_EMBEDDABLE_TYPE } from '@kbn/lens-common';
import { ON_OPEN_PANEL_MENU } from '@kbn/ui-actions-plugin/common/trigger_ids';
import type { OpenDashboardIntegration } from '../attachment_types';
import {
  createDashboardAddToChatAction,
  DASHBOARD_PANEL_ADD_TO_CHAT_PATHWAY,
  type DashboardAddToChatActionDeps,
} from './add_to_chat_action';

const DASHBOARD_ATTACHMENT_ID = 'dashboard-attachment-id';
const pointerId = (dashboardAttachmentId: string) =>
  getDashboardPanelAttachmentId({ dashboardAttachmentId, panelId: 'panel-1' });

const metricPanel = {
  type: LENS_EMBEDDABLE_TYPE,
  id: 'panel-1',
  grid: { x: 0, y: 0, w: 24, h: 15 },
  config: {
    type: 'metric',
    metrics: [{ type: 'primary', column: 'Total Web Requests' }],
    data_source: { type: 'esql', query: 'FROM logs | STATS c = COUNT(*)' },
  },
};

const createDashboardApi = ({
  viewMode = 'edit',
  panels = [metricPanel],
}: {
  viewMode?: string;
  panels?: unknown[];
} = {}): DashboardApi =>
  ({
    viewMode$: new BehaviorSubject(viewMode),
    getSerializedState: () => ({ attributes: { title: 'Test', panels } }),
  }) as unknown as DashboardApi;

interface EmbeddableOptions {
  type?: string;
  parentApi: unknown;
  esql?: AggregateQuery[];
  untitled?: boolean;
  typeDisplayName?: string;
}

const createEmbeddable = ({
  type = LENS_EMBEDDABLE_TYPE,
  parentApi,
  esql = [{ esql: 'FROM logs | LIMIT 10' }],
  untitled = false,
  typeDisplayName,
}: EmbeddableOptions) => ({
  type,
  uuid: 'panel-1',
  parentApi,
  esql$: new BehaviorSubject(esql),
  approximationApplied$: new BehaviorSubject<boolean | undefined>(undefined),
  title$: new BehaviorSubject<string | undefined>(untitled ? undefined : 'CPU usage'),
  hideTitle$: new BehaviorSubject(false),
  ...(typeDisplayName ? { getTypeDisplayName: () => typeDisplayName } : {}),
});

const activeConversation: ActiveConversation = {
  id: 'conversation-1',
  conversation: { id: 'conversation-1', attachments: [] } as unknown as Conversation,
};

const expectedPointer = (dashboardAttachmentId: string, label = 'CPU usage') => ({
  id: pointerId(dashboardAttachmentId),
  type: DASHBOARD_PANEL_ATTACHMENT_TYPE,
  data: {
    dashboard_attachment_id: dashboardAttachmentId,
    panel_id: 'panel-1',
    label,
    panel_type: LENS_EMBEDDABLE_TYPE,
    request_id: expect.any(String),
  },
});

const createAction = ({
  dashboardApi = createDashboardApi(),
  active = null,
  stageForPointer = async () => DASHBOARD_ATTACHMENT_ID,
}: {
  dashboardApi?: DashboardApi;
  active?: ActiveConversation | null;
  stageForPointer?: OpenDashboardIntegration['stageForPointer'];
} = {}) => {
  const activeConversation$ = new BehaviorSubject<ActiveConversation | null>(active);
  const openDashboardIntegration$ = new BehaviorSubject<OpenDashboardIntegration | undefined>(
    active ? { api: dashboardApi, stageForPointer } : undefined
  );
  // opening the chat starts the integration of the open dashboard
  const openChat = jest.fn(() => {
    activeConversation$.next({ id: undefined });
    openDashboardIntegration$.next({ api: dashboardApi, stageForPointer });
  });
  const addAttachment = jest.fn();
  const addWarning = jest.fn();
  const reportEvent = jest.fn();
  const agentBuilder = {
    openChat,
    addAttachment,
    getAgentBuilderAccess: jest
      .fn()
      .mockResolvedValue({ hasRequiredLicense: true, hasLlmConnector: true }),
    events: {
      ui: { activeConversation$ },
    },
  } as unknown as DashboardAddToChatActionDeps['agentBuilder'];
  const action = createDashboardAddToChatAction({
    agentBuilder,
    dashboardAppApi$: new BehaviorSubject<DashboardApi | undefined>(dashboardApi),
    analytics: { reportEvent } as unknown as AnalyticsServiceStart,
    openDashboardIntegration$,
    toasts: { addWarning } as unknown as DashboardAddToChatActionDeps['toasts'],
  });
  return { action, dashboardApi, openChat, addAttachment, addWarning, reportEvent };
};

type Action = ReturnType<typeof createAction>['action'];
const context = (embeddable: unknown) =>
  ({ embeddable, trigger: { id: ON_OPEN_PANEL_MENU } }) as Parameters<Action['execute']>[0];
const isCompatible = async (action: Action, embeddable: unknown) =>
  action.isCompatible?.(context(embeddable));
const execute = (action: Action, embeddable: unknown) => action.execute(context(embeddable));
const expectReported = (reportEvent: jest.Mock, attachments: string[]) =>
  expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.AddToChatClicked, {
    pathway: DASHBOARD_PANEL_ADD_TO_CHAT_PATHWAY,
    attachments,
  });

describe('createDashboardAddToChatAction', () => {
  it.each<[string, Parameters<typeof createAction>[0], Partial<EmbeddableOptions>, boolean]>([
    ['accepts an ES|QL Lens panel in edit mode', {}, {}, true],
    [
      'accepts an ES|QL Lens panel in view mode',
      { dashboardApi: createDashboardApi({ viewMode: 'view' }) },
      {},
      true,
    ],
    [
      'accepts a custom panel without a query',
      {},
      { type: CUSTOM_CONTENT_EMBEDDABLE_TYPE, esql: [] },
      true,
    ],
    ['accepts a Lens panel without an ES|QL query', {}, { esql: [] }, true],
    ['accepts a markdown panel', {}, { type: 'markdown', esql: [] }, true],
    ['accepts other panel types', {}, { type: 'visualization', esql: [] }, true],
    ['rejects panels of another dashboard', {}, { parentApi: createDashboardApi() }, false],
  ])('isCompatible %s', async (_, actionOptions, embeddableOptions, expected) => {
    const { action, dashboardApi } = createAction(actionOptions);

    await expect(
      isCompatible(action, createEmbeddable({ parentApi: dashboardApi, ...embeddableOptions }))
    ).resolves.toBe(expected);
  });

  describe('execute', () => {
    it('opens a new conversation and points at the dashboard the integration staged', async () => {
      const { action, dashboardApi, openChat, addAttachment, reportEvent } = createAction();

      await execute(action, createEmbeddable({ parentApi: dashboardApi }));

      expect(openChat).toHaveBeenCalledWith({ newConversation: true, sessionTag: 'dashboard' });
      expect(addAttachment.mock.calls).toEqual([[expectedPointer(DASHBOARD_ATTACHMENT_ID)]]);
      expectReported(reportEvent, [DASHBOARD_PANEL_ATTACHMENT_TYPE]);
    });

    it('points at the dashboard the integration staged in an open chat', async () => {
      const { action, dashboardApi, openChat, addAttachment } = createAction({
        active: activeConversation,
      });

      await execute(action, createEmbeddable({ parentApi: dashboardApi }));

      expect(openChat).not.toHaveBeenCalled();
      expect(addAttachment.mock.calls).toEqual([[expectedPointer(DASHBOARD_ATTACHMENT_ID)]]);
    });

    it('warns instead of adding a pointer when the integration stages nothing', async () => {
      const { action, dashboardApi, addAttachment, addWarning, reportEvent } = createAction({
        active: activeConversation,
        stageForPointer: async () => undefined,
      });

      await execute(action, createEmbeddable({ parentApi: dashboardApi }));

      expect(addAttachment).not.toHaveBeenCalled();
      expect(addWarning).toHaveBeenCalledTimes(1);
      expect(reportEvent).not.toHaveBeenCalled();
    });

    it.each<[string, unknown[], Partial<EmbeddableOptions>, string, string]>([
      [
        'a fallback for an untitled Lens panel',
        [],
        { typeDisplayName: 'visualization' },
        'Visualization',
        LENS_EMBEDDABLE_TYPE,
      ],
      [
        'derived from the chart config of an untitled Lens panel',
        [metricPanel],
        {},
        'Total Web Requests',
        LENS_EMBEDDABLE_TYPE,
      ],
      [
        'the type display name of an untitled custom panel',
        [],
        { type: CUSTOM_CONTENT_EMBEDDABLE_TYPE, esql: [], typeDisplayName: 'Custom panel' },
        'Custom panel',
        CUSTOM_CONTENT_EMBEDDABLE_TYPE,
      ],
    ])('sets the label %s', async (_, panels, embeddableOptions, label, panelType) => {
      const { action, dashboardApi, addAttachment } = createAction({
        dashboardApi: createDashboardApi({ panels }),
      });

      await execute(
        action,
        createEmbeddable({ parentApi: dashboardApi, untitled: true, ...embeddableOptions })
      );

      expect(addAttachment.mock.calls[0][0].data).toMatchObject({
        label,
        panel_type: panelType,
      });
    });

    it('does nothing when the panel is not compatible', async () => {
      const { action, openChat, addAttachment, reportEvent } = createAction();

      await execute(action, createEmbeddable({ parentApi: createDashboardApi() }));

      expect(openChat).not.toHaveBeenCalled();
      expect(addAttachment).not.toHaveBeenCalled();
      expect(reportEvent).not.toHaveBeenCalled();
    });
  });
});
