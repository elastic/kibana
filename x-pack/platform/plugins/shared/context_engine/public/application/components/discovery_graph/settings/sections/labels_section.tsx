/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFieldNumber,
  EuiFormRow,
  EuiRange,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import type { LevelId } from '../../graph/levels';
import { useDiscoveryGraphSettings } from '../settings_context';
import {
  LABEL_FONT_WEIGHTS,
  LABEL_POSITIONS,
  type LabelFontWeight,
  type LabelPosition,
} from '../types';

const LABEL_FONT_WEIGHT_SET: ReadonlySet<string> = new Set(LABEL_FONT_WEIGHTS);
const LABEL_POSITION_SET: ReadonlySet<string> = new Set(LABEL_POSITIONS);

const isLabelFontWeight = (value: string): value is LabelFontWeight =>
  LABEL_FONT_WEIGHT_SET.has(value);

const isLabelPosition = (value: string): value is LabelPosition => LABEL_POSITION_SET.has(value);

const MIN_SCREEN_FONT_PX_DEFAULT = 8;

const LEVEL_LABEL_FIELDS: readonly LevelId[] = ['group', 'type', 'ki'];

const levelGroupHeading = (level: LevelId): string => {
  switch (level) {
    case 'group':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.labels.groupHeading', {
        defaultMessage: 'Group',
      });
    case 'type':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.labels.typeHeading', {
        defaultMessage: 'Type',
      });
    case 'ki':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.labels.kiHeading', {
        defaultMessage: 'Knowledge document',
      });
  }
};

const labelPositionOptionText = (position: LabelPosition): string => {
  switch (position) {
    case 'inside':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.labels.positionOption.inside',
        { defaultMessage: 'Inside the shape' }
      );
    case 'above':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.labels.positionOption.above',
        { defaultMessage: 'Above the shape' }
      );
    case 'below':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.labels.positionOption.below',
        { defaultMessage: 'Below the shape' }
      );
  }
};

const positionTestSubj = (level: LevelId): string => {
  switch (level) {
    case 'group':
      return 'contextDiscoveryGraphSettingsLabelsPositionGroup';
    case 'type':
      return 'contextDiscoveryGraphSettingsLabelsPositionType';
    case 'ki':
      return 'contextDiscoveryGraphSettingsLabelsPositionKi';
  }
};

const fontSizeRatioTestSubj = (level: LevelId): string => {
  switch (level) {
    case 'group':
      return 'contextDiscoveryGraphSettingsLabelsFontSizeRatioGroup';
    case 'type':
      return 'contextDiscoveryGraphSettingsLabelsFontSizeRatioType';
    case 'ki':
      return 'contextDiscoveryGraphSettingsLabelsFontSizeRatioKi';
  }
};

const fontWeightLabel = (weight: LabelFontWeight): string => {
  switch (weight) {
    case 'regular':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.labels.fontWeight.regular',
        { defaultMessage: 'Regular' }
      );
    case 'medium':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.labels.fontWeight.medium',
        { defaultMessage: 'Medium' }
      );
    case 'semiBold':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.labels.fontWeight.semiBold',
        { defaultMessage: 'Semi bold' }
      );
    case 'bold':
      return i18n.translate('xpack.contextEngine.discoveryGraph.settings.labels.fontWeight.bold', {
        defaultMessage: 'Bold',
      });
  }
};

