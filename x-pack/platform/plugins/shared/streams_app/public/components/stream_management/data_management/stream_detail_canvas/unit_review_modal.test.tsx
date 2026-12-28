/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { Unit, UnitConflict } from '../../../../services/unit_repository';
import { diffUnits, type UnitChange, type UnitChangeOp } from '../../../../services/unit_changes';
import type { RouteRule } from '../../../../services/unit_pipeline';
import type { ProcessingNodeRef } from '../../../../services/unit_graph';
import { UnitReviewModal, type UnitReviewModalProps } from './unit_review_modal';
import type { UnitReviewCheck } from './use_unit_review_check';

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
  const handlers = {
    onSave: jest.fn(),
    onCancel: jest.fn(),
    onSaveAnyway: jest.fn(),
    onReload: jest.fn(),
  };
  const modal = (overrides: Partial<UnitReviewModalProps>) => (
    <I18nProvider>
      <UnitReviewModal
        changes={changes}
        savedUnit={unit}
        unsavedUnit={unit}
        problems={[]}
        isSaving={false}
        isReloading={false}
        isReloadBusy={false}
        diagnostics={[]}
        check={{ status: 'idle' }}
        {...handlers}
        {...overrides}
      />
    </I18nProvider>
  );
  const { rerender } = render(modal(props));
  return {
    ...handlers,
    rerender: (next: Partial<UnitReviewModalProps>) => rerender(modal({ ...props, ...next })),
  };
};

const rowsOf = (testSubj: string) =>
  within(screen.getByTestId(testSubj)).getAllByTestId('streamsCanvasReviewChange');

const orderOf = (...testSubjs: string[]) =>
  Array.from(document.querySelectorAll('[data-test-subj]'))
    .map((element) => element.getAttribute('data-test-subj'))
    .filter((testSubj): testSubj is string => testSubjs.includes(testSubj ?? ''));

