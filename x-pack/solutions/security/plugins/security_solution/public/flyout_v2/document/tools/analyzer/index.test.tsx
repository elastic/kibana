/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { buildDataTableRecord, type EsHitRecord } from '@kbn/discover-utils';
import { AnalyzerGraph, ANALYZER_GRAPH_TEST_ID } from '.';
import { noopCellActionRenderer } from '../../../shared/components/cell_actions';
import { PageScope } from '../../../../data_view_manager/constants';
import { useDataView } from '../../../../data_view_manager/hooks/use_data_view';
import { useSelectedPatterns } from '../../../../data_view_manager/hooks/use_selected_patterns';
import { useTimelineDataFilters } from '../../../../timelines/containers/use_timeline_data_filters';
import { DocumentToolsFlyoutHeader } from '../../../shared/components/document_tools_flyout_header';
import { Resolver } from '../../../../resolver/view';

jest.mock('../../../../data_view_manager/hooks/use_data_view');
jest.mock('../../../../data_view_manager/hooks/use_selected_patterns');
jest.mock('../../../../timelines/containers/use_timeline_data_filters');
jest.mock('../../../shared/components/document_tools_flyout_header', () => ({
  DocumentToolsFlyoutHeader: jest.fn(() => <div data-test-subj="mockHeader" />),
}));
jest.mock('../../../../resolver/view', () => ({
  Resolver: jest.fn(() => <div data-test-subj="mockResolver" />),
}));

const onAlertUpdated = jest.fn();
const dataView = { id: 'analyzer-data-view' };

const buildHit = (raw: Partial<EsHitRecord>) =>
  buildDataTableRecord({ _index: 'logs-endpoint', ...raw } as EsHitRecord);

const renderAnalyzer = (hit = buildHit({ _id: 'event-id' })) =>
  render(
    <AnalyzerGraph
      hit={hit}
      renderCellActions={noopCellActionRenderer}
      onAlertUpdated={onAlertUpdated}
    />
  );

const resolverProps = () => (Resolver as unknown as jest.Mock).mock.calls[0][0];

describe('<AnalyzerGraph />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useDataView as jest.Mock).mockReturnValue({ dataView });
    (useSelectedPatterns as jest.Mock).mockReturnValue(['logs-*']);
    (useTimelineDataFilters as jest.Mock).mockReturnValue({
      from: 'now-15m',
      to: 'now',
      shouldUpdate: true,
    });
  });

  it('renders the header and the resolver for the document', () => {
    const hit = buildHit({ _id: 'event-id' });
    const { getByTestId } = renderAnalyzer(hit);

    expect(getByTestId(ANALYZER_GRAPH_TEST_ID)).toContainElement(getByTestId('mockResolver'));
    expect((DocumentToolsFlyoutHeader as unknown as jest.Mock).mock.calls[0][0]).toEqual(
      expect.objectContaining({
        title: 'Analyzer',
        hit,
        renderCellActions: noopCellActionRenderer,
        onAlertUpdated,
      })
    );
    expect(useDataView).toHaveBeenCalledWith(PageScope.analyzer);
    expect(useSelectedPatterns).toHaveBeenCalledWith(dataView);
    expect(useTimelineDataFilters).toHaveBeenCalledWith(false);
    expect(resolverProps()).toEqual(
      expect.objectContaining({
        databaseDocumentID: 'event-id',
        databaseDocumentTimestamp: undefined,
        resolverComponentInstanceID: 'flyout_v2_analyzer_graph',
        indices: ['logs-*'],
        shouldUpdate: true,
        filters: { from: 'now-15m', to: 'now' },
        renderCellActions: noopCellActionRenderer,
        onAlertUpdated,
      })
    );
  });

  it('renders nothing when the document has no id', () => {
    const { container } = renderAnalyzer(buildHit({ _id: '' }));

    expect(container).toBeEmptyDOMElement();
    expect(Resolver).not.toHaveBeenCalled();
  });

  it('passes the parsed @timestamp of the document to the resolver', () => {
    renderAnalyzer(
      buildHit({ _id: 'event-id', fields: { '@timestamp': ['2024-01-01T00:00:00.000Z'] } })
    );
    expect(resolverProps().databaseDocumentTimestamp).toBe(Date.parse('2024-01-01T00:00:00.000Z'));
  });

  it('ignores an unparsable @timestamp', () => {
    renderAnalyzer(buildHit({ _id: 'event-id', fields: { '@timestamp': ['not-a-date'] } }));
    expect(resolverProps().databaseDocumentTimestamp).toBeUndefined();
  });

  it('adds a remote document index to the resolver indices', () => {
    renderAnalyzer(buildHit({ _id: 'event-id', _index: 'remote:logs-endpoint' }));
    expect(resolverProps().indices).toEqual(['remote:logs-endpoint', 'logs-*']);
  });
});
