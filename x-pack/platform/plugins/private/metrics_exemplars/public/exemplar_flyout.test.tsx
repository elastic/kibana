/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import type { DataTableRecord, ObservabilityIndexes } from '@kbn/discover-utils';
import { DocViewsRegistry } from '@kbn/unified-doc-viewer';
import type { DocViewRenderProps } from '@kbn/unified-doc-viewer/types';
import {
  UnifiedDocViewer,
  UnifiedDocViewerObservabilityTracesOverview,
  useAdhocDataView,
  useSpanFlyoutData,
} from '@kbn/unified-doc-viewer-plugin/public';
import {
  EXEMPLAR_FLYOUT_HISTORY_KEY,
  EXEMPLARS_INDEX_PATTERN,
  METRICS_EXEMPLARS_PLUGIN_ID,
  TABLE_TAB_ID,
  TRACE_OVERVIEW_TAB_ID,
} from './constants';
import { openExemplarFlyout } from './exemplar_flyout';
import { getExemplarRecord } from './exemplar_utils';
import type { Exemplar } from './types';

jest.mock('@kbn/unified-doc-viewer-plugin/public', () => {
  const ReactActual = jest.requireActual('react');
  return {
    FlyoutHistoryKeyContext: ReactActual.createContext(undefined),
    UnifiedDocViewer: jest.fn(() =>
      ReactActual.createElement('div', { 'data-test-subj': 'docViewer' })
    ),
    UnifiedDocViewerObservabilityTracesOverview: jest.fn(() =>
      ReactActual.createElement('div', { 'data-test-subj': 'tracesOverview' })
    ),
    useAdhocDataView: jest.fn(),
    useSpanFlyoutData: jest.fn(),
  };
});

const indexes: ObservabilityIndexes = {
  apm: { traces: 'traces-*', errors: 'logs-apm.error-*' },
  logs: 'logs-*',
};
const exemplarsDataView = { id: 'exemplars' };
const spanDataView = { id: 'span' };
const spanHit = {
  id: 'span',
  raw: { _index: '.ds-traces-generic.otel-default', _id: 'span' },
  flattened: { 'trace.id': 'abc', 'span.id': 'def' },
} as DataTableRecord;

const getExemplar = (fields: Exemplar['fields']): Exemplar => ({
  timestamp: '2026-11-06T11:24:40.964Z',
  value: 0.015,
  fields: { '@timestamp': '2026-11-06T11:24:40.964Z', value: 0.015, ...fields },
});
const exemplarWithSpan = getExemplar({ trace_id: 'abc', span_id: 'def' });
const exemplarWithoutSpan = getExemplar({ trace_id: 'abc', span_id: null });

const mockDataViews = ({ exemplars = exemplarsDataView, error = null as string | null } = {}) =>
  jest.mocked(useAdhocDataView).mockImplementation(
    ({ index }) =>
      ({
        dataView: index === EXEMPLARS_INDEX_PATTERN ? exemplars : index ? spanDataView : null,
        error,
        loading: false,
      }) as unknown as ReturnType<typeof useAdhocDataView>
  );

const mockSpan = ({ hit = spanHit as DataTableRecord | null, loading = false } = {}) =>
  jest
    .mocked(useSpanFlyoutData)
    .mockReturnValue({ hit, loading } as ReturnType<typeof useSpanFlyoutData>);

const openFlyout = (exemplar: Exemplar) => {
  const core = coreMock.createStart();
  openExemplarFlyout(core, exemplar, indexes);
  const [options, FlyoutContent] = core.overlays.openFlyoutTemplate.mock.calls[0];
  render(<FlyoutContent onClose={jest.fn()} />);
  return options;
};

const getDocViewerProps = () => (UnifiedDocViewer as unknown as jest.Mock).mock.calls.at(-1)?.[0];

/** Renders the Overview tab the flyout adds to the doc viewer registry. */
const renderTraceOverviewTab = (exemplar: Exemplar) => {
  openFlyout(exemplar);
  const [overviewTab] = getDocViewerProps().docViewsRegistry(new DocViewsRegistry()).getAll();
  render(<>{overviewTab.render({} as DocViewRenderProps)}</>);
};

describe('openExemplarFlyout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDataViews();
    mockSpan();
  });

  it('opens a managed flyout with its own history key', () => {
    expect(openFlyout(exemplarWithoutSpan)).toEqual({
      session: 'start',
      historyKey: EXEMPLAR_FLYOUT_HISTORY_KEY,
      size: 's',
      'aria-label': 'Exemplar details',
    });
  });

  it('shows the exemplar document in the default tabs when it has no span', () => {
    openFlyout(exemplarWithoutSpan);

    const record = getExemplarRecord(exemplarWithoutSpan);
    expect(useAdhocDataView).toHaveBeenCalledWith({ index: EXEMPLARS_INDEX_PATTERN });
    expect(getDocViewerProps()).toEqual({
      hit: record,
      dataView: exemplarsDataView,
      textBasedHits: [record],
      docViewsRegistry: undefined,
      initialTabId: TABLE_TAB_ID,
    });
  });

  it('adds the trace Overview tab and opens on it when the exemplar has a span', () => {
    openFlyout(exemplarWithSpan);

    const { docViewsRegistry, initialTabId } = getDocViewerProps();
    const tabs = docViewsRegistry(new DocViewsRegistry()).getAll();
    expect(tabs.map(({ id }: { id: string }) => id)).toEqual([TRACE_OVERVIEW_TAB_ID]);
    expect(initialTabId).toBe(TRACE_OVERVIEW_TAB_ID);
  });

  it('waits for the data view before showing the tabs', () => {
    mockDataViews({ exemplars: null as unknown as typeof exemplarsDataView });

    openFlyout(exemplarWithoutSpan);

    expect(screen.queryByTestId('docViewer')).not.toBeInTheDocument();
  });

  it('shows the data view error', () => {
    mockDataViews({
      exemplars: null as unknown as typeof exemplarsDataView,
      error: 'No data view',
    });

    openFlyout(exemplarWithoutSpan);

    expect(screen.getByText('No data view')).toBeInTheDocument();
    expect(screen.queryByTestId('docViewer')).not.toBeInTheDocument();
  });
});

describe('trace Overview tab', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDataViews();
  });

  it('shows the exemplar span in the traces overview', () => {
    mockSpan();

    renderTraceOverviewTab(exemplarWithSpan);

    expect(useSpanFlyoutData).toHaveBeenCalledWith({ traceId: 'abc', spanId: 'def' });
    expect(useAdhocDataView).toHaveBeenCalledWith({ index: spanHit.raw._index });
    expect(screen.getByTestId('tracesOverview')).toBeInTheDocument();
    expect(jest.mocked(UnifiedDocViewerObservabilityTracesOverview).mock.calls[0][0]).toEqual({
      hit: spanHit,
      dataView: spanDataView,
      indexes,
      profileId: METRICS_EXEMPLARS_PLUGIN_ID,
    });
  });

  it('waits for the span before showing the traces overview', () => {
    mockSpan({ hit: null, loading: true });

    renderTraceOverviewTab(exemplarWithSpan);

    expect(screen.queryByTestId('tracesOverview')).not.toBeInTheDocument();
    expect(screen.queryByText('No trace data found for this exemplar.')).not.toBeInTheDocument();
  });

  it('tells when the span is not found', () => {
    mockSpan({ hit: null });

    renderTraceOverviewTab(exemplarWithSpan);

    expect(screen.getByText('No trace data found for this exemplar.')).toBeInTheDocument();
    expect(screen.queryByTestId('tracesOverview')).not.toBeInTheDocument();
  });
});
