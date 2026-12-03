/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { memo, useCallback, useMemo, useState, useEffect } from 'react';
import type { EventEmitter } from 'events';
import type { AppMountParameters, OverlayRef } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { DataView } from '@kbn/data-views-plugin/public';
import { switchMap } from 'rxjs';
import type { InjectedIntl } from '@kbn/i18n-react';
import { injectI18n } from '@kbn/i18n-react';
import { AppHeader, type AppHeaderBadge } from '@kbn/app-header';
import { VISUALIZE_APP_NAME } from '@kbn/visualizations-common';
import type { EmbeddableEditorBreadcrumb } from '@kbn/embeddable-plugin/public';
import type {
  VisualizeServices,
  VisualizeAppState,
  VisualizeAppStateContainer,
  VisualizeEditorVisInstance,
} from '../types';
import { getReadOnlyBadge, getTopNavConfig, isFallbackDataView } from '../utils';

const LOCAL_STORAGE_EDIT_IN_LENS_BADGE = 'EDIT_IN_LENS_BADGE_VISIBLE';

interface VisualizeTopNavProps {
  currentAppState: VisualizeAppState;
  isChromeVisible?: boolean;
  isEmbeddableRendered: boolean;
  hasUnsavedChanges: boolean;
  setHasUnsavedChanges: (value: boolean) => void;
  hasUnappliedChanges: boolean;
  originatingApp?: string;
  originatingPath?: string;
  incomingBreadcrumbs?: EmbeddableEditorBreadcrumb[];
  visInstance: VisualizeEditorVisInstance;
  setOriginatingApp?: (originatingApp: string | undefined) => void;
  stateContainer: VisualizeAppStateContainer;
  visualizationIdFromUrl?: string;
  embeddableId?: string;
  onAppLeave: AppMountParameters['onAppLeave'];
  eventEmitter?: EventEmitter;
}

