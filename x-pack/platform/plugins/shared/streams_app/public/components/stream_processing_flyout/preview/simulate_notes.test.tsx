/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  toSimulateRequest,
  toSimulateRequestBody,
  type SimulateRequest,
} from '../../../services/unit_preview/simulate_target';
import { LOG_RECORDS } from '../../../services/unit_preview_client/fixture_otlp_records';
import {
  createSimulateFixtureResponse,
  type SimulateFixtureScenario,
} from '../../../services/unit_preview_client/fixture_simulate';
import type { PreviewFailure } from '../../../services/unit_preview_client/preview_failure';
import { renderRecordStatusCell } from './record_status_badge';
import { SAMPLE_PREVIEW_PIPELINE_SLOT, SAMPLE_PREVIEW_UNIT } from './sample_preview_fixtures';
import { SimulateNotes } from './simulate_notes';
import {
  NO_SIMULATE_VIEW,
  toSimulateView,
  type SimulateView,
} from './state_management/simulate_view';

const SAMPLED = LOG_RECORDS.slice(0, 8);

const toRequest = (sampled = SAMPLED): SimulateRequest => {
  const request = toSimulateRequest({
    unit: SAMPLE_PREVIEW_UNIT,
    slot: SAMPLE_PREVIEW_PIPELINE_SLOT,
    signal: 'logs',
    sampled,
    processors: [
      {
        key: 'step-0',
        processor: { id: 'parse', type: 'add_fields', supported_telemetry: ['logs'], config: [] },
      },
    ],
  });
  if (!request) {
    throw new Error('The input has nothing to simulate');
  }
  return request;
};

/** The view of an answer of the fixture, as the machine would hold it. */
const viewOf = (
  scenario: SimulateFixtureScenario,
  change: { request?: SimulateRequest; failure?: PreviewFailure; mode?: SimulateView['mode'] } = {}
): SimulateView => {
  const { request = toRequest(), failure, mode = 'list' } = change;
  return toSimulateView({
    context: {
      wanted: request,
      mode,
      results: {
        logs: {
          shown: {
            request,
            response: createSimulateFixtureResponse(scenario, toSimulateRequestBody(request)),
          },
        },
      },
      failure,
      sessionStopped: undefined,
    },
    isRunning: false,
    signal: 'logs',
    sampled: request.sampled,
  });
};

const renderNotes = (simulate: SimulateView) => {
  const onRetry = jest.fn();
  const { container } = render(
    <EuiProvider>
      <SimulateNotes simulate={simulate} onRetry={onRetry} />
    </EuiProvider>
  );
  return { onRetry, container };
};

