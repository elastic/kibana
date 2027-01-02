/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BehaviorSubject } from 'rxjs';

import { EmbeddableRenderer } from '@kbn/embeddable-plugin/public';
import {
  apiHasDisableTriggers,
  apiPublishesProjectRouting,
  apiPublishesViewMode,
  useSearchApi,
} from '@kbn/presentation-publishing';
import type { PresentationPanelProps } from '@kbn/embeddable-plugin/public';
import {
  LENS_EMBEDDABLE_TYPE,
  type LensRendererProps,
  type LensSerializedState,
} from '@kbn/lens-common';
import type { LensApi, LensSerializedAPIConfig, LensWireAPIConfig } from '@kbn/lens-common-2';

import { createEmptyLensState } from '../helper';
import type { LensParentApi } from './types';

// This little utility uses the same pattern of the useSearchApi hook:
// create the Subject once and then update its value on change
function useObservableVariable<T extends unknown>(value: T) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const observable = useMemo(() => new BehaviorSubject<T>(value), []);

  // update the observable on change
  useEffect(() => {
    observable.next(value);
  }, [observable, value]);

  return observable;
}

type PanelProps = Pick<
  PresentationPanelProps<LensApi>,
  | 'showShadow'
  | 'showBorder'
  | 'showBadges'
  | 'hideLoader'
  | 'hideHeader'
  | 'getActions'
  | 'titleHighlight'
>;

/**
 * The aim of this component is to provide a wrapper for other plugins who want to
 * use a Lens component into their own page. This hides the embeddable parts of it
 * by wrapping it into a ReactEmbeddableRenderer component and exposing a custom API
 */