export const LabelsSection = (): React.ReactElement => {
  const { settings, setSettings } = useDiscoveryGraphSettings();
  const { labels } = settings;

  const labelPositionOptions = useMemo(
    () =>
      LABEL_POSITIONS.map((position) => ({
        value: position,
        text: labelPositionOptionText(position),
      })),
    []
  );

  const fontWeightOptions = useMemo(
    () =>
      LABEL_FONT_WEIGHTS.map((weight) => ({
        value: weight,
        text: fontWeightLabel(weight),
      })),
    []
  );

  const minFontAuto = labels.minScreenFontPx === undefined;

  const setLevelPosition = (level: LevelId, value: LabelPosition): void => {
    setSettings((previous) => ({
      ...previous,
      labels: {
        ...previous.labels,
        positions: { ...previous.labels.positions, [level]: value },
      },
    }));
  };

  const setLevelFontSizeRatio = (level: LevelId, value: number): void => {
    setSettings((previous) => ({
      ...previous,
      labels: {
        ...previous.labels,
        fontSizeRatios: { ...previous.labels.fontSizeRatios, [level]: value },
      },
    }));
  };

  return (
    <>
      <EuiTitle size="xxs">
        <h4>
          {i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.labels.positionAndContentHeading',
            { defaultMessage: 'Position and content' }
          )}
        </h4>
      </EuiTitle>
      <EuiSpacer size="s" />

      {LEVEL_LABEL_FIELDS.map((level) => (
        <React.Fragment key={`${level}-position`}>
          <EuiTitle size="xxs">
            <h4>{levelGroupHeading(level)}</h4>
          </EuiTitle>
          <EuiSpacer size="s" />

          <EuiFormRow
            label={i18n.translate(
              'xpack.contextEngine.discoveryGraph.settings.labels.positionLabel',
              { defaultMessage: 'Label position' }
            )}
            display="rowCompressed"
            fullWidth
          >
            <EuiSelect
              options={labelPositionOptions}
              value={labels.positions[level]}
              onChange={(e) => {
                const { value } = e.target;
                if (!isLabelPosition(value)) {
                  return;
                }
                setLevelPosition(level, value);
              }}
              data-test-subj={positionTestSubj(level)}
            />
          </EuiFormRow>

          <EuiSpacer size="l" />
        </React.Fragment>
      ))}

      <EuiFormRow display="columnCompressed" fullWidth>
        <EuiSwitch
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.labels.showCountLabel',
            {
              defaultMessage: 'Show count',
            }
          )}
          checked={labels.showCount}
          onChange={(e) => {
            setSettings((previous) => ({
              ...previous,
              labels: { ...previous.labels, showCount: e.target.checked },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsLabelsShowCount"
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFormRow display="columnCompressed" fullWidth>
        <EuiSwitch
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.labels.showKiLabelsLabel',
            { defaultMessage: 'Show knowledge document labels' }
          )}
          checked={labels.showKiLabels}
          onChange={(e) => {
            setSettings((previous) => ({
              ...previous,
              labels: { ...previous.labels, showKiLabels: e.target.checked },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsLabelsShowKiLabels"
        />
      </EuiFormRow>

      <EuiSpacer size="l" />

      <EuiTitle size="xxs">
        <h4>
          {i18n.translate('xpack.contextEngine.discoveryGraph.settings.labels.typographyHeading', {
            defaultMessage: 'Typography',
          })}
        </h4>
      </EuiTitle>
      <EuiSpacer size="s" />

      {LEVEL_LABEL_FIELDS.map((level) => (
        <React.Fragment key={`${level}-fontSize`}>
          <EuiTitle size="xxs">
            <h4>{levelGroupHeading(level)}</h4>
          </EuiTitle>
          <EuiSpacer size="s" />

          <EuiFormRow
            label={i18n.translate(
              'xpack.contextEngine.discoveryGraph.settings.labels.fontSizeRatioLevelLabel',
              { defaultMessage: 'Font size ratio' }
            )}
            helpText={i18n.translate(
              'xpack.contextEngine.discoveryGraph.settings.labels.fontSizeRatioLevelHelp',
              {
                defaultMessage:
                  'Label text size compared to the node radius. Larger values make labels bigger relative to the shape.',
              }
            )}
            display="rowCompressed"
            fullWidth
          >
            <EuiRange
              min={0.05}
              max={1}
              step={0.01}
              value={labels.fontSizeRatios[level]}
              onChange={(e) => {
                const value = Number(e.currentTarget.value);
                setLevelFontSizeRatio(level, value);
              }}
              showInput
              showLabels
              data-test-subj={fontSizeRatioTestSubj(level)}
            />
          </EuiFormRow>

          <EuiSpacer size="l" />
        </React.Fragment>
      ))}

      <EuiFormRow
        label={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.labels.widthRatioLabel',
          { defaultMessage: 'Label width ratio' }
        )}
        helpText={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.labels.widthRatioHelp',
          {
            defaultMessage:
              'How wide a label can grow compared to the circle radius before it wraps.',
          }
        )}
        display="rowCompressed"
        fullWidth
      >
        <EuiRange
          min={0.5}
          max={3}
          step={0.05}
          value={labels.widthRatio}
          onChange={(e) => {
            const value = Number(e.currentTarget.value);
            setSettings((previous) => ({
              ...previous,
              labels: { ...previous.labels, widthRatio: value },
            }));
          }}
          showInput
          showLabels
          data-test-subj="contextDiscoveryGraphSettingsLabelsWidthRatio"
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFormRow
        label={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.labels.fontWeightLabel',
          {
            defaultMessage: 'Font weight',
          }
        )}
        helpText={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.labels.fontWeightHelp',
          { defaultMessage: 'How heavy the label text looks on screen.' }
        )}
        display="rowCompressed"
        fullWidth
      >
        <EuiSelect
          options={fontWeightOptions}
          value={labels.fontWeight}
          onChange={(e) => {
            const { value } = e.target;
            if (!isLabelFontWeight(value)) {
              return;
            }
            setSettings((previous) => ({
              ...previous,
              labels: { ...previous.labels, fontWeight: value },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsLabelsFontWeight"
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFormRow
        label={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.labels.minScreenFontLabel',
          { defaultMessage: 'Minimum on-screen font size' }
        )}
        helpText={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.labels.minScreenFontHelp',
          {
            defaultMessage: 'Hide labels that would render smaller than this on screen, in pixels.',
          }
        )}
        display="columnCompressed"
        fullWidth
      >
        <EuiSwitch
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.labels.minScreenFontAutoLabel',
            { defaultMessage: 'Auto (EUI smallest font size)' }
          )}
          checked={minFontAuto}
          onChange={(e) => {
            const auto = e.target.checked;
            setSettings((previous) => ({
              ...previous,
              labels: {
                ...previous.labels,
                minScreenFontPx: auto ? undefined : MIN_SCREEN_FONT_PX_DEFAULT,
              },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsLabelsMinScreenFontAuto"
        />
      </EuiFormRow>

      {!minFontAuto ? (
        <>
          <EuiSpacer size="s" />
          <EuiFormRow fullWidth>
            <EuiFieldNumber
              min={1}
              max={24}
              value={labels.minScreenFontPx ?? MIN_SCREEN_FONT_PX_DEFAULT}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                if (Number.isNaN(parsed)) {
                  return;
                }
                setSettings((previous) => ({
                  ...previous,
                  labels: { ...previous.labels, minScreenFontPx: parsed },
                }));
              }}
              data-test-subj="contextDiscoveryGraphSettingsLabelsMinScreenFontPx"
            />
          </EuiFormRow>
        </>
      ) : null}
    </>
  );
};