describe('SimulateNotes', () => {
  it('says nothing about a complete answer, or before there is one', () => {
    expect(renderNotes(viewOf('changed')).container.textContent).toBe('');
    expect(renderNotes(NO_SIMULATE_VIEW).container.textContent).toBe('');
  });

  it('counts the records whose output was cut', () => {
    renderNotes(viewOf('truncated'));

    expect(screen.getByTestId('streamsSimulatePreviewTruncated').textContent).toContain(
      '4 records are shown as sampled'
    );
  });

  it('says that the output of a record was too large, and not that the preview is full', () => {
    renderNotes(viewOf('outputTooLarge'));

    expect(screen.getByTestId('streamsSimulatePreviewTooLarge').textContent).toContain(
      'The output of 2 records was too large to preview'
    );
    expect(screen.queryByTestId('streamsSimulatePreviewTruncated')).toBeNull();
  });

  it('does not speak of a size limit when the service gives no output and cut nothing', () => {
    renderNotes(viewOf('noOutput'));

    expect(screen.getByTestId('streamsSimulatePreviewNotReturned').textContent).toContain(
      'The preview service did not return the processed records. 8 records are shown as sampled.'
    );
    expect(screen.queryByTestId('streamsSimulatePreviewTruncated')).toBeNull();
    expect(screen.queryByTestId('streamsSimulatePreviewTooLarge')).toBeNull();
  });

  it('counts the records that were not sent apart from those the answer leaves out', () => {
    // A record that nests deeper than the route takes is not sent.
    let deep: unknown = 'leaf';
    for (let level = 0; level < 600; level++) {
      deep = [deep];
    }
    const sampled = [...SAMPLED, { id: 'deep', otlp: { resourceLogs: deep } }];
    const request = toRequest(sampled);
    expect(request.leftOut).toBe(1);

    const complete = viewOf('changed', { request });
    renderNotes(complete);
    expect(screen.getByTestId('streamsSimulatePreviewLeftOut').textContent).toContain(
      '1 record nests too deep to simulate and is shown as sampled'
    );
    expect(screen.queryByTestId('streamsSimulatePreviewNotSimulated')).toBeNull();
  });

  it('says so when the answer stops before the last record that was sent', () => {
    const view = viewOf('changed');
    const result = view.result;
    if (!result) {
      throw new Error('The view has no result');
    }
    const shorter = toSimulateView({
      context: {
        wanted: result.request,
        mode: 'list',
        results: {
          logs: {
            shown: {
              request: result.request,
              response: { ...result.response, records: result.response.records.slice(0, 5) },
            },
          },
        },
        failure: undefined,
        sessionStopped: undefined,
      },
      isRunning: false,
      signal: 'logs',
      sampled: result.request.sampled,
    });

    renderNotes(shorter);

    expect(screen.getByTestId('streamsSimulatePreviewNotSimulated').textContent).toContain(
      'The preview stopped before 3 records, which are shown as sampled'
    );
  });

  it('offers to repeat a call that can answer the next time', () => {
    const { onRetry } = renderNotes(viewOf('changed', { failure: { kind: 'busy' } }));

    fireEvent.click(screen.getByTestId('streamsSimulatePreviewRetry'));

    expect(screen.getByTestId('streamsSimulatePreviewFailure-busy')).toBeTruthy();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('says that the result is the last one when the call for a newer one failed', () => {
    const failed = viewOf('changed', { failure: { kind: 'failed' } });

    const { container } = renderNotes(failed);
    expect(screen.queryByTestId('streamsSimulatePreviewKeptResult')).toBeNull();
    container.remove();

    renderNotes({ ...failed, isKept: true });
    expect(screen.getByTestId('streamsSimulatePreviewFailure-failed').textContent).toContain(
      'The preview shows the last result.'
    );
  });

  it('shows the reason the service gave for a refused request, without a retry', () => {
    renderNotes(
      viewOf('changed', { failure: { kind: 'refused', detail: 'records[3] is not a log record' } })
    );

    expect(screen.getByTestId('streamsSimulatePreviewFailure-refused').textContent).toContain(
      'records[3] is not a log record'
    );
    expect(screen.queryByTestId('streamsSimulatePreviewRetry')).toBeNull();
  });

  it('lists the compile errors of the list, and only mentions those of a draft in the editor', () => {
    const failure: PreviewFailure = {
      kind: 'rejectedDraft',
      diagnostics: [{ code: 'E101', message: 'unexpected token', path: '/processors/0/config/0' }],
    };

    const { container } = renderNotes(viewOf('changed', { failure }));
    expect(screen.getByTestId('streamsSimulatePreviewDiagnosticsInNode').textContent).toContain(
      'unexpected token'
    );
    container.remove();

    renderNotes(viewOf('changed', { failure, mode: 'draft' }));
    expect(screen.getByTestId('streamsSimulatePreviewDraftRejected').textContent).toContain(
      'The preview shows the last result'
    );
    expect(screen.queryByTestId('streamsSimulatePreviewDiagnosticsInNode')).toBeNull();
  });

  it('says that the result is the last one while the editor holds a draft that cannot run', () => {
    renderNotes(viewOf('changed', { mode: 'hold' }));

    expect(screen.getByTestId('streamsSimulatePreviewKept')).toBeTruthy();
  });

  it('says that the service cannot simulate yet', () => {
    renderNotes({ ...NO_SIMULATE_VIEW, sessionStopped: { kind: 'notAvailable' } });

    expect(screen.getByTestId('streamsSimulatePreviewNotAvailable')).toBeTruthy();
  });
});

describe('renderRecordStatusCell', () => {
  it('renders the status of a record and leaves every other cell to the table', () => {
    const row = { Status: 'partially_parsed', 'log.body': 'GET /' };

    render(<EuiProvider>{renderRecordStatusCell(row, 'Status')}</EuiProvider>);

    expect(screen.getByTestId('streamsSimulatePreviewStatus-partially_parsed').textContent).toBe(
      'Partially'
    );
    expect(renderRecordStatusCell(row, 'log.body')).toBeUndefined();
    // A record the answer has nothing for has no status, and a value that is none is not shown as one.
    expect(renderRecordStatusCell({ 'log.body': 'GET /' }, 'Status')).toBeUndefined();
    expect(renderRecordStatusCell({ Status: 'toString' }, 'Status')).toBeUndefined();
  });
});
