/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiSuperSelectOption } from '@elastic/eui';
import {
  EuiAccordion,
  EuiButtonEmpty,
  EuiFieldNumber,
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
import { NODE_SHAPE_IDS, type BlobSettings, type NodeShapeId } from '../types';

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

type BlobPreviewParams = BlobSettings;

const shapePathForPreview = (shape: NodeShapeId, blobPreview: BlobPreviewParams): string => {
  if (shape === 'blob') {
    return getShapePath('blob', { seed: 'preview', ...blobPreview });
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
  blobAngleJitter,
  blobRipples,
  blobSmoothness,
  blobSeed,
}: BlobPreviewParams): Array<EuiSuperSelectOption<NodeShapeId>> =>
  useMemo(
    () =>
      NODE_SHAPE_IDS.map((shape) => ({
        value: shape,
        inputDisplay: shapeOptionDisplay(shape, {
          blobLobes,
          blobIrregularity,
          blobAngleJitter,
          blobRipples,
          blobSmoothness,
          blobSeed,
        }),
        dropdownDisplay: shapeOptionDisplay(shape, {
          blobLobes,
          blobIrregularity,
          blobAngleJitter,
          blobRipples,
          blobSmoothness,
          blobSeed,
        }),
      })),
    [blobAngleJitter, blobIrregularity, blobLobes, blobRipples, blobSeed, blobSmoothness]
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
  const { blobLobes, blobIrregularity, blobAngleJitter, blobRipples, blobSmoothness, blobSeed } =
    geometry;
  const blobPreview = useMemo(
    () => ({
      blobLobes,
      blobIrregularity,
      blobAngleJitter,
      blobRipples,
      blobSmoothness,
      blobSeed,
    }),
    [blobAngleJitter, blobIrregularity, blobLobes, blobRipples, blobSeed, blobSmoothness]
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
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobLobesHelp',
            { defaultMessage: 'How many rounded lobes the outline has.' }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={3}
            max={16}
            step={1}
            value={blobLobes}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                geometry: { ...previous.geometry, blobLobes: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsGeometryBlobBumps"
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
            { defaultMessage: 'How deep the lobes cut in. 0 is a plain circle.' }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0}
            max={1}
            step={0.05}
            value={blobIrregularity}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                geometry: { ...previous.geometry, blobIrregularity: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsGeometryBlobWobble"
          />
        </EuiFormRow>

        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobAngleJitterLabel',
            { defaultMessage: 'Uneven spacing' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobAngleJitterHelp',
            {
              defaultMessage:
                '0 spaces lobes evenly around the outline. Higher values make some lobes wider than others.',
            }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0}
            max={1}
            step={0.05}
            value={blobAngleJitter}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                geometry: { ...previous.geometry, blobAngleJitter: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsGeometryBlobUnevenSpacing"
          />
        </EuiFormRow>

        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobRipplesLabel',
            { defaultMessage: 'Edge ripples' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobRipplesHelp',
            {
              defaultMessage:
                'Small extra waves along the edge between lobes. 0 keeps edges smooth.',
            }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0}
            max={1}
            step={0.05}
            value={blobRipples}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                geometry: { ...previous.geometry, blobRipples: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsGeometryBlobEdgeRipples"
          />
        </EuiFormRow>

        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobSmoothnessLabel',
            { defaultMessage: 'Smoothness' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobSmoothnessHelp',
            {
              defaultMessage:
                '0 draws straight edges between points. 1 is a smooth curve. Higher is looser.',
            }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0}
            max={1.5}
            step={0.05}
            value={blobSmoothness}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                geometry: { ...previous.geometry, blobSmoothness: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsGeometryBlobSmoothness"
          />
        </EuiFormRow>

        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobSeedLabel',
            { defaultMessage: 'Variation' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.geometry.blobSeedHelp',
            { defaultMessage: 'Changing this reshuffles every blob outline.' }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem>
              <EuiFieldNumber
                min={0}
                max={9999}
                step={1}
                value={blobSeed}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  if (Number.isNaN(parsed)) {
                    return;
                  }
                  const clamped = Math.min(9999, Math.max(0, Math.trunc(parsed)));
                  setSettings((previous) => ({
                    ...previous,
                    geometry: { ...previous.geometry, blobSeed: clamped },
                  }));
                }}
                data-test-subj="contextDiscoveryGraphSettingsGeometryBlobSeed"
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                iconType="refresh"
                onClick={() => {
                  setSettings((previous) => ({
                    ...previous,
                    geometry: {
                      ...previous.geometry,
                      blobSeed: Math.floor(Math.random() * 10000),
                    },
                  }));
                }}
                data-test-subj="contextDiscoveryGraphSettingsGeometryBlobShuffle"
              >
                {i18n.translate(
                  'xpack.contextEngine.discoveryGraph.settings.geometry.blobSeedShuffle',
                  { defaultMessage: 'Shuffle' }
                )}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFormRow>
      </EuiAccordion>
    </>
  );
};
