/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiSuperSelectOption } from '@elastic/eui';
import {
  EuiAccordion,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiRange,
  EuiSpacer,
  EuiSuperSelect,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import type { LevelId } from '../../graph/levels';
import { getShapePath } from '../../graph/shapes/shape_path';
import { useDiscoveryGraphSettings } from '../settings_context';
import { NODE_SHAPE_IDS, type NodeShapeId } from '../types';

const NODE_SHAPE_ID_SET: ReadonlySet<string> = new Set(NODE_SHAPE_IDS);

const isNodeShapeId = (value: string): value is NodeShapeId => NODE_SHAPE_ID_SET.has(value);

const shapeLabel = (shape: NodeShapeId): string => {
  switch (shape) {
    case 'circle':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapeCircle', {
        defaultMessage: 'Circle',
      });
    case 'roundedSquare':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.geometry.shapeRoundedSquare',
        { defaultMessage: 'Rounded square' }
      );
    case 'square':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapeSquare', {
        defaultMessage: 'Square',
      });
    case 'diamond':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapeDiamond', {
        defaultMessage: 'Diamond',
      });
    case 'triangle':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapeTriangle', {
        defaultMessage: 'Triangle',
      });
    case 'pentagon':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapePentagon', {
        defaultMessage: 'Pentagon',
      });
    case 'hexagon':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapeHexagon', {
        defaultMessage: 'Hexagon',
      });
    case 'octagon':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapeOctagon', {
        defaultMessage: 'Octagon',
      });
    case 'star':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapeStar', {
        defaultMessage: 'Star',
      });
    case 'blob':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapeBlob', {
        defaultMessage: 'Organic blob',
      });
  }
};

interface BlobPreviewParams {
  blobLobes: number;
  blobIrregularity: number;
}

const shapePathForPreview = (shape: NodeShapeId, blobPreview: BlobPreviewParams): string => {
  if (shape === 'blob') {
    return getShapePath('blob', {
      seed: 'preview',
      blobLobes: blobPreview.blobLobes,
      blobIrregularity: blobPreview.blobIrregularity,
    });
  }
  return getShapePath(shape);
};

const ShapePreview = ({
  shape,
  blobPreview,
}: {
  shape: NodeShapeId;
  blobPreview: BlobPreviewParams;
}): React.ReactElement => (
  <svg viewBox="0 0 100 100" width={16} height={16} aria-hidden>
    <path d={shapePathForPreview(shape, blobPreview)} fill="currentColor" />
  </svg>
);

const shapeOptionDisplay = (
  shape: NodeShapeId,
  blobPreview: BlobPreviewParams
): React.ReactElement => (
  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
    <EuiFlexItem grow={false}>
      <ShapePreview shape={shape} blobPreview={blobPreview} />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>{shapeLabel(shape)}</EuiFlexItem>
  </EuiFlexGroup>
);

const levelGroupHeading = (level: LevelId): string => {
  switch (level) {
    case 'group':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.groupHeading', {
        defaultMessage: 'Group',
      });
    case 'type':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.typeHeading', {
        defaultMessage: 'Type',
      });
    case 'ki':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.kiHeading', {
        defaultMessage: 'Knowledge document',
      });
  }
};

const LEVEL_SHAPE_FIELDS: readonly LevelId[] = ['group', 'type', 'ki'];

const borderWidthTestSubj = (level: LevelId): string => {
  switch (level) {
    case 'group':
      return 'contextDiscoveryGraphSettingsGeometryGroupBorderWidth';
    case 'type':
      return 'contextDiscoveryGraphSettingsGeometryTypeBorderWidth';
    case 'ki':
      return 'contextDiscoveryGraphSettingsGeometryKiBorderWidth';
  }
};

const useShapeOptions = ({
  blobLobes,
  blobIrregularity,
}: BlobPreviewParams): Array<EuiSuperSelectOption<NodeShapeId>> =>
  useMemo(
    () =>
      NODE_SHAPE_IDS.map((shape) => ({
        value: shape,
        inputDisplay: shapeOptionDisplay(shape, { blobLobes, blobIrregularity }),
        dropdownDisplay: shapeOptionDisplay(shape, { blobLobes, blobIrregularity }),
      })),
    [blobLobes, blobIrregularity]
  );

interface LevelShapesGroupProps {
  level: LevelId;
  shapeOptions: Array<EuiSuperSelectOption<NodeShapeId>>;
  selectedShape: NodeShapeId;
  borderWidth: number;
  onShapeChange: (level: LevelId, value: string) => void;
  onBorderWidthChange: (level: LevelId, value: number) => void;
  kiDotSizeRatio?: number;
  onKiDotSizeChange?: (value: number) => void;
}