export function LensRenderer({
  title,
  description,
  withDefaultActions,
  extraActions,
  syncColors,
  syncCursor,
  syncTooltips,
  viewMode,
  id,
  query,
  filters,
  timeRange,
  disabledActions,
  searchSessionId,
  forceDSL,
  hidePanelTitles,
  lastReloadRequestTime,
  titleHighlight,
  parentApi,
  onApiAvailable,
  projectRouting,
  xyOverlayProviders,
  ...props
}: LensRendererProps) {
  // Use the settings interface to store panel settings
  const settings = useMemo(() => {
    return {
      syncColors$: new BehaviorSubject(false),
      syncCursor$: new BehaviorSubject(false),
      syncTooltips$: new BehaviorSubject(false),
    };
  }, []);
  const disabledActionIds$ = useObservableVariable(disabledActions);
  const viewMode$ = useObservableVariable(viewMode ?? 'view');
  const searchSessionId$ = useObservableVariable(searchSessionId);
  const hideTitle$ = useObservableVariable(hidePanelTitles);
  const esqlVariables$ = useObservableVariable(props.esqlVariables);
  const isApproximate$ = useObservableVariable(props.isApproximate);
  const disableTriggers$ = useObservableVariable(props.disableTriggers ?? false);
  const projectRouting$ = useObservableVariable(projectRouting);
  const xyOverlayProviders$ = useObservableVariable(xyOverlayProviders);

  // Lens API will be set once, but when set trigger a reflow to adopt the latest attributes
  const [lensApi, setLensApi] = useState<LensApi | undefined>(undefined);
  const handleApiAvailable = useCallback(
    (api: LensApi) => {
      setLensApi(api);
      onApiAvailable?.(api);
    },
    [onApiAvailable]
  );
  const cleanedAttributes = useMemo(() => {
    // TODO find where people are setting type on attributes to lens
    const {
      type: _type,
      id: _id,
      ...rest
    } = props.attributes as LensRendererProps['attributes'] & { type: string; id: string };
    return rest;
  }, [props.attributes]);
  const initialStateRef = useRef<LensSerializedState>(
    props.attributes
      ? { attributes: cleanedAttributes, description }
      : createEmptyLensState(null, title, description)
  );
  const lastAppliedAttributesRef = useRef(cleanedAttributes);
  const lastAppliedOverridesRef = useRef<LensRendererProps['overrides']>(undefined);

  const searchApi = useSearchApi({ query, filters, timeRange });

  const showPanelChrome = Boolean(withDefaultActions) || (extraActions?.length || 0) > 0;

  const reload$ = useMemo(() => new BehaviorSubject<void>(undefined), []);
  useEffect(() => {
    reload$.next();
  }, [reload$, lastReloadRequestTime]);

  // Re-render on changes
  // internally the embeddable will evaluate whether it is worth to actual render or not
  useEffect(() => {
    if (!lensApi) {
      return;
    }

    // Skip pushing initial attributes back into the embeddable when lensApi first resolves:
    // the embeddable already initialized from initialStateRef.current, and pushing raw
    // attributes again triggers a duplicate reload once concurrent scheduling delays setLensApi.
    if (cleanedAttributes !== lastAppliedAttributesRef.current) {
      lastAppliedAttributesRef.current = cleanedAttributes;
      lensApi.updateAttributes({
        ...('attributes' in initialStateRef.current
          ? initialStateRef.current.attributes
          : initialStateRef.current),
        ...cleanedAttributes,
      });
    }

    if (props.overrides !== lastAppliedOverridesRef.current) {
      lastAppliedOverridesRef.current = props.overrides;
      lensApi.updateOverrides(props.overrides);
    }
  }, [lensApi, cleanedAttributes, props.overrides]);

  // workaround: `description` is not currently exposed as an observable so we manually keep it in sync here
  // Revisit if the Lens API aligns `description` with the observable pattern in the future.
  useEffect(() => {
    if (lensApi) {
      lensApi.setDescription(description);
    }
  }, [lensApi, description]);

  useEffect(() => {
    if (syncColors != null && settings.syncColors$.getValue() !== syncColors) {
      settings.syncColors$.next(syncColors);
    }
    if (syncCursor != null && settings.syncCursor$.getValue() !== syncCursor) {
      settings.syncCursor$.next(syncCursor);
    }
    if (syncTooltips != null && settings.syncTooltips$.getValue() !== syncTooltips) {
      settings.syncTooltips$.next(syncTooltips);
    }
  }, [settings, syncColors, syncCursor, syncTooltips]);

  const panelProps: PanelProps = useMemo(() => {
    return {
      showShadow: false,
      showBadges: false,
      titleHighlight,
      getActions: async (triggerId, context) => {
        const actions = withDefaultActions
          ? await lensApi?.getTriggerCompatibleActions(triggerId, context)
          : [];

        return (extraActions ?? []).concat(actions || []);
      },
    };
  }, [withDefaultActions, extraActions, lensApi, titleHighlight]);
  return (
    <EmbeddableRenderer<LensWireAPIConfig, LensApi>
      type={LENS_EMBEDDABLE_TYPE}
      maybeId={id}
      getParentApi={() =>
        ({
          // forward the Lens components to the embeddable
          ...props,
          // forward the unified search context
          ...searchApi,
          searchSessionId$,
          disabledActionIds$,
          setDisabledActionIds: (ids: string[] | undefined) => disabledActionIds$.next(ids),
          viewMode$: apiPublishesViewMode(parentApi) ? parentApi.viewMode$ : viewMode$, // parent API takes precedence for this value
          disableTriggers$: apiHasDisableTriggers(parentApi)
            ? parentApi.disableTriggers$ // parent API takes precedence for this value
            : disableTriggers$,
          projectRouting$: apiPublishesProjectRouting(parentApi)
            ? parentApi.projectRouting$ // parent API takes precedence for this value
            : projectRouting$,
          // pass the sync* settings with the unified settings interface
          settings,
          // make sure to provide the initial state (useful for the comparison check)
          getSerializedStateForChild: () => initialStateRef.current as LensSerializedAPIConfig,
          forceDSL,
          esqlVariables$,
          isApproximate$,
          hideTitle$,
          xyOverlayProviders$,
          reload$, // trigger a reload (replacement for deprecated searchSessionId)
        }) satisfies LensParentApi
      }
      onApiAvailable={handleApiAvailable}
      hidePanelChrome={!showPanelChrome}
      panelProps={panelProps}
    />
  );
}

export type EmbeddableComponent = React.ComponentType<LensRendererProps>;
