/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import {
  createDefaultUnit,
  type UnitConflict,
  type UnitPersistOptions,
} from '../../../../services/unit_repository';
import { diffUnits } from '../../../../services/unit_changes';
import { getUnitSources, withUnitSources } from '../../../streams_layout/sources/source_models';
import { SAVED_UNIT_POLL_INTERVAL_MS } from './canvas_constants';
import { SavedUnitChangedCallout } from './saved_unit_changed_callout';
import { UnitDiscardModal } from './unit_discard_modal';
import { UnitReviewModal } from './unit_review_modal';
import { useUnitReload, useUnitReview } from './use_unit_review';
import type { UnitReviewCheck } from './use_unit_review_check';
import { isSavedUnitReloadBusy, useSavedUnitWarning } from './use_saved_unit_watch';

const TITLE = 'The saved Map has changed';
const TEXT = 'Reload the Map to see the latest saved version.';
const UNSAVED_TEXT = 'Your changes are based on an older version. Reloading discards them.';

const callout = () => screen.getByTestId('streamsCanvasSavedUnitChanged');
const calloutReload = () => screen.getByTestId('streamsCanvasSavedUnitChangedReload');

describe('SavedUnitChangedCallout', () => {
  const renderCallout = ({
    hasUnsavedChanges = false,
    isBusy = false,
  }: { hasUnsavedChanges?: boolean; isBusy?: boolean } = {}) => {
    const onReload = jest.fn();
    render(
      <I18nProvider>
        <SavedUnitChangedCallout
          hasUnsavedChanges={hasUnsavedChanges}
          isBusy={isBusy}
          onReload={onReload}
        />
      </I18nProvider>
    );
    return { onReload };
  };

  it('offers Reload on a Map without changes, which is how a read-only Map always is', () => {
    const { onReload } = renderCallout();

    expect(within(callout()).getByText(TITLE)).toBeInTheDocument();
    expect(within(callout()).getByText(TEXT)).toBeInTheDocument();
    expect(within(callout()).queryByText(UNSAVED_TEXT)).not.toBeInTheDocument();
    expect(calloutReload()).toHaveTextContent('Reload Map');
    expect(calloutReload()).toBeEnabled();

    fireEvent.click(calloutReload());
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(onReload).toHaveBeenCalledWith();
  });

  it('warns that reloading discards the unsaved changes', () => {
    renderCallout({ hasUnsavedChanges: true });

    expect(within(callout()).getByText(TITLE)).toBeInTheDocument();
    expect(within(callout()).getByText(UNSAVED_TEXT)).toBeInTheDocument();
    expect(within(callout()).queryByText(TEXT)).not.toBeInTheDocument();
    expect(calloutReload()).toBeEnabled();
  });

  it('holds Reload while the Map is busy', () => {
    const { onReload } = renderCallout({ hasUnsavedChanges: true, isBusy: true });

    expect(calloutReload()).toBeDisabled();
    fireEvent.click(calloutReload());
    expect(onReload).not.toHaveBeenCalled();
  });
});

