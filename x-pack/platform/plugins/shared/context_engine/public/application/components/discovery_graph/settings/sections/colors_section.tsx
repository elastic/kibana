/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  COLOR_MODES_STANDARD,
  EuiButton,
  EuiColorPicker,
  EuiFormRow,
  EuiRange,
  EuiSelect,
  EuiSpacer,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiRangeProps, EuiSelectOption } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useMemo, useState } from 'react';
import { COLOR_PRESETS } from '../palettes';
import { useDiscoveryGraphSettings } from '../settings_context';
import type { ColorModeOverride, ColorPalette, ColorPresetId, ColorSettings } from '../types';
import { COLOR_MODE_OVERRIDES, COLOR_PRESET_IDS } from '../types';

const I18N_PREFIX = 'xpack.contextEngine.discoveryGraph.settings.colors';

const EUI_DEFAULT_PLACEHOLDER = i18n.translate(`${I18N_PREFIX}.euiDefaultPlaceholder`, {
  defaultMessage: 'EUI default',
});

const isColorModeOverride = (value: string): value is ColorModeOverride =>
  COLOR_MODE_OVERRIDES.some((mode) => mode === value);

const isColorPresetId = (value: string): value is ColorPresetId =>
  COLOR_PRESET_IDS.some((presetId) => presetId === value);

type PaletteColorField = keyof ColorPalette;

interface PaletteFieldDefinition {
  field: PaletteColorField;
  testSubjSuffix: string;
  label: string;
  helpText?: string;
}

const NODE_COLOR_FIELDS: readonly PaletteFieldDefinition[] = [
  {
    field: 'groupFacts',
    testSubjSuffix: 'GroupFacts',
    label: i18n.translate(`${I18N_PREFIX}.groupFactsLabel`, {
      defaultMessage: 'Facts group',
    }),
  },
  {
    field: 'groupEntities',
    testSubjSuffix: 'GroupEntities',
    label: i18n.translate(`${I18N_PREFIX}.groupEntitiesLabel`, {
      defaultMessage: 'Entities group',
    }),
  },
  {
    field: 'type',
    testSubjSuffix: 'Type',
    label: i18n.translate(`${I18N_PREFIX}.typeLabel`, {
      defaultMessage: 'Type',
    }),
    helpText: i18n.translate(`${I18N_PREFIX}.typeHelp`, {
      defaultMessage: 'Empty inherits the group color',
    }),
  },
  {
    field: 'ki',
    testSubjSuffix: 'Ki',
    label: i18n.translate(`${I18N_PREFIX}.kiLabel`, {
      defaultMessage: 'Knowledge document dot',
    }),
  },
  {
    field: 'border',
    testSubjSuffix: 'Border',
    label: i18n.translate(`${I18N_PREFIX}.borderLabel`, {
      defaultMessage: 'Border',
    }),
    helpText: i18n.translate(`${I18N_PREFIX}.borderHelp`, {
      defaultMessage: 'Empty uses the node color',
    }),
  },
];

const CANVAS_COLOR_FIELDS: readonly PaletteFieldDefinition[] = [
  {
    field: 'canvasBackground',
    testSubjSuffix: 'CanvasBackground',
    label: i18n.translate(`${I18N_PREFIX}.canvasBackgroundLabel`, {
      defaultMessage: 'Canvas background',
    }),
  },
  {
    field: 'canvasPattern',
    testSubjSuffix: 'CanvasPattern',
    label: i18n.translate(`${I18N_PREFIX}.canvasPatternLabel`, {
      defaultMessage: 'Canvas dot pattern',
    }),
  },
  {
    field: 'label',
    testSubjSuffix: 'Label',
    label: i18n.translate(`${I18N_PREFIX}.labelLabel`, {
      defaultMessage: 'Label',
    }),
  },
];

const MODE_OPTIONS: EuiSelectOption[] = [
  {
    value: 'auto',
    text: i18n.translate(`${I18N_PREFIX}.modeAuto`, {
      defaultMessage: 'Auto (follow Kibana theme)',
    }),
  },
  {
    value: 'light',
    text: i18n.translate(`${I18N_PREFIX}.modeLight`, {
      defaultMessage: 'Light',
    }),
  },
  {
    value: 'dark',
    text: i18n.translate(`${I18N_PREFIX}.modeDark`, {
      defaultMessage: 'Dark',
    }),
  },
];