const LevelShapesGroup = ({
  level,
  shapeOptions,
  selectedShape,
  borderWidth,
  onShapeChange,
  onBorderWidthChange,
  kiDotSizeRatio,
  onKiDotSizeChange,
}: LevelShapesGroupProps): React.ReactElement => (
  <>
    <EuiTitle size="xxs">
      <h4>{levelGroupHeading(level)}</h4>
    </EuiTitle>
    <EuiSpacer size="s" />

    <EuiFormRow
      label={i18n.translate('xpack.contextEngine.discoveryGraph.settings.geometry.shapeLabel', {
        defaultMessage: 'Shape',
      })}
      display="rowCompressed"
      fullWidth
    >
      <EuiSuperSelect
        options={shapeOptions}
        valueOfSelected={selectedShape}
        onChange={(value) => onShapeChange(level, value)}
        fullWidth
        data-test-subj={`contextDiscoveryGraphSettingsGeometry${level.charAt(0).toUpperCase()}${level.slice(1)}Shape`}
      />
    </EuiFormRow>

    <EuiSpacer size="m" />

    <EuiFormRow
      label={i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.geometry.borderWidthLabel',
        { defaultMessage: 'Border width' }
      )}
      helpText={i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.geometry.borderWidthHelp',
        { defaultMessage: 'Screen pixels. 0 hides the border.' }
      )}
      display="rowCompressed"
      fullWidth
    >
      <EuiRange
        min={0}
        max={6}
        step={0.5}
        value={borderWidth}
        onChange={(e) => {
          onBorderWidthChange(level, Number(e.currentTarget.value));
        }}
        showInput
        showLabels
        data-test-subj={borderWidthTestSubj(level)}
      />
    </EuiFormRow>

    {level === 'ki' && kiDotSizeRatio !== undefined && onKiDotSizeChange !== undefined ? (
      <>
        <EuiSpacer size="m" />
        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.kiDotSizeRatioLabel',
            { defaultMessage: 'Dot size' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.kiDotSizeRatioHelp',
            {
              defaultMessage: 'Diameter of the dot as a fraction of its slot.',
            }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0.02}
            max={1}
            step={0.01}
            value={kiDotSizeRatio}
            onChange={(e) => {
              onKiDotSizeChange(Number(e.currentTarget.value));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsGeometryKiDotSizeRatio"
          />
        </EuiFormRow>
      </>
    ) : null}

    <EuiSpacer size="l" />
  </>
);

export const GeometrySection = (): React.ReactElement => {
  const blobShapeAccordionId = useGeneratedHtmlId({
    prefix: 'contextDiscoveryGraphSettingsGeometryBlobShape',
  });
  const { settings, setSettings } = useDiscoveryGraphSettings();
  const { geometry } = settings;
  const blobPreview = useMemo(
    () => ({
      blobLobes: geometry.blobLobes,
      blobIrregularity: geometry.blobIrregularity,
    }),
    [geometry.blobIrregularity, geometry.blobLobes]
  );
  const shapeOptions = useShapeOptions(blobPreview);

  const setLevelShape = (level: LevelId, value: string): void => {
    if (!isNodeShapeId(value)) {
      return;
    }
    setSettings((previous) => ({
      ...previous,
      geometry: {
        ...previous.geometry,
        shapes: { ...previous.geometry.shapes, [level]: value },
      },
    }));
  };

  const setLevelBorderWidth = (level: LevelId, value: number): void => {
    setSettings((previous) => ({
      ...previous,
      geometry: {
        ...previous.geometry,
        borderWidths: { ...previous.geometry.borderWidths, [level]: value },
      },
    }));
  };

  return (
    <>
      {LEVEL_SHAPE_FIELDS.map((level) => (
        <LevelShapesGroup
          key={level}
          level={level}
          shapeOptions={shapeOptions}
          selectedShape={geometry.shapes[level]}
          borderWidth={geometry.borderWidths[level]}
          onShapeChange={setLevelShape}
          onBorderWidthChange={setLevelBorderWidth}
          kiDotSizeRatio={level === 'ki' ? geometry.kiDotSizeRatio : undefined}
          onKiDotSizeChange={
            level === 'ki'
              ? (value) => {
                  setSettings((previous) => ({
                    ...previous,
                    geometry: { ...previous.geometry, kiDotSizeRatio: value },
                  }));
                }
              : undefined
          }
        />
      ))}

      <EuiAccordion
        id={blobShapeAccordionId}
        initialIsOpen={false}
        paddingSize="s"
        buttonContent={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.geometry.blobShapeAccordionTitle',
          { defaultMessage: 'Organic blob shape' }
        )}
        data-test-subj="contextDiscoveryGraphSettingsGeometryBlobShapeAccordion"
      >
        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobLobesLabel',
            { defaultMessage: 'Bumps' }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={3}
            max={12}
            step={1}
            value={geometry.blobLobes}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                geometry: { ...previous.geometry, blobLobes: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsGeometryBlobLobes"
          />
        </EuiFormRow>

        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobIrregularityLabel',
            { defaultMessage: 'Wobble' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobIrregularityHelp',
            { defaultMessage: '0 is a plain circle. 1 is very wobbly.' }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0}
            max={1}
            step={0.05}
            value={geometry.blobIrregularity}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                geometry: { ...previous.geometry, blobIrregularity: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsGeometryBlobIrregularity"
          />
        </EuiFormRow>
      </EuiAccordion>
    </>
  );
};