describe('the saved Map change on the Map', () => {
  const R2 = '2'.repeat(64);
  const R3 = '3'.repeat(64);
  const saved = createDefaultUnit();
  const edited = withUnitSources(saved, [
    ...getUnitSources(saved),
    { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
  ]);
  const changes = diffUnits(saved, edited);

  interface MapProps {
    hasUnsavedChanges: boolean;
    check: UnitReviewCheck;
    saveConflict?: UnitConflict;
    readOnly: boolean;
    hasRoutingOrProcessingFlyout: boolean;
    getStoredUnitChange: (signal: AbortSignal) => Promise<UnitConflict | undefined>;
    saveUnit: (options?: UnitPersistOptions) => boolean;
    reloadUnit: () => boolean;
  }

  // The callout, the review and the reload confirmation, through the code the Map page uses.
  const MapUnderTest = ({
    hasUnsavedChanges,
    check,
    saveConflict,
    readOnly,
    hasRoutingOrProcessingFlyout,
    getStoredUnitChange,
    saveUnit,
    reloadUnit,
  }: MapProps) => {
    const review = useUnitReview({
      saveUnit,
      isSaving: false,
      hasUnsavedChanges,
      savedUnit: saved,
      saveConflict,
      saveError: undefined,
      discardBeforeLeaving: async () => undefined,
    });
    const { savedUnitChange, reviewConflict } = useSavedUnitWarning({
      getStoredUnitChange,
      savedUnit: saved,
      canWatchSavedUnit: true,
      isReviewOpen: review.isReviewOpen,
      reviewCheck: check,
      refusedConflict: review.refusedConflict,
    });
    const reload = useUnitReload({
      hasUnsavedChanges,
      isReloading: false,
      reloadUnit,
      closeReview: review.closeReview,
    });
    const isReloadBusy = isSavedUnitReloadBusy({
      isUnitBusy: false,
      canWatchSavedUnit: true,
      readOnly,
      hasRoutingOrProcessingFlyout,
    });
    return (
      <I18nProvider>
        {savedUnitChange !== undefined ? (
          <SavedUnitChangedCallout
            hasUnsavedChanges={hasUnsavedChanges}
            isBusy={isReloadBusy}
            onReload={reload.requestReload}
          />
        ) : null}
        <button type="button" onClick={review.openReview}>
          Open review
        </button>
        {review.isReviewOpen ? (
          <UnitReviewModal
            changes={changes}
            savedUnit={saved}
            unsavedUnit={edited}
            problems={[]}
            isSaving={false}
            isReloading={false}
            isReloadBusy={isReloadBusy}
            diagnostics={[]}
            check={check}
            conflict={reviewConflict}
            onCancel={review.closeReview}
            onSave={review.saveFromReview}
            onSaveAnyway={review.saveAnywayFromReview}
            onReload={reload.requestReload}
          />
        ) : null}
        {reload.isReloadConfirmOpen ? (
          <UnitDiscardModal
            mode="reload"
            changeCount={changes.length}
            isDiscarding={false}
            onCancel={reload.cancelReload}
            onDiscard={reload.confirmReload}
          />
        ) : null}
      </I18nProvider>
    );
  };

  const advance = (ms: number) =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });

  const renderChangedMap = async ({
    found = { currentRevision: R2 },
    ...props
  }: Partial<Omit<MapProps, 'getStoredUnitChange' | 'saveUnit' | 'reloadUnit'>> & {
    found?: UnitConflict;
  } = {}) => {
    const storedChange: { current: UnitConflict | undefined } = { current: found };
    const getStoredUnitChange = jest.fn(async () => storedChange.current);
    const saveUnit = jest.fn<boolean, [UnitPersistOptions?]>(() => true);
    const reloadUnit = jest.fn(() => true);
    render(
      <MapUnderTest
        hasUnsavedChanges
        check={{ status: 'unavailable' }}
        readOnly={false}
        hasRoutingOrProcessingFlyout={false}
        {...props}
        getStoredUnitChange={getStoredUnitChange}
        saveUnit={saveUnit}
        reloadUnit={reloadUnit}
      />
    );
    await advance(SAVED_UNIT_POLL_INTERVAL_MS);
    expect(callout()).toBeInTheDocument();
    return { storedChange, getStoredUnitChange, saveUnit, reloadUnit };
  };

  const reviewWarning = () => screen.queryByTestId('streamsCanvasReviewSavedUnitChanged');
  const reviewSave = () => screen.getByTestId('streamsCanvasReviewSave');

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('asks the shared reload confirmation before Reload drops unsaved changes', async () => {
    const { reloadUnit } = await renderChangedMap();

    fireEvent.click(calloutReload());
    expect(screen.getByText('Discard and reload')).toBeInTheDocument();
    expect(reloadUnit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('streamsCanvasDiscardConfirm'));
    expect(reloadUnit).toHaveBeenCalledTimes(1);
  });

  it('reloads a Map without changes at once', async () => {
    const { reloadUnit } = await renderChangedMap({ hasUnsavedChanges: false });

    fireEvent.click(calloutReload());
    expect(screen.queryByTestId('streamsCanvasDiscardModal')).not.toBeInTheDocument();
    expect(reloadUnit).toHaveBeenCalledTimes(1);
  });

  it('offers Save anyway for the change a check found when the review check is unavailable', async () => {
    const { saveUnit } = await renderChangedMap({ check: { status: 'unavailable' } });

    fireEvent.click(screen.getByText('Open review'));
    expect(reviewWarning()).toBeInTheDocument();
    expect(reviewSave()).toHaveTextContent('Save anyway');
    fireEvent.click(reviewSave());

    expect(saveUnit.mock.calls).toEqual([[{ confirmedRevision: R2 }]]);
  });

  it('keeps the revision the review confirms while the saved Map changes again under it', async () => {
    const { storedChange, getStoredUnitChange, saveUnit } = await renderChangedMap();
    fireEvent.click(screen.getByText('Open review'));

    storedChange.current = { currentRevision: R3 };
    await advance(SAVED_UNIT_POLL_INTERVAL_MS * 3);
    expect(getStoredUnitChange).toHaveBeenCalledTimes(1);
    fireEvent.click(reviewSave());

    expect(saveUnit.mock.calls).toEqual([[{ confirmedRevision: R2 }]]);
  });

  it.each([
    {
      name: 'holds Reload while a flyout can hold unapplied edits',
      readOnly: false,
      disabled: true,
    },
    {
      name: 'offers Reload with a flyout open on a read-only Map',
      readOnly: true,
      disabled: false,
    },
  ])('$name', async ({ readOnly, disabled }) => {
    await renderChangedMap({
      readOnly,
      hasUnsavedChanges: false,
      hasRoutingOrProcessingFlyout: true,
    });

    expect(calloutReload()).toHaveProperty('disabled', disabled);
  });

  it('confirms the newest change a check found, not an older refusal, when the review check is unavailable', async () => {
    const { saveUnit } = await renderChangedMap({
      saveConflict: { currentRevision: R2 },
      found: { currentRevision: R3 },
    });

    fireEvent.click(screen.getByText('Open review'));
    fireEvent.click(reviewSave());

    expect(saveUnit.mock.calls).toEqual([[{ confirmedRevision: R3 }]]);
  });

  it('lets a current review verdict replace the change a check found', async () => {
    const { saveUnit } = await renderChangedMap({ check: { status: 'valid', warnings: [] } });

    fireEvent.click(screen.getByText('Open review'));
    expect(reviewWarning()).not.toBeInTheDocument();
    fireEvent.click(reviewSave());

    expect(saveUnit.mock.calls).toEqual([[]]);
  });
});