const PRESET_OPTIONS: EuiSelectOption[] = [
  {
    value: 'eui',
    text: i18n.translate(`${I18N_PREFIX}.presetEui`, {
      defaultMessage: 'EUI default',
    }),
  },
  {
    value: 'categorical',
    text: i18n.translate(`${I18N_PREFIX}.presetCategorical`, {
      defaultMessage: 'Categorical',
    }),
  },
  {
    value: 'colorBlindSafe',
    text: i18n.translate(`${I18N_PREFIX}.presetColorBlindSafe`, {
      defaultMessage: 'Color-blind safe',
    }),
  },
];

const resolveEffectivePaletteMode = (
  colors: ColorSettings,
  kibanaColorMode: 'light' | 'dark'
): 'light' | 'dark' => (colors.mode === 'auto' ? kibanaColorMode : colors.mode);

interface ColorsGroupHeadingProps {
  heading: string;
}

const ColorsGroupHeading = ({ heading }: ColorsGroupHeadingProps): React.ReactElement => (
  <>
    <EuiTitle size="xxs">
      <h4>{heading}</h4>
    </EuiTitle>
    <EuiSpacer size="s" />
  </>
);

interface PaletteColorFieldRowsProps {
  fields: readonly PaletteFieldDefinition[];
  activePalette: ColorPalette;
  onPaletteColorChange: (field: PaletteColorField) => (text: string) => void;
}

const PaletteColorFieldRows = ({
  fields,
  activePalette,
  onPaletteColorChange,
}: PaletteColorFieldRowsProps): React.ReactElement => (
  <>
    {fields.map(({ field, testSubjSuffix, label, helpText }) => (
      <EuiFormRow key={field} label={label} helpText={helpText}>
        <div data-test-subj={`contextDiscoveryGraphSettingsColors${testSubjSuffix}`}>
          <EuiColorPicker
            color={activePalette[field] ?? ''}
            onChange={onPaletteColorChange(field)}
            isClearable
            format="hex"
            placeholder={EUI_DEFAULT_PLACEHOLDER}
            fullWidth
          />
        </div>
      </EuiFormRow>
    ))}
  </>
);

