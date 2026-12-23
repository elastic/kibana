/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useRef } from 'react';
import type {
  GraphPanelOrigin,
  GraphPanelTab,
  GraphPanelTarget,
} from '../../../common/lib/telemetry/events/workflows/visual_editor/types';
import { countChangedFields } from '../lib/count_changed_fields';
import { useGraphTelemetry } from '../model/graph_telemetry';

interface PanelTelemetryParams {
  readonly target: GraphPanelTarget;
  /** The step or trigger type as the panel has it now: the YAML tab can change it. */
  readonly type: string;
  readonly origin: GraphPanelOrigin;
  readonly tab: GraphPanelTab;
  /** The fragment the Form and YAML tabs share. */
  readonly fragment: string;
  /** A fragment written from outside the panel (an undo in the YAML): not an edit made in it. */
  readonly externalFragment?: string;
  /** Whether the step as written has validation problems, asked only when the user switches tabs. Steps only. */
  readonly hasValidationErrors?: () => boolean;
}

interface PanelSession {
  readonly editedTabs: Set<GraphPanelTab>;
  firstEditedIn: GraphPanelTab | undefined;
  lastEditedIn: GraphPanelTab | undefined;
  tabSwitches: number;
  optionalFieldsAdded: number;
  readonly openedFragment: string;
}

interface PanelTelemetry {
  /** Call when the user adds a field with the form's "Add optional field". */
  readonly noteOptionalFieldAdded: () => void;
}

/**
 * Reports one panel session of the step or trigger panel: that it opened, each switch between the
 * Form and YAML tabs, and, once it closes, one summary of the changes: the tabs they were made in
 * and in what order, how often the user switched tabs, and how many fields changed. Nothing is
 * reported per keystroke, and nothing at all when the panel is not inside an editable graph editor.
 */
export const usePanelTelemetry = (params: PanelTelemetryParams): PanelTelemetry => {
  const graphTelemetry = useGraphTelemetry();
  const latest = useRef({ params, graphTelemetry });
  latest.current = { params, graphTelemetry };
  const previous = useRef({ tab: params.tab, fragment: params.fragment });
  // What the session has seen so far; one object so the close handler reads it without a `.current`.
  const sessionRef = useRef<PanelSession>({
    editedTabs: new Set<GraphPanelTab>(),
    firstEditedIn: undefined,
    lastEditedIn: undefined,
    tabSwitches: 0,
    optionalFieldsAdded: 0,
    openedFragment: params.fragment,
  });

  useEffect(() => {
    const session = sessionRef.current;
    const { params: opened, graphTelemetry: reporter } = latest.current;
    reporter.reportStepConfigured({
      target: opened.target,
      type: opened.type,
      origin: opened.origin,
      initialTab: opened.tab,
    });
    // The panel closing, or the editor going away with it open, ends the session.
    return () => {
      const { editedTabs, firstEditedIn: first, lastEditedIn: last } = session;
      if (editedTabs.size === 0 || first === undefined || last === undefined) return;
      const { params: closed, graphTelemetry: closingReporter } = latest.current;
      closingReporter.reportStepEdited({
        target: closed.target,
        type: closed.type,
        editedIn: editedTabs.size > 1 ? 'both' : first,
        firstEditedIn: first,
        lastEditedIn: last,
        tabSwitches: session.tabSwitches,
        fieldsEdited: countChangedFields(session.openedFragment, closed.fragment),
        optionalFieldsAdded: session.optionalFieldsAdded,
      });
    };
  }, []);

  const { tab, fragment } = params;

  useEffect(() => {
    if (previous.current.tab === tab) return;
    const fromTab = previous.current.tab;
    previous.current.tab = tab;
    sessionRef.current.tabSwitches += 1;
    const { params: current, graphTelemetry: reporter } = latest.current;
    reporter.reportPanelTabChanged({
      target: current.target,
      tab,
      fromTab,
      hadValidationErrors: current.hasValidationErrors?.(),
    });
  }, [tab]);

  useEffect(() => {
    if (previous.current.fragment === fragment) return;
    previous.current.fragment = fragment;
    const { params: current } = latest.current;
    if (fragment === current.externalFragment) return;
    const session = sessionRef.current;
    session.editedTabs.add(current.tab);
    session.firstEditedIn ??= current.tab;
    session.lastEditedIn = current.tab;
  }, [fragment]);

  return useMemo(
    () => ({
      noteOptionalFieldAdded: () => {
        sessionRef.current.optionalFieldsAdded += 1;
      },
    }),
    []
  );
};
