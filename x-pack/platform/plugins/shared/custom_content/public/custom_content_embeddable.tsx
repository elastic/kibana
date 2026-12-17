/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import {
  ADD_TO_CHAT_ACTION_ID,
  type DefaultEmbeddableApi,
  type EmbeddablePublicDefinition,
} from '@kbn/embeddable-plugin/public';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import type { HasInspectorAdapters } from '@kbn/inspector-plugin/public';
import type {
  EmbeddableApiContext,
  FetchContext,
  HasTypeDisplayName,
  HasEditCapabilities,
  PublishesDataSources,
  PublishesDataLoading,
  PublishesEsql,
  PublishesWritableTimeRange,
  ViewMode,
} from '@kbn/presentation-publishing';
import {
  initializeTitleManager,
  titleComparators,
  initializeTimeRangeManager,
  timeRangeComparators,
  initializeStateApi,
  useBatchedPublishingSubjects,
  apiPublishesPauseFetch,
  apiPublishesTimeRange,
  apiIsPresentationContainer,
  fetch$,
  getViewModeSubject,
} from '@kbn/presentation-publishing';
import { openLazyFlyout, tracksOverlays } from '@kbn/presentation-util';
import type { ActionExecutionContext } from '@kbn/ui-actions-plugin/public';
import { i18n } from '@kbn/i18n';
import type { AggregateQuery, Filter, Query, TimeRange, ProjectRouting } from '@kbn/es-query';
import type { ESQLControlVariable } from '@kbn/esql-types';
import React, { useCallback, useEffect, useState } from 'react';
import {
  BehaviorSubject,
  catchError,
  combineLatest,
  distinctUntilChanged,
  EMPTY,
  filter,
  finalize,
  firstValueFrom,
  from,
  map,
  merge,
  of,
  skip,
  switchMap,
} from 'rxjs';
import {
  isExecutionTerminalEvent,
  isToolCallEvent,
  isToolUiEvent,
  type ToolUiEvent,
} from '@kbn/agent-builder-common';
import type { BrowserChatEvent } from '@kbn/agent-builder-browser';
import type { PublishesDiscoverParams } from '@kbn/discover-utils';
import {
  CUSTOM_CONTENT_EMBEDDABLE_TYPE,
  CUSTOM_CONTENT_GENERATE_DASHBOARD_TOOL_ID,
  CUSTOM_CONTENT_UPDATE_PANEL_TOOL_ID,
  toEsqlQueryState,
} from '@kbn/custom-content-common';
import {
  CustomContentComponent,
  type CustomContentInteraction,
  type CustomContentRendererServices,
} from '@kbn/custom-content-renderer';
import { EsqlSource } from '@kbn/data-source';
import type { FilterableSource } from '@kbn/data-source';
import { getSourceCommandQueryFromESQLQuery } from '@kbn/esql-utils';
import { getEsqlDiscoverParams } from '@kbn/esql-controls-utils';
import { css } from '@emotion/react';
import { compact, uniqBy } from 'lodash';
import { runInteraction } from './run_interaction';
import { getServices } from './services';
import { readContextQueries } from '../common/panel_context_queries';
import { getTelemetry } from './telemetry';
import { MAX_PREVIEW_HEIGHT } from '../common/panel_context_attachment';
import {
  CUSTOM_CONTENT_UPDATED_UI_EVENT,
  type CustomContentUpdatedUiEventData,
} from '../common/ui_events';
import {
  buildCustomContentContextAttachment,
  type CustomContentFetchContext,
} from './utils/chat_integration';
import { registerPanelPreviewHandler } from './utils/panel_preview_registry';
import type { CustomContentEmbeddableState } from '../server';

/** The range a panel shows: the dashboard's time slice when one is set, as the other panels do. */
const toPanelTimeRange = ({
  timeRange,
  timeslice,
}: Pick<FetchContext, 'timeRange' | 'timeslice'>): TimeRange | undefined =>
  timeslice
    ? {
        from: new Date(timeslice[0]).toISOString(),
        to: new Date(timeslice[1]).toISOString(),
        mode: 'absolute',
      }
    : timeRange;

