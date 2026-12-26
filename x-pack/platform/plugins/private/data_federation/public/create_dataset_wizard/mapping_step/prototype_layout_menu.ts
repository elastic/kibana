/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppHeaderMenu } from '@kbn/app-header';

import type { PreviewMode } from './mapping_editor';

export type StepLayout = 'current' | 'new' | 'new-persistent';
export type PreviewView = 'table' | 'transposed' | 'document';

interface PrototypeOption<T extends string> {
  id: T;
  label: string;
}

const STEP_LAYOUT_OPTIONS: ReadonlyArray<PrototypeOption<StepLayout>> = [
  { id: 'current', label: 'Current layout' },
  { id: 'new', label: 'New layout' },
  { id: 'new-persistent', label: 'New layout (always show fix schema)' },
];

const PREVIEW_MODE_OPTIONS: ReadonlyArray<PrototypeOption<PreviewMode>> = [
  { id: 'inline', label: '2 column' },
  { id: 'stacked', label: 'Stacked' },
  { id: 'flyout', label: 'Flyout' },
  { id: 'integrated', label: 'Integrated' },
  { id: 'integrated-import', label: 'Integrated (import button)' },
  { id: 'integrated-import-mapped', label: 'Integrated (import maps all)' },
];

const PREVIEW_VIEW_OPTIONS: ReadonlyArray<PrototypeOption<PreviewView>> = [
  { id: 'table', label: 'View 1: Documents as rows' },
  { id: 'transposed', label: 'View 2: Documents as columns' },
  { id: 'document', label: 'View 3: One document at a time' },
];

interface PrototypeLayoutMenuParams {
  stepLayout: StepLayout;
  onStepLayoutChange: (layout: StepLayout) => void;
  previewMode: PreviewMode;
  onPreviewModeChange: (mode: PreviewMode) => void;
}

/** Prototype-only app header menu for trying out the Schema step layouts. */
export const getPrototypeLayoutMenu = ({
  stepLayout,
  onStepLayoutChange,
  previewMode,
  onPreviewModeChange,
}: PrototypeLayoutMenuParams): AppHeaderMenu => ({
  items: [
    {
      id: 'dataFederationStepLayout',
      label: 'Step layout',
      iconType: 'presentation',
      testId: 'dataFederationStepLayoutToggle',
      items: STEP_LAYOUT_OPTIONS.map(({ id, label }) => ({
        id: `dataFederationStepLayout-${id}`,
        label,
        iconType: id === stepLayout ? 'check' : 'empty',
        isSelected: id === stepLayout,
        run: () => onStepLayoutChange(id),
      })),
    },
    {
      id: 'dataFederationPreviewMode',
      label: 'Preview layout',
      iconType: 'listBullet',
      testId: 'dataFederationPreviewModeToggle',
      items: PREVIEW_MODE_OPTIONS.map(({ id, label }) => ({
        id: `dataFederationPreviewMode-${id}`,
        label,
        iconType: id === previewMode ? 'check' : 'empty',
        isSelected: id === previewMode,
        run: () => onPreviewModeChange(id),
      })),
    },
  ],
});

interface PrototypePreviewViewMenuParams {
  previewView: PreviewView;
  onPreviewViewChange: (view: PreviewView) => void;
}

/** Prototype-only app header menu for trying out the Preview step views. */
export const getPrototypePreviewViewMenu = ({
  previewView,
  onPreviewViewChange,
}: PrototypePreviewViewMenuParams): AppHeaderMenu => ({
  items: [
    {
      id: 'dataFederationPreviewView',
      label: 'Preview view',
      iconType: 'table',
      testId: 'dataFederationPreviewViewToggle',
      items: PREVIEW_VIEW_OPTIONS.map(({ id, label }) => ({
        id: `dataFederationPreviewView-${id}`,
        label,
        iconType: id === previewView ? 'check' : 'empty',
        isSelected: id === previewView,
        run: () => onPreviewViewChange(id),
      })),
    },
  ],
});
