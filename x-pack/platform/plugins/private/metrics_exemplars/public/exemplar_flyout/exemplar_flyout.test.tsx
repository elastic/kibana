/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { ObservabilityIndexes } from '@kbn/discover-utils';
import { DocViewsRegistry } from '@kbn/unified-doc-viewer';
import type { DocViewRenderProps } from '@kbn/unified-doc-viewer/types';
import {
  UnifiedDocViewer,
  UnifiedDocViewerObservabilityTracesOverviewWithFetching,
} from '@kbn/unified-doc-viewer-plugin/public';
import {
  EXEMPLAR_FLYOUT_HISTORY_KEY,
  EXEMPLARS_INDEX_PATTERN,
  METRICS_EXEMPLARS_PLUGIN_ID,
  TABLE_TAB_ID,
  TIMESTAMP_COLUMN,
  TRACE_OVERVIEW_TAB_ID,
} from '../constants';
import { openExemplarFlyout } from './exemplar_flyout';
import { getExemplarRecord } from './exemplar_utils';
import type { Exemplar } from '../types';

jest.mock('@kbn/unified-doc-viewer-plugin/public', () => {
  const ReactActual = jest.requireActual('react');
  return {
    UnifiedDocViewer: jest.fn(() =>
      ReactActual.createElement('div', { 'data-test-subj': 'docViewer' })
    ),
    UnifiedDocViewerObservabilityTracesOverviewWithFetching: jest.fn(() =>
      ReactActual.createElement('div', { 'data-test-subj': 'traceOverview' })
    ),
  };
});

const indexes: ObservabilityIndexes = {
  apm: { traces: 'traces-*', errors: 'logs-apm.error-*' },
  logs: 'logs-*',
};
const exemplarsDataView = { id: 'exemplars' };

const getExemplar = (fields: Exemplar['fields']): Exemplar => ({
  timestamp: '2026-11-06T11:24:40.964Z',
  value: 0.015,
  fields: { '@timestamp': '2026-11-06T11:24:40.964Z', value: 0.015, ...fields },
});
const exemplarWithSpan = getExemplar({ trace_id: 'abc', span_id: 'def' });
const exemplarWithoutSpan = getExemplar({ trace_id: 'abc', span_id: null });

const getDataViews = (create = jest.fn().mockResolvedValue(exemplarsDataView)) =>
  ({ create }) as unknown as DataViewsPublicPluginStart;

const openFlyout = (exemplar: Exemplar, dataViews = getDataViews()) => {
  const core = coreMock.createStart();
  openExemplarFlyout(core, exemplar, indexes, dataViews);
  const [options, FlyoutContent] = core.overlays.openFlyoutTemplate.mock.calls[0];
  render(<FlyoutContent onClose={jest.fn()} />);
  return { options, dataViews };
};

const getDocViewerProps = () => (UnifiedDocViewer as unknown as jest.Mock).mock.calls.at(-1)?.[0];

describe('openExemplarFlyout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('opens a managed flyout with its own history key', async () => {
    expect(openFlyout(exemplarWithoutSpan).options).toEqual({
      session: 'start',
      historyKey: EXEMPLAR_FLYOUT_HISTORY_KEY,
      size: 'm',
      'aria-label': 'Exemplar details',
    });

    await screen.findByTestId('docViewer');
  });

  it('shows the flyout title', async () => {
    openFlyout(exemplarWithoutSpan);

    expect(await screen.findByText('Exemplar details')).toBeInTheDocument();
  });

  it('shows the exemplar document in the default tabs when it has no span', async () => {
    const { dataViews } = openFlyout(exemplarWithoutSpan);

    expect(await screen.findByTestId('docViewer')).toBeInTheDocument();
    expect(dataViews.create).toHaveBeenCalledWith(
      // The id is stable so the service caches the view across flyout openings.
      {
        id: 'metrics-exemplars-ad-hoc',
        title: EXEMPLARS_INDEX_PATTERN,
        timeFieldName: TIMESTAMP_COLUMN,
      },
      undefined,
      false
    );
    const record = getExemplarRecord(exemplarWithoutSpan);
    expect(getDocViewerProps()).toEqual({
      hit: record,
      dataView: exemplarsDataView,
      textBasedHits: [record],
      docViewsRegistry: undefined,
      initialTabId: TABLE_TAB_ID,
    });
  });

  it('asks for the same data view id on every opening, so the service can cache it', async () => {
    const dataViews = getDataViews();
    const create = dataViews.create as jest.Mock;

    openFlyout(exemplarWithoutSpan, dataViews);
    openFlyout(exemplarWithSpan, dataViews);

    // Once per opening, not once per render.
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const [[firstSpec], [secondSpec]] = create.mock.calls;
    expect(firstSpec.id).toEqual(expect.any(String));
    expect(secondSpec.id).toBe(firstSpec.id);
  });

  it('adds the trace Overview tab and opens on it when the exemplar has a span', async () => {
    openFlyout(exemplarWithSpan);
    expect(await screen.findByTestId('docViewer')).toBeInTheDocument();

    const { docViewsRegistry, initialTabId } = getDocViewerProps();
    const tabs = docViewsRegistry(new DocViewsRegistry()).getAll();
    expect(tabs.map(({ id }: { id: string }) => id)).toEqual([TRACE_OVERVIEW_TAB_ID]);
    // Named after the document it shows, since the default tabs show the exemplar itself.
    expect(tabs[0].title).toBe('Trace overview');
    expect(initialTabId).toBe(TRACE_OVERVIEW_TAB_ID);

    render(<>{tabs[0].render({} as DocViewRenderProps)}</>);
    expect(screen.getByTestId('traceOverview')).toBeInTheDocument();
    expect(
      jest.mocked(UnifiedDocViewerObservabilityTracesOverviewWithFetching).mock.calls[0][0]
    ).toEqual({
      traceId: 'abc',
      spanId: 'def',
      indexes,
      profileId: METRICS_EXEMPLARS_PLUGIN_ID,
      flyoutHistoryKey: EXEMPLAR_FLYOUT_HISTORY_KEY,
    });
  });

  it('waits for the data view before showing the tabs', async () => {
    openFlyout(exemplarWithoutSpan);

    expect(screen.queryByTestId('docViewer')).not.toBeInTheDocument();
    expect(await screen.findByTestId('docViewer')).toBeInTheDocument();
  });

  it('tells when the data view could not be created', async () => {
    openFlyout(exemplarWithoutSpan, getDataViews(jest.fn().mockRejectedValue(new Error('boom'))));

    expect(await screen.findByText('The exemplar fields could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByTestId('docViewer')).not.toBeInTheDocument();
  });
});