/** The dataset that each query reads, by query. */
const resolveEsqlSources = async (
  queries: readonly string[],
  http: HttpStart,
  projectRouting: string | undefined
): Promise<ReadonlyMap<string, FilterableSource>> => {
  const sources = await Promise.all(
    queries.map(async (query): Promise<[string, FilterableSource] | undefined> => {
      // One query that cannot be resolved must not hide the sources of the others, or end the
      // subscription.
      try {
        // A query without a source command (e.g. `ROW`) reads no dataset, so there is nothing to publish.
        if (!getSourceCommandQueryFromESQLQuery(query)) return undefined;
        const source = await EsqlSource.forDataset({ query, http, projectRouting });
        return [query, await source.toFilterableSource(http)];
      } catch {
        return undefined;
      }
    })
  );
  return new Map(compact(sources));
};

const isToolCallForPanel = (event: BrowserChatEvent, panelId: string): boolean => {
  if (!isToolCallEvent(event)) return false;
  const { tool_id: toolId, params } = event.data;
  if (toolId === CUSTOM_CONTENT_UPDATE_PANEL_TOOL_ID) return params.embeddable_id === panelId;
  if (toolId !== CUSTOM_CONTENT_GENERATE_DASHBOARD_TOOL_ID || !Array.isArray(params.panels))
    return false;
  return params.panels.some(
    (panel: unknown) =>
      typeof panel === 'object' && panel !== null && 'id' in panel && panel.id === panelId
  );
};

const EMPTY_PANEL_ADD_TO_CHAT_PATHWAY = 'custom_content_empty_panel';

const getAddToChatContext = (
  embeddable: EmbeddableApiContext['embeddable'],
  pathway?: string
): ActionExecutionContext<EmbeddableApiContext & { pathway?: string }> => ({
  embeddable,
  pathway,
  trigger: { id: ADD_TO_CHAT_ACTION_ID },
});

const isCustomContentUpdatedUiEvent = (
  event: BrowserChatEvent
): event is ToolUiEvent<typeof CUSTOM_CONTENT_UPDATED_UI_EVENT, CustomContentUpdatedUiEventData> =>
  isToolUiEvent(event, CUSTOM_CONTENT_UPDATED_UI_EVENT);

const panelMeasureCss = css({
  display: 'flex',
  flexDirection: 'column',
  flex: '1 1 100%',
  minHeight: 0,
});

export type CustomContentApi = DefaultEmbeddableApi<CustomContentEmbeddableState> &
  HasTypeDisplayName &
  HasEditCapabilities &
  PublishesDataSources &
  PublishesDataLoading &
  PublishesEsql &
  PublishesWritableTimeRange &
  HasInspectorAdapters &
  PublishesDiscoverParams;

export const customContentEmbeddableFactory: EmbeddablePublicDefinition<
  CustomContentEmbeddableState,
  CustomContentApi