const TopNav = ({
  currentAppState,
  isChromeVisible,
  hasUnsavedChanges,
  setHasUnsavedChanges,
  hasUnappliedChanges,
  originatingApp,
  setOriginatingApp,
  originatingPath,
  incomingBreadcrumbs,
  visInstance,
  stateContainer,
  visualizationIdFromUrl,
  embeddableId,
  isEmbeddableRendered,
  onAppLeave,
  eventEmitter,
}: VisualizeTopNavProps & { intl: InjectedIntl }) => {
  const { services } = useKibana<VisualizeServices>();
  const { TopNavMenu } = services.navigation.ui;
  const { visualizeCapabilities } = services;
  const {
    embeddableHandler,
    vis,
    savedVis: { managed },
  } = visInstance;
  const [inspectorSession, setInspectorSession] = useState<OverlayRef>();
  const [navigateToLens, setNavigateToLens] = useState(false);
  const [displayEditInLensItem, setDisplayEditInLensItem] = useState(false);
  // If the user has clicked the edit in lens button, we want to hide the badge.
  // The information is stored in local storage to persist across reloads.
  const [hideTryInLensBadge, setHideTryInLensBadge] = useLocalStorage(
    LOCAL_STORAGE_EDIT_IN_LENS_BADGE,
    false
  );
  const hideLensBadge = useCallback(() => {
    setHideTryInLensBadge(true);
  }, [setHideTryInLensBadge]);

  // AppMenu is React.memo'd and lazy. A disableButton() snapshot from first
  // paint stays disabled after adapters exist unless the menu identity changes.
  const [inspectorAvailable, setInspectorAvailable] = useState(false);
  useEffect(() => {
    const update = () => {
      const next = Boolean(embeddableHandler.hasInspector?.());
      setInspectorAvailable((current) => (current === next ? current : next));
    };
    update();
    const subscription = embeddableHandler.getOutput$().subscribe(update);
    return () => subscription.unsubscribe();
  }, [embeddableHandler, isEmbeddableRendered]);

  const openInspector = useCallback(() => {
    const session = embeddableHandler.openInspector();
    setInspectorSession(session);
  }, [embeddableHandler]);

  const doReload = useCallback(async () => {
    // start a new session to make sure all data is up to date
    services.data.search.session.start();

    // embeddable handler is subscribed to session service and will refresh
  }, [services.data.search.session]);

  const handleRefresh = useCallback(
    (_payload: any, isUpdate?: boolean) => {
      if (isUpdate === false) {
        doReload();
      }
    },
    [doReload]
  );

  useEffect(() => {
    const subscription = embeddableHandler
      .getExpressionVariables$()
      .subscribe((expressionVariables) => {
        setDisplayEditInLensItem(
          Boolean(vis.type.navigateToLens && expressionVariables?.canNavigateToLens)
        );
      });
    return () => {
      subscription.unsubscribe();
    };
  }, [embeddableHandler, vis]);

  const headerActions = useMemo(() => {
    return getTopNavConfig(
      {
        hasUnsavedChanges,
        setHasUnsavedChanges,
        hasUnappliedChanges,
        openInspector,
        originatingApp,
        setOriginatingApp,
        originatingPath,
        incomingBreadcrumbs,
        visInstance,
        stateContainer,
        visualizationIdFromUrl,
        stateTransfer: services.stateTransferService,
        embeddableId,
        displayEditInLensItem,
        hideLensBadge,
        setNavigateToLens,
        showBadge: !hideTryInLensBadge && displayEditInLensItem,
        eventEmitter,
        inspectorAvailable,
      },
      services
    );
  }, [
    hasUnsavedChanges,
    setHasUnsavedChanges,
    hasUnappliedChanges,
    openInspector,
    originatingApp,
    setOriginatingApp,
    originatingPath,
    incomingBreadcrumbs,
    visInstance,
    stateContainer,
    visualizationIdFromUrl,
    services,
    embeddableId,
    displayEditInLensItem,
    hideLensBadge,
    hideTryInLensBadge,
    eventEmitter,
    inspectorAvailable,
  ]);
  const [indexPatterns, setIndexPatterns] = useState<DataView[]>([]);
  const showDatePicker = () => {
    // tsvb loads without an indexPattern initially (TODO investigate).
    // hide timefilter only if timeFieldName is explicitly undefined.
    const hasTimeField = vis.data.indexPattern ? !!vis.data.indexPattern.timeFieldName : true;
    return vis.type.options.showTimePicker && hasTimeField;
  };
  const showFilterBar = vis.type.options.showFilterBar;
  const showQueryInput = vis.type.requiresSearch && vis.type.options.showQueryInput;

  useEffect(() => {
    return () => {
      if (inspectorSession) {
        // Close the inspector if this scope is destroyed (e.g. because the user navigates away).
        inspectorSession.close();
      }
    };
  }, [inspectorSession]);

  useEffect(() => {
    onAppLeave((actions) => {
      // Confirm when the user has made any changes to an existing visualizations
      // or when the user has configured something without saving
      // the warning won't appear if you navigate from the Viz editor to Lens
      if (
        originatingApp &&
        (hasUnappliedChanges || hasUnsavedChanges) &&
        !services.stateTransferService.isTransferInProgress &&
        !navigateToLens
      ) {
        return actions.confirm(
          i18n.translate('visualizations.confirmModal.confirmTextDescription', {
            defaultMessage: 'Leave Visualize editor with unsaved changes?',
          }),
          i18n.translate('visualizations.confirmModal.title', {
            defaultMessage: 'Unsaved changes',
          })
        );
      }
      return actions.default();
    });
    return () => {
      // reset on app leave handler so leaving from the listing page doesn't trigger a confirmation
      onAppLeave((actions) => actions.default());
    };
  }, [
    onAppLeave,
    originatingApp,
    hasUnsavedChanges,
    hasUnappliedChanges,
    visualizeCapabilities.save,
    services.stateTransferService.isTransferInProgress,
    navigateToLens,
  ]);

  useEffect(() => {
    const asyncSetIndexPattern = async () => {
      let indexes: DataView[] | undefined;

      if (vis.data.indexPattern) {
        indexes = [vis.data.indexPattern];
      } else if (vis.type.getUsedIndexPattern) {
        indexes = await vis.type.getUsedIndexPattern(vis.params);
      }
      if (!indexes || !indexes.length) {
        // the fallback only feeds the filter editor's fields, so render without it on failure
        const defaultIndex = await services.dataViews.getDefaultDataView().catch(() => null);
        if (defaultIndex) {
          indexes = [defaultIndex];
        }
      }
      if (indexes) {
        setIndexPatterns(indexes);
      }
    };

    asyncSetIndexPattern();
  }, [services.dataViews, vis.data.indexPattern, vis.params, vis.type]);

  /** Synchronizing dataView with state **/
  useEffect(() => {
    const stateContainerSubscription = stateContainer.state$
      .pipe(
        switchMap(async ({ dataView }) => {
          if (
            dataView &&
            visInstance.vis.data.indexPattern &&
            dataView !== visInstance.vis.data.indexPattern.id
          ) {
            const dataViewFromState = await services.dataViews.get(dataView);

            if (dataViewFromState) {
              setIndexPatterns([dataViewFromState]);
            }
          }
        })
      )
      .subscribe();
    return () => {
      stateContainerSubscription.unsubscribe();
    };
  }, [services.dataViews, stateContainer.state$, visInstance.vis.data.indexPattern]);

  useEffect(() => {
    const autoRefreshFetchSub = services.data.query.timefilter.timefilter
      .getAutoRefreshFetch$()
      .pipe(
        switchMap(async (done) => {
          try {
            await doReload();
          } finally {
            done();
          }
        })
      )
      .subscribe();
    return () => {
      autoRefreshFetchSub.unsubscribe();
    };
  }, [services.data.query.timefilter.timefilter, doReload]);

  const shouldShowDataViewPicker = Boolean(
    vis.type.editorConfig?.enableDataViewChange &&
    ((vis.data.indexPattern && !vis.data.savedSearchId) ||
      isFallbackDataView(vis.data.indexPattern)) &&
    indexPatterns.length
  );

  const onChangeDataView = useCallback(
    async (selectedDataViewId: string) => {
      if (selectedDataViewId) {
        stateContainer.transitions.updateDataView(selectedDataViewId);
      }
    },
    [stateContainer.transitions]
  );

  const isMissingCurrentDataView = isFallbackDataView(vis.data.indexPattern);

  const badges = useMemo<AppHeaderBadge[] | undefined>(() => {
    const nextBadges: AppHeaderBadge[] = [];
    if (managed) {
      nextBadges.push({
        label: i18n.translate('visualizations.managedBadgeText', {
          defaultMessage: 'Managed',
        }),
        color: 'primary',
        tooltip: i18n.translate('visualizations.managedBadgeTooltip', {
          defaultMessage:
            'This visualization is managed by Elastic. Changes made here must be saved to a new visualization.',
        }),
        'data-test-subj': 'managedContentBadge',
      });
    }
    if (!visualizeCapabilities.save) {
      nextBadges.push(getReadOnlyBadge());
    }
    return nextBadges.length ? nextBadges : undefined;
  }, [managed, visualizeCapabilities.save]);

  const editorTitle =
    vis.title ||
    i18n.translate('visualizations.editor.defaultEditBreadcrumbText', {
      defaultMessage: 'Edit visualization',
    });

  const searchBar = (
    <TopNavMenu
      appName={VISUALIZE_APP_NAME}
      onQuerySubmit={handleRefresh}
      savedQueryId={currentAppState.savedQuery}
      onSavedQueryIdChange={stateContainer.transitions.updateSavedQuery}
      indexPatterns={indexPatterns}
      screenTitle={vis.title}
      showAutoRefreshOnly={!showDatePicker()}
      showDatePicker={showDatePicker()}
      showFilterBar={showFilterBar}
      showQueryInput={showQueryInput}
      allowSavingQueries
      dataViewPickerComponentProps={
        shouldShowDataViewPicker && vis.data.indexPattern
          ? {
              currentDataViewId: vis.data.indexPattern.id,
              trigger: {
                label: isMissingCurrentDataView
                  ? i18n.translate('visualizations.fallbackDataView.label', {
                      defaultMessage: '{type} not found',
                      values: {
                        type: vis.data.savedSearchId
                          ? i18n.translate('visualizations.search.label', {
                              defaultMessage: 'Search',
                            })
                          : i18n.translate('visualizations.dataView.label', {
                              defaultMessage: 'Data view',
                            }),
                      },
                    })
                  : vis.data.indexPattern.getName(),
              },
              isMissingCurrent: isMissingCurrentDataView,
              onChangeDataView,
            }
          : undefined
      }
      showSearchBar
      useDefaultBehaviors
    />
  );

  if (!isChromeVisible) {
    return showFilterBar ? (
      <TopNavMenu
        appName={VISUALIZE_APP_NAME}
        indexPatterns={indexPatterns}
        showSearchBar
        showDatePicker={false}
        showQueryInput={false}
      />
    ) : null;
  }

  return (
    <>
      <AppHeader
        title={editorTitle}
        back={headerActions.back}
        menu={headerActions.menu}
        share={headerActions.share}
        badges={badges}
        sticky={false}
      />
      {searchBar}
    </>
  );
};

export const VisualizeTopNav = injectI18n(memo(TopNav));