const line = {
  from: { kind: 'source', id: 'src' },
  to: { kind: 'destination', id: 'es' },
} as const;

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
    expect(screen.getByTestId('streamsCanvasReviewAddedCount')).toHaveTextContent('2');
    expect(screen.getByTestId('streamsCanvasReviewRemovedCount')).toHaveTextContent('1');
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
          routing('p-shared'),
        ],
      });
      expect(rowTexts('streamsCanvasReviewAdded')).toEqual([
        'New processing before logs-default',
        'Edited processing before archive',
        'New routing from EU Store',
        'Edited routing from EU Store',
        'Edited routing',
      ]);
      for (const row of rowsOf('streamsCanvasReviewAdded')) {
        expect(within(row).getByText(/^(processing|routing)$/).tagName).toBe('B');
        expect(row.textContent).not.toMatch(/p-/);
      }
    });

    it('names an unnamed pipeline at the end of a new line by its node', () => {
      renderModal({
        savedUnit: empty,
        unsavedUnit: wired,
        changes: [
          {
            kind: 'connection',
            op: 'added',
            from: line.from,
            to: { kind: 'pipeline', pipelineId: 'p-c' },
          },
          {
            kind: 'connection',
            op: 'added',
            from: { kind: 'source', id: 'src2' },
            to: { kind: 'pipeline', pipelineId: 'p-eu' },
          },
          {
            kind: 'connection',
            op: 'added',
            from: { kind: 'pipeline', pipelineId: 'p-c' },
            to: { kind: 'destination', id: 'es' },
          },
        ],
      });
      expect(rowTexts('streamsCanvasReviewAdded')).toEqual([
        'Connected US Store to processing before logs-default',
        'Connected EU Store to routing',
        'Connected processing to logs-default',
      ]);
    });
  });

  describe('removed processing of a rule after the rules moved', () => {
    const hotRule = {
      when: 'attributes.tier == "hot"',
      processors: ['hot-tag'],
      destinations: ['hot'],
    };
    const archiveRule = {
      when: 'attributes.tier == "cold"',
      processors: ['archive-tag'],
      destinations: ['archive'],
    };
    const archiveWithoutProcessors = { when: archiveRule.when, destinations: ['archive'] };
    const routedUnit = (routes: RouteRule[]): Unit => ({
      unit: {
        sources: [{ id: 'src', name: 'Retail', type: 'otlp', supported_telemetry: ['logs'] }],
        destinations: [
          { id: 'hot', name: 'Hot', type: 'elasticsearch', supported_telemetry: ['logs'] },
          { id: 'archive', name: 'Archive', type: 'elasticsearch', supported_telemetry: ['logs'] },
        ],
        pipelines: [
          {
            id: 'p-r',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['src'] },
              { name: 'routes', value: routes },
            ],
          },
        ],
      },
      ui_metadata: {},
    });

    it('names the destination the rule fed when the rules were swapped', () => {
      const saved = routedUnit([hotRule, archiveRule]);
      const unsaved = routedUnit([archiveWithoutProcessors, hotRule]);
      renderModal({
        savedUnit: saved,
        unsavedUnit: unsaved,
        changes: diffUnits(saved, unsaved),
      });
      expect(rowsOf('streamsCanvasReviewRemoved').map(({ textContent }) => textContent)).toEqual([
        'Removed processors before Archive',
      ]);
    });
  });

  it('blocks Save while a check fails', () => {
    renderModal({
      problems: [{ message: 'Source IDs must be unique.' }],
    });
    expect(screen.getByText('Source IDs must be unique.')).toBeInTheDocument();
    expect(orderOf('streamsCanvasReviewProblems', 'streamsCanvasReviewAdded')).toEqual([
      'streamsCanvasReviewProblems',
      'streamsCanvasReviewAdded',
    ]);
    expect(screen.getByTestId('streamsCanvasReviewSave')).toBeDisabled();
  });

  it('lists only the diagnostics the Save error does not already say', () => {
    renderModal({
      error: new Error('bad condition; invalid fields'),
      diagnostics: ['bad condition', 'Connect the routing node'],
    });
    const callout = screen.getByTestId('streamsCanvasReviewSaveError');
    expect(within(callout).getByText('bad condition; invalid fields')).toBeInTheDocument();
    expect(within(callout).queryByText('bad condition')).not.toBeInTheDocument();
    expect(
      within(callout)
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent)
    ).toEqual(['Connect the routing node']);
  });

  describe('server check', () => {
    const saveButton = () => screen.getByTestId('streamsCanvasReviewSave');
    const CALLOUTS = [
      'streamsCanvasReviewSaveError',
      'streamsCanvasReviewProblems',
      'streamsCanvasReviewCheckErrors',
      'streamsCanvasReviewCheckWarnings',
    ];

    it('shows the Save button loading and disabled while the check runs', () => {
      renderModal({ check: { status: 'running' } });
      expect(within(saveButton()).getByRole('progressbar')).toBeInTheDocument();
      expect(saveButton()).toBeDisabled();
      expect(orderOf(...CALLOUTS)).toEqual([]);
    });

    it.each<{ name: string; check: UnitReviewCheck }>([
      { name: 'finds nothing', check: { status: 'valid', warnings: [] } },
      { name: 'could not run', check: { status: 'unavailable' } },
    ])('adds nothing to the review and lets Save run when the check $name', ({ check }) => {
      renderModal({ check });
      expect(orderOf(...CALLOUTS)).toEqual([]);
      expect(saveButton()).toBeEnabled();
    });

    it('shows warnings without blocking Save', () => {
      renderModal({ check: { status: 'valid', warnings: ['Slow condition'] } });
      const callout = within(screen.getByTestId('streamsCanvasReviewCheckWarnings'));
      expect(callout.getByText('You can save, but check these')).toBeInTheDocument();
      expect(callout.getByText('Slow condition')).toBeInTheDocument();
      expect(saveButton()).toBeEnabled();
    });

    it('blocks Save on errors and puts the callouts above the changes, save error first', () => {
      renderModal({
        error: new Error('Rejected'),
        check: { status: 'invalid', errors: ['bad condition'], warnings: ['Slow condition'] },
      });
      const errors = screen.getByTestId('streamsCanvasReviewCheckErrors');
      expect(within(errors).getByText('Fix these before saving')).toBeInTheDocument();
      expect(within(errors).getByText('bad condition')).toBeInTheDocument();
      const warnings = screen.getByTestId('streamsCanvasReviewCheckWarnings');
      expect(within(warnings).getByText('Slow condition')).toBeInTheDocument();
      expect(within(warnings).getByText('Warnings')).toBeInTheDocument();
      expect(within(warnings).queryByText('You can save, but check these')).not.toBeInTheDocument();
      expect(orderOf(...CALLOUTS, 'streamsCanvasReviewAdded')).toEqual([
        'streamsCanvasReviewSaveError',
        'streamsCanvasReviewCheckErrors',
        'streamsCanvasReviewCheckWarnings',
        'streamsCanvasReviewAdded',
      ]);
      expect(saveButton()).toBeDisabled();
    });
  });

  describe('saved Map changed', () => {
    const SAVED_UNIT_CHANGED_TEXT =
      'Someone else may have saved changes, or an earlier save of yours may have gone through. Save anyway replaces the saved Map with your version. Reload Map lets you discard your changes and load the saved Map.';
    const conflictAt = (digit: string): UnitConflict => ({ currentRevision: digit.repeat(64) });
    const staleCheck = (conflict: UnitConflict): UnitReviewCheck => ({
      status: 'valid',
      warnings: [],
      conflict,
    });
    const warning = () => screen.getByTestId('streamsCanvasReviewSavedUnitChanged');
    const saveButton = () => screen.getByTestId('streamsCanvasReviewSave');
    const reloadButton = () => screen.getByTestId('streamsCanvasReviewReload');

    it('keeps the changes and offers Cancel, Reload Map and Save anyway', () => {
      const conflict = conflictAt('2');
      const { onSave, onSaveAnyway, onReload } = renderModal({
        conflict,
        check: staleCheck(conflict),
      });

      expect(within(warning()).getByText('The saved Map has changed')).toBeInTheDocument();
      expect(within(warning()).getByText(SAVED_UNIT_CHANGED_TEXT)).toBeInTheDocument();
      expect(rowsOf('streamsCanvasReviewAdded')).toHaveLength(2);
      expect(rowsOf('streamsCanvasReviewRemoved')).toHaveLength(1);
      expect(screen.getByTestId('streamsCanvasReviewCancel')).toBeEnabled();
      expect(reloadButton()).toHaveTextContent('Reload Map');
      expect(saveButton()).toHaveTextContent('Save anyway');
      expect(saveButton()).toBeEnabled();

      fireEvent.click(saveButton());
      expect(onSaveAnyway).toHaveBeenCalledTimes(1);
      expect(onSaveAnyway.mock.calls[0]).toHaveLength(1);
      expect(onSaveAnyway.mock.calls[0][0]).toBe(conflict);
      expect(onSave).not.toHaveBeenCalled();

      fireEvent.click(reloadButton());
      expect(onReload).toHaveBeenCalledWith();
    });

    it('offers the usual Save, called with no arguments, when no change is known', () => {
      const { onSave, onSaveAnyway } = renderModal({ check: { status: 'unavailable' } });

      expect(screen.queryByTestId('streamsCanvasReviewSavedUnitChanged')).not.toBeInTheDocument();
      expect(screen.queryByTestId('streamsCanvasReviewReload')).not.toBeInTheDocument();
      expect(saveButton()).toHaveTextContent('Save changes');
      fireEvent.click(saveButton());
      expect(onSave).toHaveBeenCalledWith();
      expect(onSaveAnyway).not.toHaveBeenCalled();
    });

    it('names and announces each further change and asks for another click', () => {
      const [r2, r3, r4] = [conflictAt('2'), conflictAt('3'), conflictAt('4')];
      const { onSaveAnyway, rerender } = renderModal({ conflict: r2, check: staleCheck(r2) });
      fireEvent.click(saveButton());
      const first = warning();

      rerender({ conflict: r3 });
      expect(
        within(warning()).getByText('The Map changed again. Confirm before saving.')
      ).toBeInTheDocument();
      expect(within(warning()).getByText(SAVED_UNIT_CHANGED_TEXT)).toBeInTheDocument();
      // A new callout announces itself on mount, so each change is read out.
      expect(warning()).not.toBe(first);
      expect(onSaveAnyway).toHaveBeenCalledTimes(1);

      fireEvent.click(saveButton());
      const second = warning();
      rerender({ conflict: r4 });
      expect(warning()).not.toBe(second);
      expect(onSaveAnyway.mock.calls.map(([conflict]) => conflict)).toEqual([r2, r3]);
    });

    it.each<{ name: string; props: Partial<UnitReviewModalProps> }>([
      {
        name: 'the browser checks fail',
        props: { problems: [{ message: 'Source IDs must be unique.' }] },
      },
      { name: 'nothing changed', props: { changes: [] } },
      { name: 'the server check runs', props: { check: { status: 'running' } } },
      {
        name: 'the stale verdict has errors',
        props: {
          check: {
            status: 'invalid',
            errors: ['bad condition'],
            warnings: [],
            conflict: conflictAt('2'),
          },
        },
      },
      {
        name: 'the server check is refused',
        props: { check: { status: 'invalid', errors: ['Missing privileges'], warnings: [] } },
      },
    ])('keeps Save anyway disabled and Reload available when $name', ({ props }) => {
      renderModal({ conflict: conflictAt('2'), ...props });

      expect(warning()).toBeInTheDocument();
      expect(saveButton()).toHaveTextContent('Save anyway');
      expect(saveButton()).toBeDisabled();
      expect(reloadButton()).toBeEnabled();
    });

    it('holds every choice while a Save runs', () => {
      const conflict = conflictAt('2');
      renderModal({ conflict, check: staleCheck(conflict), isSaving: true });

      expect(saveButton()).toBeDisabled();
      expect(reloadButton()).toBeDisabled();
      expect(screen.getByTestId('streamsCanvasReviewCancel')).toBeDisabled();
    });

    it('holds Reload and Save anyway while the Map reloads', () => {
      const conflict = conflictAt('2');
      renderModal({ conflict, check: staleCheck(conflict), isReloading: true });

      expect(reloadButton()).toBeDisabled();
      expect(saveButton()).toBeDisabled();
    });

    it('holds Reload whenever the Reload of the Map warning waits', () => {
      const conflict = conflictAt('2');
      renderModal({ conflict, check: staleCheck(conflict), isReloadBusy: true });

      expect(reloadButton()).toBeDisabled();
      expect(saveButton()).toBeEnabled();
    });

    it('shows a failed Save and the check errors next to the warning', () => {
      const conflict = conflictAt('2');
      renderModal({
        conflict,
        check: { status: 'invalid', errors: ['bad condition'], warnings: [], conflict },
        error: new Error('Failed to fetch'),
        diagnostics: ['Connect the routing node'],
      });

      expect(
        orderOf(
          'streamsCanvasReviewSaveError',
          'streamsCanvasReviewSavedUnitChanged',
          'streamsCanvasReviewCheckErrors',
          'streamsCanvasReviewAdded'
        )
      ).toEqual([
        'streamsCanvasReviewSaveError',
        'streamsCanvasReviewSavedUnitChanged',
        'streamsCanvasReviewCheckErrors',
        'streamsCanvasReviewAdded',
      ]);
      expect(
        within(screen.getByTestId('streamsCanvasReviewSaveError')).getByText(
          'Connect the routing node'
        )
      ).toBeInTheDocument();
    });
  });
});
