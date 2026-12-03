/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import type { Unit } from '../../../../services/unit_repository';
import type { UnitChange } from '../../../../services/unit_changes';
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
  );
  return { onSave, onCancel };
};

describe('UnitReviewModal', () => {
  it('groups the changes and explains a new source', () => {
    renderModal();
    const added = within(screen.getByTestId('streamsCanvasReviewAdded'));
    expect(added.getByText('New source US Store')).toBeInTheDocument();
    expect(added.getByText('Already created. Saving keeps it.')).toBeInTheDocument();
    expect(added.getByText('Connected US Store to logs-default')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('streamsCanvasReviewRemoved')).getByText(
        'Removed destination archive'
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('streamsCanvasReviewNoProblems')).toBeInTheDocument();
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