export const ColorsSection = (): React.ReactElement => {
  const { colorMode: euiColorMode } = useEuiTheme();
  const { settings, setSettings } = useDiscoveryGraphSettings();
  const { colors } = settings;
  const [selectedPresetId, setSelectedPresetId] = useState<ColorPresetId>('eui');

  const kibanaColorMode = euiColorMode === COLOR_MODES_STANDARD.dark ? 'dark' : 'light';
  const effectivePaletteMode = resolveEffectivePaletteMode(colors, kibanaColorMode);
  const activePalette = colors[effectivePaletteMode];

  const onModeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const { value } = event.target;
      if (!isColorModeOverride(value)) {
        return;
      }
      setSettings((previous) => ({
        ...previous,
        colors: { ...previous.colors, mode: value },
      }));
    },
    [setSettings]
  );

  const onPresetSelectChange = useCallback((event: React.ChangeEvent<HTMLSelectElement>) => {
    const { value } = event.target;
    if (isColorPresetId(value)) {
      setSelectedPresetId(value);
    }
  }, []);

  const onApplyPreset = useCallback(() => {
    const preset = COLOR_PRESETS[selectedPresetId];
    setSettings((previous) => ({
      ...previous,
      colors: {
        ...previous.colors,
        light: { ...preset.light },
        dark: { ...preset.dark },
      },
    }));
  }, [selectedPresetId, setSettings]);

  const onPaletteColorChange = useCallback(
    (field: PaletteColorField) => (text: string) => {
      const nextColor = text === '' ? undefined : text;
      setSettings((previous) => ({
        ...previous,
        colors: {
          ...previous.colors,
          [effectivePaletteMode]: {
            ...previous.colors[effectivePaletteMode],
            [field]: nextColor,
          },
        },
      }));
    },
    [effectivePaletteMode, setSettings]
  );

  const onFillOpacityChange = useCallback<NonNullable<EuiRangeProps['onChange']>>(
    (event) => {
      const nextOpacity = Number(event.currentTarget.value);
      setSettings((previous) => ({
        ...previous,
        colors: { ...previous.colors, fillOpacity: nextOpacity },
      }));
    },
    [setSettings]
  );

  const onHoverFillOpacityChange = useCallback<NonNullable<EuiRangeProps['onChange']>>(
    (event) => {
      const nextOpacity = Number(event.currentTarget.value);
      setSettings((previous) => ({
        ...previous,
        colors: { ...previous.colors, hoverFillOpacity: nextOpacity },
      }));
    },
    [setSettings]
  );

  const modeHelpText = useMemo(
    () =>
      i18n.translate(`${I18N_PREFIX}.modeHelp`, {
        defaultMessage:
          'Choose which color set the graph uses. Colors you leave empty use the Kibana theme defaults.',
      }),
    []
  );

  const themeHeading = i18n.translate(`${I18N_PREFIX}.themeHeading`, {
    defaultMessage: 'Theme and presets',
  });
  const nodesHeading = i18n.translate(`${I18N_PREFIX}.nodesHeading`, {
    defaultMessage: 'Node colors',
  });
  const canvasHeading = i18n.translate(`${I18N_PREFIX}.canvasHeading`, {
    defaultMessage: 'Canvas and text',
  });
  const opacityHeading = i18n.translate(`${I18N_PREFIX}.opacityHeading`, {
    defaultMessage: 'Opacity',
  });

  const fillOpacityHelp = i18n.translate(`${I18N_PREFIX}.fillOpacityHelp`, {
    defaultMessage: 'How see-through group and type shapes are. 0 is invisible, 1 is solid.',
  });

  const hoverFillOpacityHelp = i18n.translate(`${I18N_PREFIX}.hoverFillOpacityHelp`, {
    defaultMessage: 'Fill opacity while hovering a circle you can click.',
  });

  return (
    <>
      <ColorsGroupHeading heading={themeHeading} />

      <EuiFormRow
        label={i18n.translate(`${I18N_PREFIX}.modeLabel`, {
          defaultMessage: 'Color mode',
        })}
        helpText={modeHelpText}
      >
        <EuiSelect
          options={MODE_OPTIONS}
          value={colors.mode}
          onChange={onModeChange}
          data-test-subj="contextDiscoveryGraphSettingsColorsMode"
          aria-label={i18n.translate(`${I18N_PREFIX}.modeAriaLabel`, {
            defaultMessage: 'Color mode',
          })}
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFormRow
        label={i18n.translate(`${I18N_PREFIX}.presetLabel`, {
          defaultMessage: 'Color preset',
        })}
      >
        <>
          <EuiSelect
            options={PRESET_OPTIONS}
            value={selectedPresetId}
            onChange={onPresetSelectChange}
            data-test-subj="contextDiscoveryGraphSettingsColorsPreset"
            aria-label={i18n.translate(`${I18N_PREFIX}.presetAriaLabel`, {
              defaultMessage: 'Color preset',
            })}
          />
          <EuiSpacer size="s" />
          <EuiButton
            size="s"
            onClick={onApplyPreset}
            data-test-subj="contextDiscoveryGraphSettingsColorsApplyPreset"
          >
            {i18n.translate(`${I18N_PREFIX}.applyPreset`, {
              defaultMessage: 'Apply preset',
            })}
          </EuiButton>
        </>
      </EuiFormRow>

      <EuiSpacer size="l" />

      <ColorsGroupHeading heading={nodesHeading} />

      <PaletteColorFieldRows
        fields={NODE_COLOR_FIELDS}
        activePalette={activePalette}
        onPaletteColorChange={onPaletteColorChange}
      />

      <EuiSpacer size="l" />

      <ColorsGroupHeading heading={canvasHeading} />

      <PaletteColorFieldRows
        fields={CANVAS_COLOR_FIELDS}
        activePalette={activePalette}
        onPaletteColorChange={onPaletteColorChange}
      />

      <EuiSpacer size="l" />

      <ColorsGroupHeading heading={opacityHeading} />

      <EuiFormRow
        label={i18n.translate(`${I18N_PREFIX}.fillOpacityLabel`, {
          defaultMessage: 'Fill opacity',
        })}
        helpText={fillOpacityHelp}
      >
        <div data-test-subj="contextDiscoveryGraphSettingsColorsFillOpacity">
          <EuiRange
            min={0}
            max={1}
            step={0.01}
            value={colors.fillOpacity}
            showInput
            fullWidth
            onChange={onFillOpacityChange}
          />
        </div>
      </EuiFormRow>

      <EuiFormRow
        label={i18n.translate(`${I18N_PREFIX}.hoverFillOpacityLabel`, {
          defaultMessage: 'Hover fill opacity',
        })}
        helpText={hoverFillOpacityHelp}
      >
        <div data-test-subj="contextDiscoveryGraphSettingsColorsHoverFillOpacity">
          <EuiRange
            min={0}
            max={1}
            step={0.01}
            value={colors.hoverFillOpacity}
            showInput
            fullWidth
            onChange={onHoverFillOpacityChange}
          />
        </div>
      </EuiFormRow>
    </>
  );
};