> = {
  type: CUSTOM_CONTENT_EMBEDDABLE_TYPE,
  buildEmbeddable: async ({ initialState, finalizeApi, parentApi, uuid }) => {
    const { core, search, nowProvider, agentBuilder, uiActions, filterManager } = getServices();
    const rendererServices: CustomContentRendererServices = {
      http: core.http,
      search,
      getNow: () => nowProvider.get(),
    };
    // The panel's own container is outside the sandboxed iframe, so its height is readable.
    // Captured when the panel is sent to chat so the preview there starts at the size the
    // user was actually looking at.
    const panelElement: { current: HTMLDivElement | null } = { current: null };
    const currentFetchContext = (): CustomContentFetchContext => ({
      timeRange: effectiveTimeRange$.getValue(),
      esqlVariables: esqlVariables$.getValue(),
      filters: filters$.getValue(),
      query: query$.getValue(),
      isApproximate: isApproximate$.getValue(),
      projectRouting: projectRouting$.getValue(),
    });
    const measurePanelHeight = () => {
      const measured = panelElement.current?.getBoundingClientRect().height;
      return measured ? Math.min(MAX_PREVIEW_HEIGHT, Math.round(measured)) : undefined;
    };
    const titleManager = initializeTitleManager(initialState);
    const timeRangeManager = initializeTimeRangeManager(initialState);
    let isRetained = false;
    // The other queries extend the first, so a panel with no first query, or an empty one, has none.
    const keepIfMainQuery = (queries: readonly string[]): string[] =>
      queries[0] ? [...queries] : [];
    // The panel's queries, the first of which is `rows` in its template.
    const esqlQueries$ = new BehaviorSubject<string[]>(
      keepIfMainQuery(initialState.esql_query ?? [])
    );
    // Sets the queries only when they change, so an update that leaves them as they are neither fires
    // a state change nor hands subscribers a new list.
    const setEsqlQueries = (queries: readonly string[]) => {
      const next = keepIfMainQuery(queries);
      const current = esqlQueries$.getValue();
      const isSame =
        current.length === next.length && current.every((query, index) => query === next[index]);
      if (!isSame) esqlQueries$.next(next);
    };
    const template$ = new BehaviorSubject<string | undefined>(initialState.template);
    const requestAdapter = new RequestAdapter();
    const previewHtml$ = new BehaviorSubject<string | null>(null);
    const isGenerating$ = new BehaviorSubject<boolean>(false);
    const createChatGeneratingCallbacks = () => {
      let hasSubmitted = false;
      return {
        onSubmit: () => {
          if (hasSubmitted) return;
          hasSubmitted = true;
          isGenerating$.next(true);
        },
        onClose: () => {
          if (isGenerating$.getValue()) isGenerating$.next(false);
        },
      };
    };
    const esql$ = new BehaviorSubject<AggregateQuery[]>([]);
    // Discover opens one query, so, as Lens does for charts with several data layers, a panel with
    // several queries is not offered it.
    const canOpenInDiscover$ = new BehaviorSubject<boolean>(false);
    const approximationApplied$ = new BehaviorSubject<boolean | undefined>(undefined);
    const isApproximate$ = new BehaviorSubject<boolean>(false);
    const projectRouting$ = new BehaviorSubject<ProjectRouting | undefined>(undefined);
    const searchSessionId$ = new BehaviorSubject<string | undefined>(undefined);
    const query$ = new BehaviorSubject<Query | AggregateQuery | undefined>(undefined);
    const filters$ = new BehaviorSubject<Filter[] | undefined>(undefined);
    const esqlVariables$ = new BehaviorSubject<ESQLControlVariable[] | undefined>(undefined);
    const isFetchContextReady$ = new BehaviorSubject<boolean>(false);
    // The chat gets the panel's controls and filters, which the dashboard publishes only once loaded.
    const whenFetchContextReady = () => firstValueFrom(isFetchContextReady$.pipe(filter(Boolean)));
    // The range the panel actually renders with: fetch$ resolves the panel's own override over the
    // dashboard's. Seeded from the parent for the first render.
    const effectiveTimeRange$ = new BehaviorSubject<TimeRange | undefined>(
      timeRangeManager.api.timeRange$.getValue() ??
        (apiPublishesTimeRange(parentApi)
          ? (parentApi.timeRange$.getValue() ?? undefined)
          : undefined)
    );
    const dataSources$ = new BehaviorSubject<FilterableSource[] | undefined>(undefined);
    // What a click on a column filters on depends on the query that returned the column.
    const querySources$ = new BehaviorSubject<ReadonlyMap<string, FilterableSource> | undefined>(
      undefined
    );
    // Starts true so the panel is not reported as render-complete before its first fetch resolves;
    // screenshotting would otherwise capture an empty panel.
    const dataLoading$ = new BehaviorSubject<boolean | undefined>(true);
    const isComponentLoading$ = new BehaviorSubject<boolean>(true);
    const reloadCount$ = new BehaviorSubject<number>(0);

    const serializeState = (): CustomContentEmbeddableState => ({
      ...titleManager.getLatestState(),
      ...timeRangeManager.getLatestState(),
      esql_query: toEsqlQueryState(esqlQueries$.getValue()),
      template: template$.getValue(),
    });

    const applyAttachmentData = (
      data: Parameters<typeof readContextQueries>[0] & {
        panel_template: string;
      }
    ) => {
      template$.next(data.panel_template);
      setEsqlQueries(readContextQueries(data));
    };

    const stateApi = initializeStateApi<CustomContentEmbeddableState>({
      uuid,
      parentApi,
      serializeState,
      anyStateChange$: merge(
        titleManager.anyStateChange$,
        timeRangeManager.anyStateChange$,
        esqlQueries$.pipe(
          skip(1),
          map(() => undefined)
        ),
        template$.pipe(
          skip(1),
          map(() => undefined)
        )
      ),
      getComparators: () => ({
        ...titleComparators,
        ...timeRangeComparators,
        esql_query: 'deepEquality',
        template: 'referenceEquality',
      }),
      applySerializedState: (lastSaved) => {
        titleManager.reinitializeState(lastSaved ?? {});
        timeRangeManager.reinitializeState(lastSaved ?? {});
        setEsqlQueries(lastSaved?.esql_query ?? []);
        template$.next(lastSaved?.template);
      },
    });

    const api = finalizeApi({
      ...stateApi,
      ...titleManager.api,
      ...timeRangeManager.api,
      serializeState,
      esql$,
      approximationApplied$,
      dataSources$,
      dataLoading$,
      canOpenInDiscover$,
      getDiscoverParams: async () => {
        const [esql, ...otherQueries] = esqlQueries$.getValue();
        if (!esql || otherQueries.length) return;
        const { filters, query, timeRange, isApproximate } = currentFetchContext();
        return {
          ...(await getEsqlDiscoverParams({ esql, query, filters, parentApi })),
          timeRange,
          esqlApproximation: Boolean(isApproximate),
        };
      },
      // A static panel makes no request, so it offers no Inspect entry.
      getInspectorAdapters: () =>
        esqlQueries$.getValue().length ? { requests: requestAdapter } : undefined,
      getTypeDisplayName: () =>
        i18n.translate('xpack.customContent.embeddable.typeDisplayName', {
          defaultMessage: 'Custom panel',
        }),
      onEdit: async ({ isNewPanel = false, returnFocus } = {}) => {
        getTelemetry().trackEditFlyoutOpened({
          isNewPanel,
          hasTemplate: Boolean(template$.getValue()?.trim()),
          hasEsqlQuery: esqlQueries$.getValue().length > 0,
          esqlQueryCount: esqlQueries$.getValue().length,
        });
        let hasSaved = false;
        const flyoutRef = openLazyFlyout({
          core,
          parentApi,
          returnFocus,
          loadContent: async ({ closeFlyout, ariaLabelledBy }) => {
            const { EditCustomContentFlyout } =
              await import('./components/edit_custom_content_flyout');

            const handleSave = (newEsqlQueries: string[], newTemplate: string | undefined) => {
              hasSaved = true;
              setEsqlQueries(newEsqlQueries);
              template$.next(newTemplate);
              closeFlyout();
            };

            const handleClose = () => {
              closeFlyout();
            };

            const handleGenerateWithChatFromFlyout = async (
              draftTemplate: string,
              newEsqlQueries: string[]
            ) => {
              if (!agentBuilder) return;
              hasSaved = true;
              closeFlyout();
              await whenFetchContextReady();
              agentBuilder.openChat({
                newConversation: true,
                ...createChatGeneratingCallbacks(),
                attachments: [
                  buildCustomContentContextAttachment({
                    template: draftTemplate,
                    esqlQueries: newEsqlQueries,
                    embeddableId: uuid,
                    panelTitle: titleManager.api.title$.getValue() ?? undefined,
                    panelHeight: measurePanelHeight(),
                    fetchContext: currentFetchContext(),
                  }),
                ],
              });
            };

            function FlyoutWithReactiveState() {
              const [timeRange, setTimeRange] = useState(effectiveTimeRange$.getValue());
              const [isApproximate, setIsApproximate] = useState(isApproximate$.getValue());
              const [projectRouting, setProjectRouting] = useState(projectRouting$.getValue());
              const [query, setQuery] = useState(query$.getValue());
              const [filters, setFilters] = useState(filters$.getValue());
              const [esqlVariablesFlyout, setEsqlVariablesFlyout] = useState(
                esqlVariables$.getValue()
              );

              useEffect(() => {
                const subs = [
                  effectiveTimeRange$.subscribe(setTimeRange),
                  isApproximate$.subscribe(setIsApproximate),
                  projectRouting$.subscribe(setProjectRouting),
                  query$.subscribe(setQuery),
                  filters$.subscribe(setFilters),
                  esqlVariables$.subscribe(setEsqlVariablesFlyout),
                ];
                return () => subs.forEach((s) => s.unsubscribe());
              }, []);

              return (
                <EditCustomContentFlyout
                  esqlQueries={esqlQueries$.getValue()}
                  template={template$.getValue()}
                  timeRange={timeRange}
                  isApproximate={isApproximate}
                  projectRouting={projectRouting}
                  query={query}
                  filters={filters}
                  esqlVariables={esqlVariablesFlyout}
                  isNewPanel={isNewPanel}
                  ariaLabelledBy={ariaLabelledBy}
                  onSave={handleSave}
                  onClose={handleClose}
                  onRunPreview={(html) => previewHtml$.next(html)}
                  onGenerateWithChat={handleGenerateWithChatFromFlyout}
                />
              );
            }

            return <FlyoutWithReactiveState />;
          },
          flyoutProps: {
            focusedPanelId: uuid,
            size: 600,
            minWidth: 320,
          },
        });
        flyoutRef.onClose.then(() => {
          const panelRemoved =
            !hasSaved && !isRetained && isNewPanel && apiIsPresentationContainer(parentApi);
          if (!hasSaved) {
            getTelemetry().trackEditCancelled({
              isNewPanel,
              panelRemoved,
            });
          }
          if (panelRemoved) {
            parentApi.removePanel(uuid);
          }
          isRetained = false;
          previewHtml$.next(null);
        });
      },
      isEditingEnabled: () => true,
    });

    // Lets an ES|QL control find the panels whose queries use its variable, whichever query that is.
    const esqlUsageSubscription = esqlQueries$.subscribe((queries) => {
      esql$.next(queries.map((query) => ({ esql: query })));
      canOpenInDiscover$.next(queries.length === 1);
    });

    // Important for unified search support: KQL bar and filter builder suggestions, and whether the
    // dashboard offers its time picker. Every query counts, since every query is fetched with the
    // dashboard's time range, so a source is published for each one.
    const dataSourcesSubscription = combineLatest([esqlQueries$, projectRouting$])
      .pipe(
        map(([queries, routingValue]) => ({ queries, routingValue })),
        distinctUntilChanged(
          (a, b) => a.routingValue === b.routingValue && a.queries === b.queries
        ),
        switchMap(({ queries, routingValue }) =>
          queries.length === 0
            ? of(new Map<string, FilterableSource>())
            : from(resolveEsqlSources(queries, core.http, routingValue))
        )
      )
      .subscribe((sources) => {
        querySources$.next(sources);
        // One source per dataset, whose identity is the whole dataset (index pattern, project routing
        // and time field), not just the index. Two queries on one index can resolve different time
        // fields, and the one that has a time field is what makes the dashboard offer its time picker.
        const datasets = uniqBy([...sources.values()], 'id');
        dataSources$.next(datasets.length ? datasets : undefined);
      });

    const fetchSubscription = fetch$(api).subscribe((ctx) => {
      isApproximate$.next(ctx.isApproximate);
      projectRouting$.next(ctx.projectRouting);
      searchSessionId$.next(ctx.searchSessionId);
      query$.next(ctx.query);
      filters$.next(ctx.filters);
      esqlVariables$.next(ctx.esqlVariables);
      effectiveTimeRange$.next(toPanelTimeRange(ctx));
      if (ctx.isReload) {
        reloadCount$.next(reloadCount$.getValue() + 1);
      } else {
        previewHtml$.next(null);
      }
      isFetchContextReady$.next(true);
    });

    // An offscreen panel that has never fetched (deferred loading) must not hold up the dashboard's
    // auto-refresh; one waiting for the dashboard's controls, or with a request in flight, is loading.
    const dataLoadingSubscription = combineLatest([
      isComponentLoading$,
      apiPublishesPauseFetch(api) ? api.isFetchPaused$ : of(false),
      isFetchContextReady$,
    ]).subscribe(([isLoading, isPausedOffscreen, isFetchContextReady]) =>
      dataLoading$.next(isLoading && !(isPausedOffscreen && !isFetchContextReady))
    );

    const viewMode$ = getViewModeSubject(api) ?? new BehaviorSubject<ViewMode>('edit');

    return {
      api,
      Component: function CustomContentEmbeddableComponent() {
        const [
          esqlQueries,
          savedTemplate,
          isApproximate,
          projectRouting,
          searchSessionId,
          query,
          filters,
          esqlVariables,
          isFetchContextReady,
          generationVersion,
          previewHtml,
          timeRange,
          isGenerating,
          viewMode,
        ] = useBatchedPublishingSubjects(
          esqlQueries$,
          template$,
          isApproximate$,
          projectRouting$,
          searchSessionId$,
          query$,
          filters$,
          esqlVariables$,
          isFetchContextReady$,
          reloadCount$,
          previewHtml$,
          effectiveTimeRange$,
          isGenerating$,
          viewMode$
        );

        useEffect(() => {
          return () => {
            esqlUsageSubscription.unsubscribe();
            dataSourcesSubscription.unsubscribe();
            fetchSubscription.unsubscribe();
            dataLoadingSubscription.unsubscribe();
          };
        }, []);

        useEffect(() => registerPanelPreviewHandler(uuid, applyAttachmentData), []);

        useEffect(() => {
          if (!agentBuilder) return;

          const sub = agentBuilder.events.ui.activeConversation$
            .pipe(
              distinctUntilChanged((a, b) => a?.id === b?.id),
              switchMap((conversation) =>
                conversation?.id
                  ? agentBuilder.events.getChatEvents$(conversation.id).pipe(
                      catchError(() => {
                        isGenerating$.next(false);
                        return EMPTY;
                      }),
                      finalize(() => {
                        if (isGenerating$.getValue()) isGenerating$.next(false);
                      })
                    )
                  : EMPTY
              )
            )
            .subscribe((event) => {
              if (isExecutionTerminalEvent(event)) {
                if (isGenerating$.getValue()) isGenerating$.next(false);
                return;
              }

              if (isToolCallForPanel(event, uuid)) {
                isGenerating$.next(true);
                return;
              }

              if (!isCustomContentUpdatedUiEvent(event)) return;

              const {
                data: { data },
              } = event.data;
              if (data.embeddable_id !== uuid) return;

              applyAttachmentData(data);
              if (isGenerating$.getValue()) isGenerating$.next(false);
              getTelemetry().trackAgentUpdateApplied({
                hasEsqlQuery: Boolean(data.esql_query),
                esqlQueryCount: esqlQueries$.getValue().length,
                templateSizeBytes: data.panel_template.length,
              });
            });

          return () => sub.unsubscribe();
        }, []);

        // What a click on the panel's content may do is a closed list (see `run_interaction.ts`).
        const handleInteraction = useCallback((interaction: CustomContentInteraction) => {
          runInteraction(interaction, {
            querySources: querySources$.getValue(),
            filterManager,
            uiActions,
            embeddable: api,
          });
        }, []);

        const handleLoadingChange = useCallback((isLoading: boolean) => {
          isComponentLoading$.next(isLoading);
        }, []);

        const setApproximationApplied = useCallback((value: boolean | undefined) => {
          if (approximationApplied$.getValue() !== value) {
            approximationApplied$.next(value);
          }
        }, []);

        const [canGenerateWithChat, setCanGenerateWithChat] = useState(false);
        useEffect(() => {
          if (viewMode !== 'edit' || !uiActions.hasAction(ADD_TO_CHAT_ACTION_ID)) {
            setCanGenerateWithChat(false);
            return;
          }
          let isCurrent = true;
          uiActions
            .getAction(ADD_TO_CHAT_ACTION_ID)
            .then((action) => action.isCompatible(getAddToChatContext(api)))
            .then(
              (isCompatible) => isCurrent && setCanGenerateWithChat(isCompatible),
              () => isCurrent && setCanGenerateWithChat(false)
            );
          return () => {
            isCurrent = false;
          };
        }, [viewMode]);

        const handleGenerateWithChat = useCallback(async () => {
          isRetained = true;
          if (tracksOverlays(parentApi)) parentApi.clearOverlays();
          const action = await uiActions.getAction(ADD_TO_CHAT_ACTION_ID);
          await action.execute(getAddToChatContext(api, EMPTY_PANEL_ADD_TO_CHAT_PATHWAY));
        }, []);

        return (
          <div
            ref={(element) => {
              panelElement.current = element;
            }}
            css={panelMeasureCss}
          >
            <CustomContentComponent
              services={rendererServices}
              embeddableId={uuid}
              esqlQueries={esqlQueries}
              timeRange={timeRange}
              generationVersion={generationVersion}
              savedTemplate={savedTemplate}
              isApproximate={isApproximate}
              projectRouting={projectRouting}
              searchSessionId={searchSessionId}
              query={query}
              filters={filters}
              esqlVariables={esqlVariables}
              isFetchContextReady={isFetchContextReady}
              previewHtml={previewHtml}
              isAiAvailable={canGenerateWithChat}
              isGenerating={isGenerating}
              isInteractive={viewMode !== 'non-interactive'}
              minHeight={0}
              requestAdapter={requestAdapter}
              onInteraction={handleInteraction}
              onLoadingChange={handleLoadingChange}
              setApproximationApplied={setApproximationApplied}
              onGenerateWithChat={handleGenerateWithChat}
            />
          </div>
        );
      },
    };
  },
};
