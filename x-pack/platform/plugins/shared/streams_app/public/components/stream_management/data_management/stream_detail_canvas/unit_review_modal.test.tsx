/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { Unit } from '../../../../services/unit_repository';
import type { UnitChange, UnitChangeOp } from '../../../../services/unit_changes';
import type { ProcessingNodeRef } from '../../../../services/unit_graph';
import { UnitReviewModal, type UnitReviewModalProps } from './unit_review_modal';

const unit: Unit = {
  unit: {
    sources: [{ id: 'src', name: 'US Store', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [
      { id: 'es', name: 'logs-default', type: 'elasticsearch', supported_telemetry: ['logs'] },
    ],
    pipelines: [],
  },
  ui_metadata: {},
};

const changes: UnitChange[] = [
  { kind: 'source', op: 'added', id: 'src', name: 'US Store' },
  {
    kind: 'connection',
    op: 'added',
    from: { kind: 'source', id: 'src' },
    to: { kind: 'destination', id: 'es' },
  },
  { kind: 'destination', op: 'removed', id: 'old', name: 'archive' },
];

const renderModal = (props: Partial<UnitReviewModalProps> = {}) => {
  const onSave = jest.fn();
  const onCancel = jest.fn();
  render(
    <I18nProvider>
      <UnitReviewModal
        changes={changes}
        savedUnit={unit}
        unsavedUnit={unit}
        problems={[]}
        isSaving={false}
        diagnostics={[]}
        onCancel={onCancel}
        onSave={onSave}
        {...props}
      />
    </I18nProvider>
  );
  return { onSave, onCancel };
};

const rowsOf = (testSubj: string) =>
  within(screen.getByTestId(testSubj)).getAllByTestId('streamsCanvasReviewChange');

const iconOf = (row: HTMLElement) => row.querySelector('[data-euiicon-type]');

const pipelineSlot = { kind: 'pipeline', pipelineId: 'p' } as const;
const line = {
  from: { kind: 'source', id: 'src' },
  to: { kind: 'destination', id: 'es' },
} as const;

const ICON_CASES: ReadonlyArray<[UnitChange, string]> = [
  [{ kind: 'source', op: 'added', id: 'src', name: 'US Store' }, 'logIn'],
  [{ kind: 'source', op: 'removed', id: 'src', name: 'US Store' }, 'logIn'],
  [{ kind: 'destination', op: 'added', id: 'es', name: 'logs-default' }, 'database'],
  [{ kind: 'destination', op: 'removed', id: 'es', name: 'logs-default' }, 'database'],
  [{ kind: 'connection', op: 'added', ...line }, 'link'],
  [{ kind: 'connection', op: 'removed', ...line }, 'linkSlash'],
  [{ kind: 'routing', op: 'added', pipelineId: 'p', name: 'main', newRuleLines: [] }, 'branch'],
  [{ kind: 'routing', op: 'edited', pipelineId: 'p', name: 'main', newRuleLines: [] }, 'branch'],
  [{ kind: 'routing', op: 'removed', pipelineId: 'p', name: 'main', newRuleLines: [] }, 'branch'],
  [{ kind: 'processing', op: 'added', slot: pipelineSlot, name: 'main' }, 'processor'],
  [{ kind: 'processing', op: 'edited', slot: pipelineSlot, name: 'main' }, 'processor'],
  [{ kind: 'processing', op: 'removed', slot: pipelineSlot, name: 'main' }, 'processor'],
  [{ kind: 'other' }, 'dot'],
];

describe('UnitReviewModal', () => {
  it('groups the changes with the names in bold', () => {
    renderModal();
    const added = rowsOf('streamsCanvasReviewAdded');
    expect(added.map((row) => row.textContent)).toEqual([
      'New source: US Store',
      'Connected US Store to logs-default',
    ]);
    expect(within(added[0]).getByText('US Store').tagName).toBe('B');
    expect(
      within(added[1])
        .getAllByText(/US Store|logs-default/)
        .map(({ tagName }) => tagName)
    ).toEqual(['B', 'B']);
    const [removed] = rowsOf('streamsCanvasReviewRemoved');
    expect(removed).toHaveTextContent('Removed destination: archive');
    expect(within(removed).getByText('archive').tagName).toBe('B');
    expect(screen.queryByText(/Already created/)).not.toBeInTheDocument();
    expect(screen.getByTestId('streamsCanvasReviewNoProblems')).toBeInTheDocument();
  });

  it('shows the change count next to each section title', () => {
    renderModal();
    expect(screen.getByTestId('streamsCanvasReviewAddedCount')).toHaveTextContent('2');
    expect(screen.getByTestId('streamsCanvasReviewRemovedCount')).toHaveTextContent('1');
  });

  it('lists the changes without bullets and keeps the list for screen readers', () => {
    renderModal();
    const list = screen.getByTestId('streamsCanvasReviewAdded');
    expect(list.tagName).toBe('UL');
    expect(rowsOf('streamsCanvasReviewAdded').map(({ tagName }) => tagName)).toEqual(['LI', 'LI']);
    expect(list.closest('.euiText')).toBeNull();
  });

  it.each(
    ICON_CASES.map(([change, icon]) => ({
      change,
      icon,
      name: change.kind === 'other' ? change.kind : `${change.kind} ${change.op}`,
    }))
  )('gives a $name row the $icon icon, in danger only when removed', ({ change, icon }) => {
    renderModal({ changes: [change] });
    const isRemoved = change.kind !== 'other' && change.op === 'removed';
    const [row] = rowsOf(isRemoved ? 'streamsCanvasReviewRemoved' : 'streamsCanvasReviewAdded');
    const rowIcon = iconOf(row);
    expect(rowIcon).toHaveAttribute('data-euiicon-type', icon);
    expect(rowIcon).toHaveAttribute('aria-hidden', 'true');
    if (isRemoved) {
      expect(rowIcon).toHaveAttribute('color', 'danger');
    } else {
      expect(rowIcon).not.toHaveAttribute('color');
    }
  });

  it('names routing and processing rows by their pipeline in bold', () => {
    renderModal({
      changes: [
        { kind: 'routing', op: 'edited', pipelineId: 'p', name: 'main', newRuleLines: [] },
        { kind: 'processing', op: 'added', slot: pipelineSlot, name: 'main' },
      ],
    });
    const rows = rowsOf('streamsCanvasReviewAdded');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Edited routing main',
      'New processing main',
    ]);
    rows.forEach((row) => expect(within(row).getByText('main').tagName).toBe('B'));
  });

  describe('routing and processing of a pipeline without a name', () => {
    const wired: Unit = {
      unit: {
        sources: [
          { id: 'src', name: 'US Store', type: 'otlp', supported_telemetry: ['logs'] },
          { id: 'src2', name: 'EU Store', type: 'otlp', supported_telemetry: ['logs'] },
        ],
        destinations: [
          { id: 'es', name: 'logs-default', type: 'elasticsearch', supported_telemetry: ['logs'] },
          { id: 'es2', name: 'archive', type: 'elasticsearch', supported_telemetry: ['logs'] },
        ],
        pipelines: [
          {
            id: 'p-c',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['src'] },
              { name: 'processors', value: ['tag'] },
              { name: 'destinations', value: ['es'] },
            ],
          },
          {
            id: 'p-fan',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['src'] },
              { name: 'processors', value: ['tag'] },
              { name: 'destinations', value: ['es', 'es2'] },
            ],
          },
          {
            id: 'p-eu',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['src2'] },
              {
                name: 'routes',
                value: [{ when: 'a', processors: ['tag'], pipelines: ['p-child'] }],
              },
            ],
          },
          {
            id: 'p-child',
            supported_telemetry: ['logs'],
            config: [{ name: 'routes', value: [{ destinations: ['es2'] }] }],
          },
          {
            id: 'p-shared',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['src', 'src2'] },
              { name: 'routes', value: [{ destinations: ['es'] }] },
            ],
          },
          {
            id: 'p-loose',
            supported_telemetry: ['logs'],
            config: [{ name: 'routes', value: [{ destinations: ['es'] }] }],
          },
        ],
      },
      ui_metadata: {},
    };
    const empty: Unit = { unit: { sources: [], destinations: [], pipelines: [] }, ui_metadata: {} };
    const routing = (pipelineId: string, op: UnitChangeOp = 'edited'): UnitChange => ({
      kind: 'routing',
      op,
      pipelineId,
      newRuleLines: [],
    });
    const processing = (slot: ProcessingNodeRef, op: UnitChangeOp = 'added'): UnitChange => ({
      kind: 'processing',
      op,
      slot,
    });
    const rowTexts = (testSubj: string) => rowsOf(testSubj).map(({ textContent }) => textContent);

    it('names the one destination a processing node leads to and the one source that feeds a routing node', () => {
      renderModal({
        savedUnit: wired,
        unsavedUnit: wired,
        changes: [
          processing({ kind: 'pipeline', pipelineId: 'p-c' }),
          processing({ kind: 'route', pipelineId: 'p-eu', routeIndex: 0 }, 'edited'),
          routing('p-eu', 'added'),
          routing('p-child'),
        ],
      });
      expect(rowTexts('streamsCanvasReviewAdded')).toEqual([
        'New processing before logs-default',
        'Edited processing before archive',
        'New routing from EU Store',
        'Edited routing from EU Store',
      ]);
      for (const row of rowsOf('streamsCanvasReviewAdded')) {
        expect(within(row).getByText(/^(processing|routing)$/).tagName).toBe('B');
        expect(row.textContent).not.toMatch(/p-/);
      }
    });

    it('shows the kind alone when there is no single neighbour', () => {
      renderModal({
        savedUnit: wired,
        unsavedUnit: wired,
        changes: [
          processing({ kind: 'pipeline', pipelineId: 'p-fan' }),
          routing('p-shared'),
          routing('p-loose'),
        ],
      });
      expect(rowTexts('streamsCanvasReviewAdded')).toEqual([
        'New processing',
        'Edited routing',
        'Edited routing',
      ]);
    });

    it('finds the neighbours of a removed node on the saved unit', () => {
      renderModal({
        savedUnit: wired,
        unsavedUnit: empty,
        changes: [
          processing({ kind: 'pipeline', pipelineId: 'p-c' }, 'removed'),
          routing('p-eu', 'removed'),
        ],
      });
      expect(rowTexts('streamsCanvasReviewRemoved')).toEqual([
        'Removed processing before logs-default',
        'Removed routing from EU Store',
      ]);
    });
  });

  it('blocks Save while a check fails', () => {
    renderModal({
      problems: [{ id: 'duplicateSourceIds', message: 'Source IDs must be unique.' }],
    });
    expect(screen.getByText('Source IDs must be unique.')).toBeInTheDocument();
    expect(screen.getByTestId('streamsCanvasReviewSave')).toBeDisabled();
  });

  it('shows why the last Save failed', () => {
    renderModal({ error: new Error('Rejected'), diagnostics: ['Bad rule'] });
    const callout = within(screen.getByTestId('streamsCanvasReviewSaveError'));
    expect(callout.getByText('Rejected')).toBeInTheDocument();
    expect(callout.getByText('Bad rule')).toBeInTheDocument();
    const order = Array.from(
      document.querySelectorAll('[data-test-subj^="streamsCanvasReview"]')
    ).map((element) => element.getAttribute('data-test-subj'));
    expect(order.indexOf('streamsCanvasReviewSaveError')).toBeLessThan(
      order.indexOf('streamsCanvasReviewAdded')
    );
  });

  describe('server check', () => {
    const saveButton = () => screen.getByTestId('streamsCanvasReviewSave');

    it('blocks Save while the check runs', () => {
      renderModal({ check: { status: 'running' } });
      expect(screen.getByText('Checking the map…')).toBeInTheDocument();
      expect(screen.queryByTestId('streamsCanvasReviewNoProblems')).not.toBeInTheDocument();
      expect(saveButton()).toBeDisabled();
    });

    it('lets Save run when the check finds nothing', () => {
      renderModal({ check: { status: 'valid', warnings: [] } });
      expect(screen.getByText('No problems found.')).toBeInTheDocument();
      expect(saveButton()).toBeEnabled();
    });

    it('shows warnings without blocking Save', () => {
      renderModal({ check: { status: 'valid', warnings: ['Slow condition'] } });
      const callout = within(screen.getByTestId('streamsCanvasReviewCheckWarnings'));
      expect(callout.getByText('You can save, but check these')).toBeInTheDocument();
      expect(callout.getByText('Slow condition')).toBeInTheDocument();
      expect(screen.queryByTestId('streamsCanvasReviewNoProblems')).not.toBeInTheDocument();
      expect(saveButton()).toBeEnabled();
    });

    it('blocks Save on errors and lists the warnings below them', () => {
      renderModal({
        check: { status: 'invalid', errors: ['bad condition'], warnings: ['Slow condition'] },
      });
      const errors = screen.getByTestId('streamsCanvasReviewCheckErrors');
      expect(within(errors).getByText('Fix these before saving')).toBeInTheDocument();
      expect(within(errors).getByText('bad condition')).toBeInTheDocument();
      const warnings = screen.getByTestId('streamsCanvasReviewCheckWarnings');
      expect(within(warnings).getByText('Slow condition')).toBeInTheDocument();
      expect(within(warnings).getByText('Warnings')).toBeInTheDocument();
      expect(within(warnings).queryByText('You can save, but check these')).not.toBeInTheDocument();
      const order = Array.from(
        document.querySelectorAll(
          '[data-test-subj="streamsCanvasReviewCheckErrors"], [data-test-subj="streamsCanvasReviewCheckWarnings"]'
        )
      ).map((element) => element.getAttribute('data-test-subj'));
      expect(order).toEqual(['streamsCanvasReviewCheckErrors', 'streamsCanvasReviewCheckWarnings']);
      expect(saveButton()).toBeDisabled();
    });

    it('says when the check could not run and still lets Save run', () => {
      renderModal({ check: { status: 'unavailable' } });
      expect(
        screen.getByText("Couldn't run the server checks. They run again when you save.")
      ).toBeInTheDocument();
      expect(saveButton()).toBeEnabled();
    });
  });
});
