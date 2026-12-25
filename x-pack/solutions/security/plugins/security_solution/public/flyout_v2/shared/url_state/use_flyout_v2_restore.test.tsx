/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import { encode } from '@kbn/rison';
import { useFlyoutV2RestoreFromUrl } from './use_flyout_v2_restore';
import { FLYOUT_V2_URL_PARAM, FLYOUT_V2_TIMELINE_URL_PARAM } from './flyout_v2_url_param';
import type { FlyoutV2UrlParamValue } from './flyout_v2_url_param';
import { useFlyoutApi } from '../../use_flyout_api';
import { createFlyoutApiMock } from '../../use_flyout_api.mock';
import { ElasticRequestState } from '@kbn/unified-doc-viewer';
import { useEsDocSearch } from '@kbn/unified-doc-viewer-plugin/public';
import { useDataView } from '../../../data_view_manager/hooks/use_data_view';
import { PageScope } from '../../../data_view_manager/constants';
import { markFlyoutV2UrlWrite } from './flyout_v2_url_write_guard';
import { FLYOUT_ORIGIN } from '../../../common/lib/telemetry/events/flyout_v2/types';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

jest.mock('../../use_flyout_api');
jest.mock('@kbn/unified-doc-viewer-plugin/public', () => ({
  useEsDocSearch: jest.fn(),
}));
jest.mock('../../../data_view_manager/hooks/use_data_view');

const mockFlyoutApi = createFlyoutApiMock();
(useFlyoutApi as jest.Mock).mockReturnValue(mockFlyoutApi);

const mockDataView = {
  getRuntimeMappings: jest.fn(() => ({})),
  hasMatchedIndices: jest.fn(() => true),
};
(useDataView as jest.Mock).mockReturnValue({ dataView: mockDataView, status: 'ready' });

// useEsDocSearch returns [ElasticRequestState, DataTableRecord | null, refetch].
// Settled with no hit → terminal NotFound; resolved → Found + record; in-flight → Loading.
const noHit = () =>
  (useEsDocSearch as jest.Mock).mockReturnValue([ElasticRequestState.NotFound, null, jest.fn()]);

const withHit = (record: Record<string, unknown>) =>
  (useEsDocSearch as jest.Mock).mockReturnValue([ElasticRequestState.Found, record, jest.fn()]);

const loadingHit = () =>
  (useEsDocSearch as jest.Mock).mockReturnValue([ElasticRequestState.Loading, null, jest.fn()]);

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

const buildUrl = (
  descriptors: FlyoutV2UrlParamValue,
  paramKey: typeof FLYOUT_V2_URL_PARAM | typeof FLYOUT_V2_TIMELINE_URL_PARAM = FLYOUT_V2_URL_PARAM
) => `/?${paramKey}=${encode(descriptors)}`;

const renderRestore = (url: string) => {
  const history = createMemoryHistory({ initialEntries: [url] });
  const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
    React.createElement(Router, { history }, children as React.ReactElement);
  const { result, rerender } = renderHook(() => useFlyoutV2RestoreFromUrl(FLYOUT_V2_URL_PARAM), {
    wrapper,
  });
  return { result, history, rerender };
};

// DataTableRecord-shaped (useEsDocSearch already returns records, not raw hits).
const docSearchHit = {
  id: 'doc-1',
  raw: { _id: 'doc-1', _index: 'logs-*', fields: {} },
  flattened: {},
};
const attackSearchHit = {
  id: 'attack-1',
  raw: { _id: 'attack-1', _index: '.alerts-*', fields: {} },
  flattened: {},
};

const attackSearchHitWithAlerts = {
  ...attackSearchHit,
  flattened: {
    'kibana.alert.attack_discovery.alert_ids': ['uuid-1', 'alert-2', 'alert-2'],
    'kibana.alert.attack_discovery.replacements': { 'uuid-1': 'original-alert-1' },
  },
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useFlyoutV2RestoreFromUrl', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    (useFlyoutApi as jest.Mock).mockReturnValue(mockFlyoutApi);
    (useDataView as jest.Mock).mockReturnValue({ dataView: mockDataView, status: 'ready' });
    noHit();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // -----------------------------------------------------------------------
  // Malformed / absent param
  // -----------------------------------------------------------------------

  it('strips a malformed param and opens nothing', () => {
    const history = createMemoryHistory({
      initialEntries: [`/?${FLYOUT_V2_URL_PARAM}=!!!invalid`],
    });
    const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
      React.createElement(Router, { history }, children as React.ReactElement);
    renderHook(() => useFlyoutV2RestoreFromUrl(FLYOUT_V2_URL_PARAM), { wrapper });

    act(() => {
      jest.runAllTimers();
    });

    expect(new URLSearchParams(history.location.search).get(FLYOUT_V2_URL_PARAM)).toBeNull();
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
  });

  it('does nothing when the param is absent', () => {
    renderRestore('/');
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
  });

  it('opens a flyout when flyoutV2 appears via same-app history navigation', () => {
    const { history } = renderRestore('/');

    act(() => {
      history.push(
        buildUrl([
          {
            kind: 'host',
            hostName: 'web-01',
            entityId: 'host:web-01',
            scopeId: 'agent-builder-entity-card',
            origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT,
          },
        ])
      );
    });

    expect(mockFlyoutApi.openHostFlyout).not.toHaveBeenCalled();
    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledWith({
      hostName: 'web-01',
      entityId: 'host:web-01',
      scopeId: 'agent-builder-entity-card',
      origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT,
      graphEntryPoint: 'ai_chat_attachment',
    });
  });

  it('restores a child entity flyout in resolved mode when the descriptor carries it', () => {
    renderRestore(
      buildUrl([
        { kind: 'rule', ruleId: 'rule-1' },
        {
          kind: 'user',
          userName: 'alice',
          entityId: 'user:alice',
          scopeId: 'entities-table',
          mode: 'resolved',
        },
      ])
    );

    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openUserFlyoutAsChild).toHaveBeenCalledWith(
      expect.objectContaining({
        userName: 'alice',
        entityId: 'user:alice',
        scopeId: 'entities-table',
        mode: 'resolved',
      })
    );
  });

  it('restores an entity flyout in resolved mode when the descriptor carries it', () => {
    const { history } = renderRestore('/');

    act(() => {
      history.push(
        buildUrl([
          {
            kind: 'user',
            userName: 'alice',
            entityId: 'user:alice',
            scopeId: 'entities-table',
            mode: 'resolved',
          },
        ])
      );
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openUserFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ userName: 'alice', entityId: 'user:alice', mode: 'resolved' })
    );
  });

  describe('resolved-mode entity tools', () => {
    const restoreTool = (
      kind:
        | 'entityAnomalyInsights'
        | 'entityAlertsInsights'
        | 'entityMisconfigurationInsights'
        | 'entityVulnerabilityInsights'
    ) => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(
          buildUrl([
            {
              kind,
              entityType: 'host',
              value: 'my-host',
              entityId: 'host:my-host',
              mode: 'resolved',
            },
          ])
        );
        jest.runAllTimers();
      });
    };
    const resolvedTool = expect.objectContaining({
      value: 'my-host',
      entityId: 'host:my-host',
      mode: 'resolved',
    });
    const resolvedHost = expect.objectContaining({
      hostName: 'my-host',
      entityId: 'host:my-host',
      mode: 'resolved',
    });

    it('restores entityAnomalyInsights in resolved mode and reopens the host in resolved mode', () => {
      restoreTool('entityAnomalyInsights');
      expect(mockFlyoutApi.openEntityAnomalyInsights).toHaveBeenCalledWith(resolvedTool);
      act(() => {
        mockFlyoutApi.openEntityAnomalyInsights.mock.calls[0][0].onOpenEntity?.();
      });
      expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(resolvedHost);
    });

    it('restores entityAlertsInsights in resolved mode and reopens the host in resolved mode', () => {
      restoreTool('entityAlertsInsights');
      expect(mockFlyoutApi.openEntityAlertsInsights).toHaveBeenCalledWith(resolvedTool);
      act(() => {
        mockFlyoutApi.openEntityAlertsInsights.mock.calls[0][0].onShowEntity?.();
      });
      expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(resolvedHost);
    });

    it('restores the originating scope of entityAnomalyInsights', () => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(
          buildUrl([
            {
              kind: 'entityAnomalyInsights',
              entityType: 'host',
              value: 'my-host',
              entityId: 'host:my-host',
              scopeId: 'entity-analytics-new-entities-table-7d',
            },
          ])
        );
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openEntityAnomalyInsights).toHaveBeenCalledWith(
        expect.objectContaining({
          value: 'my-host',
          scopeId: 'entity-analytics-new-entities-table-7d',
        })
      );
    });

    it('opens the child entity flyout from a restored entityAnomalyInsights with its scope', () => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(
          buildUrl([
            {
              kind: 'entityAnomalyInsights',
              entityType: 'host',
              value: 'my-host',
              entityId: 'host:my-host',
              scopeId: 'entity-analytics-new-entities-table-7d',
            },
          ])
        );
        jest.runAllTimers();
      });
      act(() => {
        mockFlyoutApi.openEntityAnomalyInsights.mock.calls[0][0].onOpenEntity?.();
      });
      expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(
        expect.objectContaining({
          scopeId: 'entity-analytics-new-entities-table-7d',
        })
      );
    });

    it('restores the originating scope of entityAlertsInsights', () => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(
          buildUrl([
            {
              kind: 'entityAlertsInsights',
              entityType: 'host',
              value: 'my-host',
              entityId: 'host:my-host',
              scopeId: 'entities-table',
            },
          ])
        );
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openEntityAlertsInsights).toHaveBeenCalledWith(
        expect.objectContaining({ value: 'my-host', scopeId: 'entities-table' })
      );
    });

    it('restores entityMisconfigurationInsights in resolved mode and reopens the host in resolved mode', () => {
      restoreTool('entityMisconfigurationInsights');
      expect(mockFlyoutApi.openEntityMisconfigurationInsights).toHaveBeenCalledWith(resolvedTool);
      act(() => {
        mockFlyoutApi.openEntityMisconfigurationInsights.mock.calls[0][0].onShowEntity?.();
      });
      expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(resolvedHost);
    });

    it('restores entityVulnerabilityInsights in resolved mode and reopens the host in resolved mode', () => {
      restoreTool('entityVulnerabilityInsights');
      expect(mockFlyoutApi.openEntityVulnerabilityInsights).toHaveBeenCalledWith(resolvedTool);
      act(() => {
        mockFlyoutApi.openEntityVulnerabilityInsights.mock.calls[0][0].onShowHost();
      });
      expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(resolvedHost);
    });

    it('restores entityGraphView in resolved mode and reopens the host in resolved mode', () => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(
          buildUrl([
            {
              kind: 'entityGraphView',
              entityId: 'host:my-host',
              entityType: 'host',
              entityName: 'my-host',
              scopeId: 'entities-table',
              mode: 'resolved',
            },
          ])
        );
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledWith(
        expect.objectContaining({ entityIds: ['host:my-host'], mode: 'resolved' })
      );
      act(() => {
        mockFlyoutApi.openEntityGraphView.mock.calls[0][0].onShowOriginatingEntity?.();
      });
      expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(
        expect.objectContaining({
          hostName: 'my-host',
          entityId: 'host:my-host',
          scopeId: 'entities-table',
          mode: 'resolved',
        })
      );
    });

    describe('restored entityGraphView entity node handler', () => {
      const restoreGraphView = (mode?: 'resolved') => {
        const { history } = renderRestore('/');
        act(() => {
          history.push(
            buildUrl([
              {
                kind: 'entityGraphView',
                entityId: 'host:my-host',
                entityType: 'host',
                entityName: 'my-host',
                scopeId: 'entities-table',
                ...(mode ? { mode } : {}),
              },
            ])
          );
          jest.runAllTimers();
        });
        return mockFlyoutApi.openEntityGraphView.mock.calls[0][0].onShowEntity;
      };

      it('opens the clicked entity details with the mode the graph reports for the origin', () => {
        const onShowEntity = restoreGraphView('resolved');
        act(() => {
          onShowEntity({
            engineType: 'host',
            entityId: 'host:my-host',
            entityName: 'my-host',
            mode: 'resolved',
          });
        });
        expect(mockFlyoutApi.openEntityDetailsAsChild).toHaveBeenCalledWith({
          engineType: 'host',
          entityId: 'host:my-host',
          entityName: 'my-host',
          scopeId: 'entities-table',
          origin: FLYOUT_ORIGIN.GRAPH_NODE,
          mode: 'resolved',
        });
      });

      it('opens a related entity without a mode', () => {
        const onShowEntity = restoreGraphView('resolved');
        act(() => {
          onShowEntity({ engineType: 'user', entityId: 'user:bob', entityName: 'bob' });
        });
        expect(mockFlyoutApi.openEntityDetailsAsChild).toHaveBeenCalledTimes(1);
        const [params] = mockFlyoutApi.openEntityDetailsAsChild.mock.calls[0];
        expect(params).toEqual(
          expect.objectContaining({
            engineType: 'user',
            entityId: 'user:bob',
            entityName: 'bob',
            scopeId: 'entities-table',
          })
        );
        expect(params.mode).toBeUndefined();
      });
    });

    it('restores an entityGraphView encoded without a mode with no mode', () => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(
          buildUrl([
            {
              kind: 'entityGraphView',
              entityId: 'host:my-host',
              entityType: 'host',
              entityName: 'my-host',
              scopeId: 'entities-table',
            },
          ])
        );
        jest.runAllTimers();
      });
      const [params] = mockFlyoutApi.openEntityGraphView.mock.calls[0];
      expect(params.mode).toBeUndefined();
    });

    it('restores entityResolution in resolved mode and reopens the host in resolved mode', () => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(
          buildUrl([
            {
              kind: 'entityResolution',
              entityId: 'host:my-host',
              entityType: 'host',
              entityName: 'my-host',
              scopeId: 'entities-table',
              mode: 'resolved',
            },
          ])
        );
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openEntityResolution).toHaveBeenCalledWith(
        expect.objectContaining({ entityId: 'host:my-host', mode: 'resolved' })
      );
      act(() => {
        mockFlyoutApi.openEntityResolution.mock.calls[0][0].onShowEntity?.();
      });
      expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(resolvedHost);
    });
  });

  it('forwards the navigation origin to a restored entity tool and its child', () => {
    const { history } = renderRestore('/');

    act(() => {
      history.push(
        buildUrl([
          {
            kind: 'entityGraphView',
            entityIds: ['host:web-01'],
            scopeId: 'agent-builder-entity-card',
            label: 'web-01',
            entityType: 'host',
            origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT,
          },
          {
            kind: 'host',
            hostName: 'web-01',
            entityId: 'host:web-01',
            scopeId: 'agent-builder-entity-card',
            origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT,
          },
        ])
      );
    });

    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledWith(
      expect.objectContaining({ origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT })
    );
    expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(
      expect.objectContaining({ origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT })
    );
  });

  describe('entity flyout graph entry point', () => {
    const entityCases = [
      {
        kind: 'host',
        descriptor: {
          kind: 'host',
          hostName: 'web-01',
          entityId: 'host:web-01',
          scopeId: 'some-scope',
        },
        openAsStart: () => mockFlyoutApi.openHostFlyout,
        openAsChild: () => mockFlyoutApi.openHostFlyoutAsChild,
      },
      {
        kind: 'user',
        descriptor: {
          kind: 'user',
          userName: 'alice',
          entityId: 'user:alice',
          scopeId: 'some-scope',
        },
        openAsStart: () => mockFlyoutApi.openUserFlyout,
        openAsChild: () => mockFlyoutApi.openUserFlyoutAsChild,
      },
      {
        kind: 'service',
        descriptor: {
          kind: 'service',
          serviceName: 'checkout',
          entityId: 'service:checkout',
          scopeId: 'some-scope',
        },
        openAsStart: () => mockFlyoutApi.openServiceFlyout,
        openAsChild: () => mockFlyoutApi.openServiceFlyoutAsChild,
      },
    ] as const;

    describe.each(entityCases)('$kind', ({ descriptor, openAsStart, openAsChild }) => {
      const parent = { kind: 'rule', ruleId: 'rule-1' } as const;

      it('passes the ai_chat_attachment graph entry point when restored as the chain root', () => {
        const { history } = renderRestore('/');

        act(() => {
          history.push(
            buildUrl([{ ...descriptor, origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT }])
          );
          jest.runAllTimers();
        });

        expect(openAsStart()).toHaveBeenCalledTimes(1);
        expect(openAsStart()).toHaveBeenCalledWith(
          expect.objectContaining({
            origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT,
            graphEntryPoint: 'ai_chat_attachment',
          })
        );
      });

      it('passes the ai_chat_attachment graph entry point when restored as a child', () => {
        const { history } = renderRestore('/');

        act(() => {
          history.push(
            buildUrl([parent, { ...descriptor, origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT }])
          );
          jest.runAllTimers();
        });

        expect(openAsChild()).toHaveBeenCalledTimes(1);
        expect(openAsChild()).toHaveBeenCalledWith(
          expect.objectContaining({
            origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT,
            graphEntryPoint: 'ai_chat_attachment',
          })
        );
      });

      it('keeps the descriptor origin for the graph entry point when the restore overrides the origin on app mount (chain root)', () => {
        renderRestore(
          buildUrl([{ ...descriptor, origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT }])
        );

        act(() => {
          jest.runAllTimers();
        });

        expect(openAsStart()).toHaveBeenCalledTimes(1);
        expect(openAsStart()).toHaveBeenCalledWith(
          expect.objectContaining({
            origin: FLYOUT_ORIGIN.URL_RESTORE,
            graphEntryPoint: 'ai_chat_attachment',
          })
        );
      });

      it('keeps the descriptor origin for the graph entry point when the restore overrides the origin on app mount (child)', () => {
        renderRestore(
          buildUrl([parent, { ...descriptor, origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT }])
        );

        act(() => {
          jest.runAllTimers();
        });

        expect(openAsChild()).toHaveBeenCalledTimes(1);
        expect(openAsChild()).toHaveBeenCalledWith(
          expect.objectContaining({
            origin: FLYOUT_ORIGIN.URL_RESTORE,
            graphEntryPoint: 'ai_chat_attachment',
          })
        );
      });

      it.each([
        ['without an origin', undefined],
        ['with another origin', FLYOUT_ORIGIN.GRAPH_NODE],
      ])('passes no graph entry point %s (chain root and child)', (_, origin) => {
        const withOrigin = origin ? { ...descriptor, origin } : descriptor;
        renderRestore(buildUrl([withOrigin]));
        act(() => {
          jest.runAllTimers();
        });

        expect(openAsStart()).toHaveBeenCalledTimes(1);
        expect(openAsStart().mock.calls[0][0].graphEntryPoint).toBeUndefined();

        jest.clearAllMocks();
        renderRestore(buildUrl([parent, withOrigin]));
        act(() => {
          jest.runAllTimers();
        });

        expect(openAsChild()).toHaveBeenCalledTimes(1);
        expect(openAsChild().mock.calls[0][0].graphEntryPoint).toBeUndefined();
      });
    });
  });

  describe('entity graph view entry point', () => {
    const graphDescriptor = {
      kind: 'entityGraphView',
      entityIds: ['host:web-01'] as string[],
      scopeId: 'some-scope',
      label: 'web-01',
    } as const;

    it('restores an entity graph view without an origin with no entry point, so no telemetry is reported', () => {
      const { history } = renderRestore('/');

      act(() => {
        history.push(buildUrl([graphDescriptor]));
      });

      act(() => {
        jest.runAllTimers();
      });

      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledTimes(1);
      const [params] = mockFlyoutApi.openEntityGraphView.mock.calls[0];
      expect(params).toHaveProperty('entryPoint', undefined);
      expect(params).toEqual(
        expect.objectContaining({ entityIds: ['host:web-01'], entryPoint: undefined })
      );
    });

    it('restores an entity graph view opened from the AI chat attachment with the ai_chat_attachment entry point', () => {
      const { history } = renderRestore('/');

      act(() => {
        history.push(
          buildUrl([{ ...graphDescriptor, origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT }])
        );
      });

      act(() => {
        jest.runAllTimers();
      });

      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledTimes(1);
      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledWith(
        expect.objectContaining({ entryPoint: 'ai_chat_attachment' })
      );
    });

    it('keeps the descriptor origin for the entry point when the restore overrides the origin on app mount', () => {
      renderRestore(
        buildUrl([{ ...graphDescriptor, origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT }])
      );

      act(() => {
        jest.runAllTimers();
      });

      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledTimes(1);
      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: FLYOUT_ORIGIN.URL_RESTORE,
          entryPoint: 'ai_chat_attachment',
        })
      );
    });

    it('restores a graph of several entities on all of them, without a clickable entity in its header', () => {
      renderRestore(buildUrl([{ ...graphDescriptor, entityIds: ['host:web-01', 'user:bob'] }]));

      act(() => {
        jest.runAllTimers();
      });

      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledTimes(1);
      const [params] = mockFlyoutApi.openEntityGraphView.mock.calls[0];
      expect(params).toEqual(
        expect.objectContaining({
          entityIds: ['host:web-01', 'user:bob'],
          onShowOriginatingEntity: undefined,
        })
      );
    });

    it('restores the header link of a graph opened from its entity', () => {
      renderRestore(buildUrl([{ ...graphDescriptor, entityType: 'host' }]));

      act(() => {
        jest.runAllTimers();
      });

      const [params] = mockFlyoutApi.openEntityGraphView.mock.calls[0];
      expect(params.onShowOriginatingEntity).toEqual(expect.any(Function));
    });

    it('restores a group graph with a single entity without a header link, as it was opened', () => {
      // A signal or section label: no entity type is written for it.
      renderRestore(buildUrl([{ ...graphDescriptor, label: 'Top riskiest entities' }]));

      act(() => {
        jest.runAllTimers();
      });

      const [params] = mockFlyoutApi.openEntityGraphView.mock.calls[0];
      expect(params.onShowOriginatingEntity).toBeUndefined();
    });

    it('restores a graph saved before graphs had several entities, from its single entity id and name', () => {
      renderRestore(
        buildUrl([
          {
            kind: 'entityGraphView',
            entityId: 'host:web-01',
            scopeId: 'some-scope',
            entityName: 'web-01',
          },
        ])
      );

      act(() => {
        jest.runAllTimers();
      });

      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledTimes(1);
      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledWith(
        expect.objectContaining({ entityIds: ['host:web-01'], label: 'web-01' })
      );
    });

    it('restores an entity graph view without an origin on app mount with no entry point', () => {
      renderRestore(buildUrl([graphDescriptor]));

      act(() => {
        jest.runAllTimers();
      });

      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledTimes(1);
      const [params] = mockFlyoutApi.openEntityGraphView.mock.calls[0];
      expect(params).toHaveProperty('entryPoint', undefined);
    });

    it('restores an entity graph view opened from another origin with no entry point', () => {
      const { history } = renderRestore('/');

      act(() => {
        history.push(buildUrl([{ ...graphDescriptor, origin: FLYOUT_ORIGIN.ENTITIES_TABLE }]));
      });

      act(() => {
        jest.runAllTimers();
      });

      expect(mockFlyoutApi.openEntityGraphView).toHaveBeenCalledTimes(1);
      const [params] = mockFlyoutApi.openEntityGraphView.mock.calls[0];
      expect(params).toHaveProperty('entryPoint', undefined);
    });
  });

  it('opens an entityResolution chain via same-app history navigation', () => {
    const { history } = renderRestore('/');

    act(() => {
      history.push(
        buildUrl([
          {
            kind: 'entityResolution',
            entityId: 'user:florence',
            entityType: 'user',
            entityName: 'florence',
            scopeId: 'entity-analytics-home-table',
          },
          {
            kind: 'user',
            userName: 'florence',
            entityId: 'user:florence',
            scopeId: 'entity-analytics-home-table',
          },
        ])
      );
    });

    expect(mockFlyoutApi.openEntityResolution).not.toHaveBeenCalled();
    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openEntityResolution).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'user:florence',
        entityType: 'user',
        entityName: 'florence',
        scopeId: 'entity-analytics-home-table',
      })
    );
    expect(mockFlyoutApi.openUserFlyoutAsChild).toHaveBeenCalledWith({
      userName: 'florence',
      entityId: 'user:florence',
      scopeId: 'entity-analytics-home-table',
    });
  });

  it('does not reopen when the URL writer marks its own history.replace', () => {
    const { history } = renderRestore('/');

    act(() => {
      markFlyoutV2UrlWrite(FLYOUT_V2_URL_PARAM);
      history.replace(
        buildUrl([
          {
            kind: 'host',
            hostName: 'writer-host',
            entityId: 'host:writer-host',
          },
        ])
      );
    });

    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openHostFlyout).not.toHaveBeenCalled();
  });

  it('allows reopening the same flyoutV2 chain after the writer clears the param', () => {
    const descriptors: FlyoutV2UrlParamValue = [
      { kind: 'host', hostName: 'web-01', entityId: 'host:web-01' },
    ];
    const { history } = renderRestore('/');

    act(() => {
      history.push(buildUrl(descriptors));
    });
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledTimes(1);

    // Simulate interactive close: writer clears flyoutV2 (marked self-write).
    act(() => {
      markFlyoutV2UrlWrite(FLYOUT_V2_URL_PARAM);
      history.replace('/');
    });

    act(() => {
      history.push(buildUrl(descriptors));
    });
    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledTimes(2);
  });

  it('does not double-open the same chain from history after mount restore', () => {
    const descriptors: FlyoutV2UrlParamValue = [
      { kind: 'host', hostName: 'web-01', entityId: 'host:web-01' },
    ];
    const { history } = renderRestore(buildUrl(descriptors));

    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledTimes(1);

    // Simulate a writer rewrite of the same logical chain (no write-guard mark):
    // dedupe by descriptor content should still suppress a second open.
    act(() => {
      history.replace(
        buildUrl([
          {
            kind: 'host',
            hostName: 'web-01',
            entityId: 'host:web-01',
            origin: FLYOUT_ORIGIN.URL_RESTORE,
          },
        ])
      );
    });
    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledTimes(1);
  });

  it('does not open a doc-fetch stack from history while the initial URL open is still loading', () => {
    // Unrelated history.replace (e.g. global query sync) can preserve flyoutV2 while useEsDocSearch
    // is still in flight. Opening from history with empty context would hit the document fallback
    // for NEEDS_DOC_HIT kinds; the initial URL path must wait for the hit and open the real tool.
    const stack: FlyoutV2UrlParamValue = [
      {
        kind: 'documentCorrelations',
        documentId: 'doc-1',
        indexName: '.internal.alerts-security.alerts-default-000001',
        scopeId: '',
      },
      {
        kind: 'document',
        documentId: 'doc-1',
        indexName: '.internal.alerts-security.alerts-default-000001',
      },
    ];
    loadingHit();
    const { history, rerender } = renderRestore(buildUrl(stack));

    act(() => {
      // Unrelated URL write that keeps the same flyoutV2 (e.g. useSyncGlobalQueryString).
      history.replace(`${buildUrl(stack)}&timerange=(global:(linkTo:!(),timerange:()))`);
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
    expect(mockFlyoutApi.openDocumentFlyoutFromIndexAsChild).not.toHaveBeenCalled();
    expect(mockFlyoutApi.openDocumentCorrelations).not.toHaveBeenCalled();

    withHit(docSearchHit);
    rerender();
    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openDocumentCorrelations).toHaveBeenCalledTimes(1);
    expect(mockFlyoutApi.openDocumentFlyoutFromIndexAsChild).toHaveBeenCalledTimes(1);
    // No empty-context document fallback for the tool entry.
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
  });

  it('reopens when history navigates to a different flyoutV2 chain', () => {
    const { history } = renderRestore(
      buildUrl([{ kind: 'host', hostName: 'web-01', entityId: 'host:web-01' }])
    );

    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledTimes(1);

    act(() => {
      history.push(buildUrl([{ kind: 'user', userName: 'alice', entityId: 'user:alice' }]));
    });
    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openUserFlyout).toHaveBeenCalledWith({
      userName: 'alice',
      entityId: 'user:alice',
    });
  });

  // -----------------------------------------------------------------------
  // Single-main descriptors (no fetch required)
  // -----------------------------------------------------------------------

  it('opens a document flyout from a single document descriptor', () => {
    const url = buildUrl([{ kind: 'document', documentId: 'doc-1', indexName: 'logs-*' }]);
    renderRestore(url);
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledWith({
      documentId: 'doc-1',
      indexName: 'logs-*',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('opens the restored flyout with the API of the latest render', () => {
    const firstRenderFlyoutApi = createFlyoutApiMock();
    (useFlyoutApi as jest.Mock).mockReturnValueOnce(firstRenderFlyoutApi);
    const { rerender } = renderRestore(
      buildUrl([{ kind: 'document', documentId: 'doc-1', indexName: 'logs-*' }])
    );

    rerender();
    act(() => {
      jest.runAllTimers();
    });

    expect(firstRenderFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledTimes(1);
  });

  it('opens a documentFromPattern flyout', () => {
    renderRestore(
      buildUrl([{ kind: 'documentFromPattern', documentId: 'doc-1', indexName: '.siem-signals-*' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openDocumentFlyoutFromPattern).toHaveBeenCalledWith({
      documentId: 'doc-1',
      indexName: '.siem-signals-*',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('opens an attack flyout', () => {
    renderRestore(buildUrl([{ kind: 'attack', attackId: 'atk-1', indexName: '.alerts-*' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAttackFlyout).toHaveBeenCalledWith({
      attackId: 'atk-1',
      indexName: '.alerts-*',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('opens a host flyout', () => {
    renderRestore(buildUrl([{ kind: 'host', hostName: 'my-host', entityId: 'eid' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ hostName: 'my-host', entityId: 'eid' })
    );
  });

  it('opens a user flyout', () => {
    renderRestore(buildUrl([{ kind: 'user', userName: 'alice' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openUserFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ userName: 'alice' })
    );
  });

  it('attributes a restored generic entity flyout to URL restoration', () => {
    renderRestore(
      buildUrl([
        {
          kind: 'genericEntity',
          entityId: 'entity-1',
          scopeId: 'scope-1',
          origin: FLYOUT_ORIGIN.AI_CHAT_ENTITY_ATTACHMENT,
        },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openGenericEntityFlyout).toHaveBeenCalledWith({
      entityId: 'entity-1',
      scopeId: 'scope-1',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('opens a rule flyout', () => {
    renderRestore(buildUrl([{ kind: 'rule', ruleId: 'rule-1' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openRuleFlyout).toHaveBeenCalledWith({
      ruleId: 'rule-1',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('opens a network flyout', () => {
    renderRestore(buildUrl([{ kind: 'network', ip: '1.2.3.4', flowTarget: 'source' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openNetworkFlyout).toHaveBeenCalledWith({
      ip: '1.2.3.4',
      flowTarget: 'source',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('opens a CSP misconfiguration flyout', () => {
    renderRestore(
      buildUrl([{ kind: 'cspMisconfiguration', resourceId: 'res-1', ruleId: 'csp-1' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openMisconfigurationFinding).toHaveBeenCalledWith({
      resourceId: 'res-1',
      ruleId: 'csp-1',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('opens a CSP vulnerability flyout', () => {
    renderRestore(
      buildUrl([{ kind: 'cspVulnerability', vulnerabilityId: 'CVE-1', resourceId: 'r1' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openVulnerabilityFinding).toHaveBeenCalledWith(
      expect.objectContaining({ vulnerabilityId: 'CVE-1' })
    );
  });

  // -----------------------------------------------------------------------
  // Entity tools (no fetch required)
  // -----------------------------------------------------------------------

  it('opens entityRiskInputs with entityType cast', () => {
    renderRestore(
      buildUrl([{ kind: 'entityRiskInputs', entityType: 'host', entityName: 'h', entityId: 'eid' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openEntityRiskInputs).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'host', entityName: 'h' })
    );
  });

  it('opens entityRiskInputs with the resolution subTab when present on the descriptor', () => {
    renderRestore(
      buildUrl([
        {
          kind: 'entityRiskInputs',
          entityType: 'user',
          entityName: 'alice',
          entityId: 'user:alice',
          subTab: 'resolution',
        },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openEntityRiskInputs).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'user',
        entityName: 'alice',
        entityId: 'user:alice',
        subTab: 'resolution',
      })
    );
  });

  it('opens entityRiskInputs with the scopeId when present on the descriptor', () => {
    renderRestore(
      buildUrl([
        {
          kind: 'entityRiskInputs',
          entityType: 'host',
          entityName: 'h',
          entityId: 'eid',
          scopeId: 'entity-analytics-new-entities-table-7d',
        },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openEntityRiskInputs).toHaveBeenCalledWith(
      expect.objectContaining({ scopeId: 'entity-analytics-new-entities-table-7d' })
    );
  });

  it('restores the tool header source context by passing an onShowEntity that reopens the host', () => {
    renderRestore(
      buildUrl([{ kind: 'entityRiskInputs', entityType: 'host', entityName: 'h', entityId: 'eid' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    const { onShowEntity } = mockFlyoutApi.openEntityRiskInputs.mock.calls[0][0];
    expect(typeof onShowEntity).toBe('function');

    // Invoking the header callback reopens the originating entity flyout as a child.
    act(() => {
      onShowEntity?.();
    });
    expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(
      expect.objectContaining({ hostName: 'h', entityId: 'eid', title: 'h' })
    );
  });

  it('reopens the originating user for a user-scoped tool header callback', () => {
    renderRestore(
      buildUrl([
        { kind: 'entityAnomalyInsights', entityType: 'user', value: 'alice', entityId: 'uid' },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    const { onOpenEntity } = mockFlyoutApi.openEntityAnomalyInsights.mock.calls[0][0];
    expect(typeof onOpenEntity).toBe('function');
    act(() => {
      onOpenEntity?.();
    });
    expect(mockFlyoutApi.openUserFlyoutAsChild).toHaveBeenCalledWith(
      expect.objectContaining({ userName: 'alice', entityId: 'uid', title: 'alice' })
    );
  });

  it('opens entityEntraInsights by constructing ManagedUserHit from stored id/index', () => {
    renderRestore(
      buildUrl([
        {
          kind: 'entityEntraInsights',
          managedUserId: 'mid',
          managedUserIndex: 'idx',
          value: 'alice',
        },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openEntityEntraInsights).toHaveBeenCalledWith(
      expect.objectContaining({
        managedUser: { _id: 'mid', _index: 'idx' },
        value: 'alice',
      })
    );
  });

  it('opens entityOktaInsights by constructing ManagedUserHit from stored id/index', () => {
    renderRestore(
      buildUrl([
        {
          kind: 'entityOktaInsights',
          managedUserId: 'oid',
          managedUserIndex: 'okta-idx',
          value: 'bob',
        },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openEntityOktaInsights).toHaveBeenCalledWith(
      expect.objectContaining({
        managedUser: { _id: 'oid', _index: 'okta-idx' },
        value: 'bob',
      })
    );
  });

  // -----------------------------------------------------------------------
  // Document tools (need document hit fetch)
  // -----------------------------------------------------------------------

  it('waits for loading before opening a document tool', () => {
    loadingHit();
    renderRestore(buildUrl([{ kind: 'analyzer', documentId: 'doc-1', indexName: 'logs-*' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAnalyzer).not.toHaveBeenCalled();
  });

  it('opens the analyzer once the document hit is resolved', () => {
    withHit(docSearchHit);
    renderRestore(buildUrl([{ kind: 'analyzer', documentId: 'doc-1', indexName: 'logs-*' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAnalyzer).toHaveBeenCalledWith(
      expect.objectContaining({ hit: expect.objectContaining({ id: 'doc-1' }) })
    );
  });

  it('falls back to the document flyout after the fetch settles with no hit', () => {
    // The fetch runs (loading) and then settles empty — only then is the document fallback correct.
    loadingHit();
    const { rerender } = renderRestore(
      buildUrl([{ kind: 'analyzer', documentId: 'doc-1', indexName: 'logs-*' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    // Still loading — must not fall back yet.
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();

    // Fetch settles with no hit → now the document fallback is expected.
    noHit();
    rerender();
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAnalyzer).not.toHaveBeenCalled();
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledWith({
      documentId: 'doc-1',
      indexName: 'logs-*',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('does NOT fall back to the document flyout during the data-view-ready race (regression)', () => {
    // Repro for the bug where refreshing on an open tools flyout reopened the document flyout.
    // While the data view is not ready the fetch is skipped, so useTimelineEventsDetails reports
    // loading=false with no hit — which previously looked (wrongly) like "fetch finished, no hit".
    (useDataView as jest.Mock).mockReturnValue({ dataView: null, status: 'loading' });
    noHit();
    const { rerender } = renderRestore(
      buildUrl([{ kind: 'analyzer', documentId: 'doc-1', indexName: 'logs-*' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    // The fetch has not started — must NOT prematurely open the document main flyout.
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();

    // Data view becomes ready and the fetch starts (loading, still no hit).
    (useDataView as jest.Mock).mockReturnValue({ dataView: mockDataView, status: 'ready' });
    loadingHit();
    rerender();
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();

    // Fetch resolves with the hit → the analyzer tool opens, never the document fallback.
    withHit(docSearchHit);
    rerender();
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAnalyzer).toHaveBeenCalledWith(
      expect.objectContaining({ hit: expect.objectContaining({ id: 'doc-1' }) })
    );
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
  });

  it('opens the session view tool with the resolved hit', () => {
    withHit(docSearchHit);
    renderRestore(
      buildUrl([
        { kind: 'sessionView', documentId: 'doc-1', indexName: 'logs-*', jumpToCursor: 'cur' },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openSessionView).toHaveBeenCalledWith(
      expect.objectContaining({
        hit: expect.objectContaining({ id: 'doc-1' }),
        jumpToCursor: 'cur',
      })
    );
  });

  it('opens documentEntities with the resolved hit', () => {
    withHit(docSearchHit);
    renderRestore(
      buildUrl([{ kind: 'documentEntities', documentId: 'doc-1', indexName: 'i', scopeId: 's' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openDocumentEntities).toHaveBeenCalledWith(
      expect.objectContaining({ hit: expect.objectContaining({ id: 'doc-1' }), scopeId: 's' })
    );
  });

  it('opens documentCorrelations with the resolved hit and a default onShowAlert callback', () => {
    withHit(docSearchHit);
    renderRestore(
      buildUrl([
        {
          kind: 'documentCorrelations',
          documentId: 'doc-1',
          indexName: 'i',
          scopeId: 's',
        },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openDocumentCorrelations).toHaveBeenCalledWith(
      expect.objectContaining({
        hit: expect.objectContaining({ id: 'doc-1' }),
        scopeId: 's',
        onShowAlert: expect.any(Function),
      })
    );
  });

  it('opens documentPrevalence with the resolved hit (columns are built internally, not restored)', () => {
    withHit(docSearchHit);
    renderRestore(
      buildUrl([
        {
          kind: 'documentPrevalence',
          documentId: 'doc-1',
          indexName: 'i',
          scopeId: 's',
          investigationFields: ['host.name'],
        },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openDocumentPrevalence).toHaveBeenCalledWith(
      expect.objectContaining({
        hit: expect.objectContaining({ id: 'doc-1' }),
        scopeId: 's',
        investigationFields: ['host.name'],
      })
    );
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
  });

  it('falls back to document flyout for documentPrevalence when the hit cannot be resolved', () => {
    noHit();
    renderRestore(
      buildUrl([
        {
          kind: 'documentPrevalence',
          documentId: 'doc-1',
          indexName: 'i',
          scopeId: 's',
          investigationFields: ['host.name'],
        },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openDocumentPrevalence).not.toHaveBeenCalled();
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledWith({
      documentId: 'doc-1',
      indexName: 'i',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('opens notes with the resolved hit', () => {
    withHit(docSearchHit);
    renderRestore(buildUrl([{ kind: 'notes', documentId: 'doc-1', indexName: 'i' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openNotes).toHaveBeenCalledWith(
      expect.objectContaining({ hit: expect.objectContaining({ id: 'doc-1' }) })
    );
  });

  // -----------------------------------------------------------------------
  // Attack tools (need attack hit fetch)
  // -----------------------------------------------------------------------

  it('opens attackCorrelations with the alert ids derived from the resolved attack hit', () => {
    withHit(attackSearchHitWithAlerts);
    renderRestore(
      buildUrl([{ kind: 'attackCorrelations', attackId: 'atk-1', indexName: '.alerts-*' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAttackCorrelations).toHaveBeenCalledWith(
      expect.objectContaining({
        hit: expect.objectContaining({ id: 'attack-1' }),
        alertIds: ['original-alert-1', 'alert-2'],
      })
    );
  });

  it('opens attackEntities with the alert ids derived from the resolved attack hit', () => {
    withHit(attackSearchHitWithAlerts);
    renderRestore(
      buildUrl([{ kind: 'attackEntities', attackId: 'atk-1', indexName: '.alerts-*' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAttackEntities).toHaveBeenCalledWith(
      expect.objectContaining({
        hit: expect.objectContaining({ id: 'attack-1' }),
        alertIds: ['original-alert-1', 'alert-2'],
      })
    );
  });

  it('falls back to attack flyout after the fetch settles with no hit', () => {
    loadingHit();
    const { rerender } = renderRestore(
      buildUrl([{ kind: 'attackCorrelations', attackId: 'atk-1', indexName: '.alerts-*' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAttackFlyout).not.toHaveBeenCalled();

    noHit();
    rerender();
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAttackCorrelations).not.toHaveBeenCalled();
    expect(mockFlyoutApi.openAttackFlyout).toHaveBeenCalledWith({
      attackId: 'atk-1',
      indexName: '.alerts-*',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  it('resolves the attack hit against the PageScope.attacks data view, not PageScope.default', () => {
    // The attack discovery alerts backing index is not part of the default page-scope data
    // view's index pattern — using it there silently finds no hit and wrongly falls back to
    // the attack main flyout on restore. Give each scope a distinct data view instance so we
    // can assert the attack fetch used the attacks-scoped one.
    const mockAttacksDataView = {
      getRuntimeMappings: jest.fn(() => ({})),
      hasMatchedIndices: jest.fn(() => true),
    };
    (useDataView as jest.Mock).mockImplementation((scope: PageScope) =>
      scope === PageScope.attacks
        ? { dataView: mockAttacksDataView, status: 'ready' }
        : { dataView: mockDataView, status: 'ready' }
    );
    withHit(attackSearchHit);
    renderRestore(
      buildUrl([{ kind: 'attackCorrelations', attackId: 'atk-1', indexName: '.alerts-*' }])
    );
    act(() => {
      jest.runAllTimers();
    });

    const attackFetchCall = (useEsDocSearch as jest.Mock).mock.calls.find(
      ([params]) => params.id === 'atk-1'
    );
    expect(attackFetchCall?.[0].dataView).toBe(mockAttacksDataView);
    expect(mockFlyoutApi.openAttackCorrelations).toHaveBeenCalledWith(
      expect.objectContaining({ hit: expect.objectContaining({ id: 'attack-1' }) })
    );
  });

  it('waits for the attacks data view specifically, independent of the default one', () => {
    // Only an attack descriptor is present (no doc/ioc), so restore should gate on
    // PageScope.attacks readiness and must not hang waiting on PageScope.default.
    (useDataView as jest.Mock).mockImplementation((scope: PageScope) =>
      scope === PageScope.attacks
        ? { dataView: null, status: 'loading' }
        : { dataView: mockDataView, status: 'ready' }
    );
    renderRestore(
      buildUrl([{ kind: 'attackCorrelations', attackId: 'atk-1', indexName: '.alerts-*' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAttackCorrelations).not.toHaveBeenCalled();
    expect(mockFlyoutApi.openAttackFlyout).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------------------------
  // IOC (needs indicator fetch)
  // -----------------------------------------------------------------------

  it('opens the IOC flyout once the indicator document is fetched', () => {
    const iocHit = {
      id: 'ioc-1',
      raw: { _id: 'ioc-1', _index: 'ti-*', fields: { 'threat.indicator.type': ['domain'] } },
      flattened: {},
    };
    withHit(iocHit);
    renderRestore(buildUrl([{ kind: 'ioc', indicatorId: 'ioc-1', indicatorIndex: 'ti-*' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openIocFlyout).toHaveBeenCalledWith(
      expect.objectContaining({
        indicator: expect.objectContaining({ _id: 'ioc-1', _index: 'ti-*' }),
      })
    );
  });

  it('does not open the IOC flyout when the indicator cannot be fetched', () => {
    noHit();
    renderRestore(buildUrl([{ kind: 'ioc', indicatorId: 'ioc-1', indicatorIndex: 'ti-*' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openIocFlyout).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------------------------
  // [tool, child] two-entry chain
  // -----------------------------------------------------------------------

  it('opens [tool, child] — both entries with correct session variants', () => {
    withHit(docSearchHit);
    renderRestore(
      buildUrl([
        { kind: 'analyzer', documentId: 'doc-1', indexName: 'logs-*' },
        { kind: 'document', documentId: 'doc-1', indexName: 'logs-*' },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    // tool (position 0): openAnalyzer with the resolved hit
    expect(mockFlyoutApi.openAnalyzer).toHaveBeenCalledWith(
      expect.objectContaining({ hit: expect.objectContaining({ id: 'doc-1' }) })
    );
    // child (position 1): openDocumentFlyoutFromIndexAsChild
    expect(mockFlyoutApi.openDocumentFlyoutFromIndexAsChild).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: 'doc-1', indexName: 'logs-*' })
    );
  });

  it('opens [host, document] — host as start, document as AsChild', () => {
    renderRestore(
      buildUrl([
        { kind: 'host', hostName: 'my-host' },
        { kind: 'document', documentId: 'doc-1', indexName: 'i' },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ hostName: 'my-host' })
    );
    expect(mockFlyoutApi.openDocumentFlyoutFromIndexAsChild).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: 'doc-1' })
    );
  });

  it('opens [cspMisconfiguration, attack] — second entry via openAttackFlyoutAsChild', () => {
    renderRestore(
      buildUrl([
        { kind: 'cspMisconfiguration', resourceId: 'res-1', ruleId: 'csp-1' },
        { kind: 'attack', attackId: 'atk-1', indexName: '.alerts-*' },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openMisconfigurationFinding).toHaveBeenCalled();
    expect(mockFlyoutApi.openAttackFlyoutAsChild).toHaveBeenCalledWith(
      expect.objectContaining({ attackId: 'atk-1' })
    );
  });

  it('opens [analyzer, host] — tool restores and the entity child restores via AsChild', () => {
    // Covers the tool -> document -> host navigation, which the writer persists as [analyzer, host]
    // (root tool + newest/deepest child). Both must reopen.
    withHit(docSearchHit);
    renderRestore(
      buildUrl([
        { kind: 'analyzer', documentId: 'doc-1', indexName: 'logs-*' },
        { kind: 'host', hostName: 'my-host', entityId: 'eid' },
      ])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAnalyzer).toHaveBeenCalledWith(
      expect.objectContaining({ hit: expect.objectContaining({ id: 'doc-1' }) })
    );
    expect(mockFlyoutApi.openHostFlyoutAsChild).toHaveBeenCalledWith(
      expect.objectContaining({ hostName: 'my-host' })
    );
  });

  // -----------------------------------------------------------------------
  // Restore at most once
  // -----------------------------------------------------------------------

  it('only restores once even if re-rendered multiple times', () => {
    const { rerender } = renderRestore(
      buildUrl([{ kind: 'document', documentId: 'doc-1', indexName: 'i' }])
    );
    act(() => {
      jest.runAllTimers();
    });

    rerender();
    act(() => {
      jest.runAllTimers();
    });

    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledTimes(1);
  });

  // -----------------------------------------------------------------------
  // Wait for data view before fetching
  // -----------------------------------------------------------------------

  it('waits for the data view to be ready before opening a fetch-dependent flyout', () => {
    (useDataView as jest.Mock).mockReturnValue({ dataView: null, status: 'loading' });
    renderRestore(buildUrl([{ kind: 'analyzer', documentId: 'doc-1', indexName: 'i' }]));
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAnalyzer).not.toHaveBeenCalled();
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
  });

  it('opens immediately (no data view wait) when no fetch is required', () => {
    (useDataView as jest.Mock).mockReturnValue({ dataView: null, status: 'loading' });
    renderRestore(buildUrl([{ kind: 'document', documentId: 'doc-1', indexName: 'i' }]));
    act(() => {
      jest.runAllTimers();
    });
    // Non-fetch descriptor (document) opens immediately regardless of data view status
    expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledWith({
      documentId: 'doc-1',
      indexName: 'i',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  // -----------------------------------------------------------------------
  // T-012: Timeline flyout context (second URL param)
  // -----------------------------------------------------------------------

  describe('Timeline context — flyoutV2Timeline param', () => {
    const renderTimelineRestore = (url: string) => {
      const history = createMemoryHistory({ initialEntries: [url] });
      const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
        React.createElement(Router, { history }, children as React.ReactElement);
      const { result, rerender } = renderHook(
        () => useFlyoutV2RestoreFromUrl(FLYOUT_V2_TIMELINE_URL_PARAM),
        { wrapper }
      );
      return { result, history, rerender };
    };

    it('restores a single document flyout from the Timeline param', () => {
      renderTimelineRestore(
        buildUrl(
          [{ kind: 'document', documentId: 'tl-doc-1', indexName: 'i' }],
          FLYOUT_V2_TIMELINE_URL_PARAM
        )
      );
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledWith({
        documentId: 'tl-doc-1',
        indexName: 'i',
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });

    it('does NOT restore from the page flyoutV2 param when keyed to the Timeline param', () => {
      renderTimelineRestore(
        buildUrl(
          [{ kind: 'document', documentId: 'page-doc', indexName: 'i' }],
          FLYOUT_V2_URL_PARAM
        )
      );
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
    });

    it('restores a [tool, child] chain from the Timeline param', () => {
      withHit(docSearchHit);
      renderTimelineRestore(
        buildUrl(
          [
            { kind: 'analyzer', documentId: 'doc-1', indexName: 'logs-*' },
            { kind: 'document', documentId: 'doc-1', indexName: 'logs-*' },
          ],
          FLYOUT_V2_TIMELINE_URL_PARAM
        )
      );
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openAnalyzer).toHaveBeenCalledWith(
        expect.objectContaining({ hit: expect.objectContaining({ id: 'doc-1' }) })
      );
      expect(mockFlyoutApi.openDocumentFlyoutFromIndexAsChild).toHaveBeenCalledWith(
        expect.objectContaining({ documentId: 'doc-1' })
      );
    });
  });

  describe('two-contexts-at-once', () => {
    it('page and Timeline restore hooks can both be mounted and restore independently', () => {
      const url = `/?${FLYOUT_V2_URL_PARAM}=${encode([
        { kind: 'host', hostName: 'page-host' },
      ])}&${FLYOUT_V2_TIMELINE_URL_PARAM}=${encode([
        { kind: 'user', userName: 'timeline-alice' },
      ])}`;
      const history = createMemoryHistory({ initialEntries: [url] });
      const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
        React.createElement(Router, { history }, children as React.ReactElement);

      renderHook(
        () => {
          useFlyoutV2RestoreFromUrl(FLYOUT_V2_URL_PARAM);
          useFlyoutV2RestoreFromUrl(FLYOUT_V2_TIMELINE_URL_PARAM);
        },
        { wrapper }
      );
      act(() => {
        jest.runAllTimers();
      });

      expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ hostName: 'page-host' })
      );
      expect(mockFlyoutApi.openUserFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ userName: 'timeline-alice' })
      );
    });

    it('a page flyout does not interfere with the Timeline restore', () => {
      // Only the Timeline param is present; page restore should not fire anything.
      const url = `/?${FLYOUT_V2_TIMELINE_URL_PARAM}=${encode([{ kind: 'rule', ruleId: 'r-tl' }])}`;
      const history = createMemoryHistory({ initialEntries: [url] });
      const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
        React.createElement(Router, { history }, children as React.ReactElement);

      renderHook(
        () => {
          useFlyoutV2RestoreFromUrl(FLYOUT_V2_URL_PARAM);
          useFlyoutV2RestoreFromUrl(FLYOUT_V2_TIMELINE_URL_PARAM);
        },
        { wrapper }
      );
      act(() => {
        jest.runAllTimers();
      });

      // Only the Timeline flyout (rule) should have been opened.
      expect(mockFlyoutApi.openRuleFlyout).toHaveBeenCalledWith({
        ruleId: 'r-tl',
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
      // openHostFlyout and other page-context openers should not have been called.
      expect(mockFlyoutApi.openHostFlyout).not.toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // Remaining per-kind restore branches
  // -----------------------------------------------------------------------

  describe('document tools', () => {
    const ids = { documentId: 'doc-1', indexName: 'logs-*' };

    it.each([
      ['documentResponse', 'openDocumentResponse'],
      ['documentThreatIntelligence', 'openDocumentThreatIntelligence'],
      ['documentInvestigationGuide', 'openDocumentInvestigationGuide'],
      ['documentGraph', 'openDocumentGraph'],
    ] as const)('opens %s with the resolved hit', (kind, opener) => {
      withHit(docSearchHit);
      renderRestore(buildUrl([{ kind, ...ids }]));
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi[opener]).toHaveBeenCalledWith({
        hit: docSearchHit,
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
      expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
    });

    it.each([
      [{ kind: 'sessionView', ...ids }, 'openSessionView'],
      [{ kind: 'documentEntities', ...ids }, 'openDocumentEntities'],
      [{ kind: 'documentCorrelations', ...ids, scopeId: 's' }, 'openDocumentCorrelations'],
      [{ kind: 'documentResponse', ...ids }, 'openDocumentResponse'],
      [{ kind: 'documentThreatIntelligence', ...ids }, 'openDocumentThreatIntelligence'],
      [{ kind: 'documentInvestigationGuide', ...ids }, 'openDocumentInvestigationGuide'],
      [{ kind: 'documentGraph', ...ids }, 'openDocumentGraph'],
      [{ kind: 'notes', ...ids }, 'openNotes'],
    ] as const)(
      'falls back to the document flyout for %o when the hit cannot be resolved',
      (descriptor, opener) => {
        noHit();
        renderRestore(buildUrl([descriptor]));
        act(() => {
          jest.runAllTimers();
        });
        expect(mockFlyoutApi[opener]).not.toHaveBeenCalled();
        expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledWith({
          ...ids,
          origin: FLYOUT_ORIGIN.URL_RESTORE,
        });
      }
    );

    it('treats an Error fetch state as settled and falls back to the document flyout', () => {
      (useEsDocSearch as jest.Mock).mockReturnValue([ElasticRequestState.Error, null, jest.fn()]);
      renderRestore(buildUrl([{ kind: 'analyzer', ...ids }]));
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledWith({
        ...ids,
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });

    it('treats a NotFoundDataView fetch state as settled and falls back to the document flyout', () => {
      (useEsDocSearch as jest.Mock).mockReturnValue([
        ElasticRequestState.NotFoundDataView,
        null,
        jest.fn(),
      ]);
      renderRestore(buildUrl([{ kind: 'notes', ...ids }]));
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openNotes).not.toHaveBeenCalled();
      expect(mockFlyoutApi.openDocumentFlyoutFromIndex).toHaveBeenCalledTimes(1);
    });

    it('does not fall back while a Found state has no record yet (skipped search)', () => {
      (useEsDocSearch as jest.Mock).mockReturnValue([ElasticRequestState.Found, null, jest.fn()]);
      renderRestore(buildUrl([{ kind: 'analyzer', ...ids }]));
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openAnalyzer).not.toHaveBeenCalled();
      expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
    });

    it('skips the document search when the descriptor does not need a document hit', () => {
      renderRestore(buildUrl([{ kind: 'rule', ruleId: 'r-1' }]));
      for (const [args] of (useEsDocSearch as jest.Mock).mock.calls) {
        expect(args.skip).toBe(true);
      }
    });
  });

  it('falls back to the attack flyout for attackEntities when the attack hit cannot be resolved', () => {
    noHit();
    renderRestore(
      buildUrl([{ kind: 'attackEntities', attackId: 'atk-1', indexName: '.alerts-*' }])
    );
    act(() => {
      jest.runAllTimers();
    });
    expect(mockFlyoutApi.openAttackEntities).not.toHaveBeenCalled();
    expect(mockFlyoutApi.openAttackFlyout).toHaveBeenCalledWith({
      attackId: 'atk-1',
      indexName: '.alerts-*',
      origin: FLYOUT_ORIGIN.URL_RESTORE,
    });
  });

  describe('service entity', () => {
    const service = {
      kind: 'service' as const,
      serviceName: 'checkout',
      entityId: 'service:checkout',
      scopeId: 'scope-1',
    };

    it('opens a service flyout as the chain root', () => {
      renderRestore(buildUrl([service]));
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openServiceFlyout).toHaveBeenCalledWith({
        serviceName: 'checkout',
        entityId: 'service:checkout',
        scopeId: 'scope-1',
        mode: undefined,
        origin: FLYOUT_ORIGIN.URL_RESTORE,
        graphEntryPoint: undefined,
      });
    });

    it('opens a service flyout as a child', () => {
      renderRestore(buildUrl([{ kind: 'rule', ruleId: 'r-1' }, service]));
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openServiceFlyoutAsChild).toHaveBeenCalledWith(
        expect.objectContaining({ serviceName: 'checkout', entityId: 'service:checkout' })
      );
      expect(mockFlyoutApi.openServiceFlyout).not.toHaveBeenCalled();
    });
  });

  describe('generic entity id handling', () => {
    it.each([
      [
        'both ids',
        { entityId: 'e-1', entityDocId: 'doc-1' },
        { entityId: 'e-1', entityDocId: 'doc-1' },
      ],
      ['only entityDocId', { entityDocId: 'doc-1' }, { entityDocId: 'doc-1' }],
      ['only entityId', { entityId: 'e-1' }, { entityId: 'e-1' }],
    ])('opens the root flyout with %s', (_, ids, expected) => {
      renderRestore(buildUrl([{ kind: 'genericEntity', scopeId: 's', ...ids }]));
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openGenericEntityFlyout).toHaveBeenCalledWith({
        scopeId: 's',
        ...expected,
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });

    it.each([
      [
        'both ids',
        { entityId: 'e-1', entityDocId: 'doc-1' },
        { entityId: 'e-1', entityDocId: 'doc-1' },
      ],
      ['only entityDocId', { entityDocId: 'doc-1' }, { entityDocId: 'doc-1' }],
      ['only entityId', { entityId: 'e-1' }, { entityId: 'e-1' }],
    ])('opens the child flyout with %s', (_, ids, expected) => {
      renderRestore(
        buildUrl([
          { kind: 'rule', ruleId: 'r-1' },
          { kind: 'genericEntity', scopeId: 's', ...ids },
        ])
      );
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openGenericEntityFlyoutAsChild).toHaveBeenCalledWith({
        scopeId: 's',
        ...expected,
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });

    it('opens nothing for a generic entity descriptor without any id (root or child)', () => {
      renderRestore(
        buildUrl([
          { kind: 'genericEntity', scopeId: 's' },
          { kind: 'genericEntity', scopeId: 's' },
        ])
      );
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openGenericEntityFlyout).not.toHaveBeenCalled();
      expect(mockFlyoutApi.openGenericEntityFlyoutAsChild).not.toHaveBeenCalled();
    });
  });

  describe('child variants', () => {
    const root = { kind: 'rule' as const, ruleId: 'root-rule' };
    const restore = (child: FlyoutV2UrlParamValue[number]) => {
      renderRestore(buildUrl([root, child]));
      act(() => {
        jest.runAllTimers();
      });
    };

    it('opens documentFromPattern as a main flyout (no AsChild variant exists)', () => {
      restore({ kind: 'documentFromPattern', documentId: 'doc-1', indexName: 'logs-*' });
      expect(mockFlyoutApi.openDocumentFlyoutFromPattern).toHaveBeenCalledWith({
        documentId: 'doc-1',
        indexName: 'logs-*',
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });

    it('opens a network child', () => {
      restore({ kind: 'network', ip: '1.1.1.1', flowTarget: 'source' });
      expect(mockFlyoutApi.openNetworkFlyoutAsChild).toHaveBeenCalledWith({
        ip: '1.1.1.1',
        flowTarget: 'source',
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
      expect(mockFlyoutApi.openNetworkFlyout).not.toHaveBeenCalled();
    });

    it('opens a rule child', () => {
      restore({ kind: 'rule', ruleId: 'child-rule' });
      expect(mockFlyoutApi.openRuleFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ ruleId: 'root-rule' })
      );
      expect(mockFlyoutApi.openRuleFlyoutAsChild).toHaveBeenCalledWith({
        ruleId: 'child-rule',
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });

    it('opens a CSP misconfiguration child', () => {
      restore({ kind: 'cspMisconfiguration', resourceId: 'res-1', ruleId: 'csp-rule' });
      expect(mockFlyoutApi.openMisconfigurationFindingAsChild).toHaveBeenCalledWith({
        resourceId: 'res-1',
        ruleId: 'csp-rule',
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });

    it('opens a CSP vulnerability child', () => {
      restore({
        kind: 'cspVulnerability',
        vulnerabilityId: 'CVE-1',
        resourceId: 'res-1',
        packageName: 'pkg',
        packageVersion: '1.0.0',
        eventId: 'evt-1',
      });
      expect(mockFlyoutApi.openVulnerabilityFindingAsChild).toHaveBeenCalledWith({
        vulnerabilityId: 'CVE-1',
        resourceId: 'res-1',
        packageName: 'pkg',
        packageVersion: '1.0.0',
        eventId: 'evt-1',
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });

    it('opens an IOC child once the indicator is fetched', () => {
      withHit({
        id: 'ioc-1',
        raw: { _id: 'ioc-1', _index: 'ti-*', fields: {} },
        flattened: {},
      });
      restore({ kind: 'ioc', indicatorId: 'ioc-1', indicatorIndex: 'ti-*' });
      expect(mockFlyoutApi.openIocFlyoutAsChild).toHaveBeenCalledWith({
        indicator: { _id: 'ioc-1', _index: 'ti-*', fields: {} },
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });

    it('skips the IOC child (but still opens the root) when the indicator cannot be fetched', () => {
      noHit();
      restore({ kind: 'ioc', indicatorId: 'ioc-1', indicatorIndex: 'ti-*' });
      expect(mockFlyoutApi.openRuleFlyout).toHaveBeenCalledTimes(1);
      expect(mockFlyoutApi.openIocFlyoutAsChild).not.toHaveBeenCalled();
    });

    it('falls back to the start opener for tool kinds restored as a child', () => {
      restore({
        kind: 'entityEntraInsights',
        value: 'bob',
        managedUserId: 'm-1',
        managedUserIndex: 'idx',
      });
      expect(mockFlyoutApi.openEntityEntraInsights).toHaveBeenCalledWith({
        managedUser: { _id: 'm-1', _index: 'idx' },
        value: 'bob',
        origin: FLYOUT_ORIGIN.URL_RESTORE,
      });
    });
  });

  describe('tool header "show entity" callback', () => {
    const restoreAlertsInsights = (entityType: string, entityId?: string) => {
      renderRestore(
        buildUrl([
          {
            kind: 'entityAlertsInsights',
            entityType,
            value: 'name-1',
            ...(entityId ? { entityId } : {}),
            scopeId: 'scope-1',
          },
        ])
      );
      act(() => {
        jest.runAllTimers();
      });
      const { onShowEntity } = mockFlyoutApi.openEntityAlertsInsights.mock.calls[0][0];
      act(() => {
        onShowEntity?.();
      });
    };

    it('reopens a service flyout for a service-scoped tool', () => {
      restoreAlertsInsights('service', 'service:name-1');
      expect(mockFlyoutApi.openServiceFlyoutAsChild).toHaveBeenCalledWith({
        serviceName: 'name-1',
        entityId: 'service:name-1',
        scopeId: 'scope-1',
        mode: undefined,
        title: 'name-1',
      });
    });

    it('reopens a generic entity flyout when the entity id is known', () => {
      restoreAlertsInsights('generic', 'generic:name-1');
      expect(mockFlyoutApi.openGenericEntityFlyoutAsChild).toHaveBeenCalledWith({
        scopeId: 'scope-1',
        entityId: 'generic:name-1',
        title: 'name-1',
      });
    });

    it('does nothing for a generic entity without an entity id', () => {
      restoreAlertsInsights('generic');
      expect(mockFlyoutApi.openGenericEntityFlyoutAsChild).not.toHaveBeenCalled();
      expect(mockFlyoutApi.openHostFlyoutAsChild).not.toHaveBeenCalled();
      expect(mockFlyoutApi.openUserFlyoutAsChild).not.toHaveBeenCalled();
      expect(mockFlyoutApi.openServiceFlyoutAsChild).not.toHaveBeenCalled();
    });

    it('defaults the generic entity scope to an empty string when the tool has none', () => {
      renderRestore(
        buildUrl([
          {
            kind: 'entityMisconfigurationInsights',
            entityType: 'generic',
            value: 'name-1',
            entityId: 'generic:name-1',
          },
        ])
      );
      act(() => {
        jest.runAllTimers();
      });
      const { onShowEntity } = mockFlyoutApi.openEntityMisconfigurationInsights.mock.calls[0][0];
      act(() => {
        onShowEntity?.();
      });
      expect(mockFlyoutApi.openGenericEntityFlyoutAsChild).toHaveBeenCalledWith({
        scopeId: '',
        entityId: 'generic:name-1',
        title: 'name-1',
      });
    });
  });

  describe('rule preview documents', () => {
    const previewIndex = '.preview.alerts-security.alerts-default';

    it('does not restore a chain that only contains a rule preview document', () => {
      renderRestore(buildUrl([{ kind: 'document', documentId: 'doc-1', indexName: previewIndex }]));
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
    });

    it('drops the rule preview entry and restores the rest of the chain as the root', () => {
      renderRestore(
        buildUrl([
          { kind: 'document', documentId: 'doc-1', indexName: previewIndex },
          { kind: 'host', hostName: 'web-01' },
        ])
      );
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openDocumentFlyoutFromIndex).not.toHaveBeenCalled();
      expect(mockFlyoutApi.openHostFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ hostName: 'web-01' })
      );
      expect(mockFlyoutApi.openHostFlyoutAsChild).not.toHaveBeenCalled();
    });
  });

  describe('same-app history navigation', () => {
    it('keeps unrelated query params when stripping a malformed param', () => {
      const { history } = renderRestore(`/?foo=bar&${FLYOUT_V2_URL_PARAM}=!!!invalid`);
      expect(history.location.search).toBe('?foo=bar');
    });

    it('ignores a malformed flyoutV2 param pushed after mount', () => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(`/?${FLYOUT_V2_URL_PARAM}=!!!invalid`);
      });
      act(() => {
        jest.runAllTimers();
      });
      expect(Object.values(mockFlyoutApi).some((fn) => (fn as jest.Mock).mock.calls.length)).toBe(
        false
      );
    });

    it('opens both the root and the child of a navigated chain, without the restore origin', () => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(
          buildUrl([
            { kind: 'rule', ruleId: 'r-1' },
            { kind: 'document', documentId: 'doc-1', indexName: 'logs-*' },
          ])
        );
      });
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openRuleFlyout).toHaveBeenCalledWith({ ruleId: 'r-1' });
      expect(mockFlyoutApi.openDocumentFlyoutFromIndexAsChild).toHaveBeenCalledWith({
        documentId: 'doc-1',
        indexName: 'logs-*',
      });
    });

    it('only opens the latest chain when the URL changes twice before the deferred open', () => {
      const { history } = renderRestore('/');
      act(() => {
        history.push(buildUrl([{ kind: 'rule', ruleId: 'r-1' }]));
        history.push(buildUrl([{ kind: 'rule', ruleId: 'r-2' }]));
      });
      act(() => {
        jest.runAllTimers();
      });
      expect(mockFlyoutApi.openRuleFlyout).toHaveBeenCalledTimes(1);
      expect(mockFlyoutApi.openRuleFlyout).toHaveBeenCalledWith({ ruleId: 'r-2' });
    });

    it('cancels a pending open and stops listening on unmount', () => {
      const history = createMemoryHistory({ initialEntries: ['/'] });
      const wrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
        React.createElement(Router, { history }, children as React.ReactElement);
      const { unmount } = renderHook(() => useFlyoutV2RestoreFromUrl(FLYOUT_V2_URL_PARAM), {
        wrapper,
      });

      act(() => {
        history.push(buildUrl([{ kind: 'rule', ruleId: 'r-1' }]));
      });
      unmount();
      act(() => {
        history.push(buildUrl([{ kind: 'rule', ruleId: 'r-2' }]));
        jest.runAllTimers();
      });

      expect(mockFlyoutApi.openRuleFlyout).not.toHaveBeenCalled();
    });
  });
});
