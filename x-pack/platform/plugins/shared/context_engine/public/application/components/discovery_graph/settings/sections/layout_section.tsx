/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiFormRow,
  EuiRange,
  EuiSelect,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { useDiscoveryGraphSettings } from '../settings_context';
import { TYPE_SIZE_SCALE_IDS, type TypeSizeScaleId } from '../types';

const TYPE_SIZE_SCALE_ID_SET: ReadonlySet<string> = new Set(TYPE_SIZE_SCALE_IDS);

const isTypeSizeScaleId = (value: string): value is TypeSizeScaleId =>
  TYPE_SIZE_SCALE_ID_SET.has(value);

const typeSizeScaleLabel = (id: TypeSizeScaleId): string => {
  switch (id) {
    case 'sqrt':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.layout.typeSizeScale.sqrt',
        {
          defaultMessage: 'Square root',
        }
      );
    case 'linear':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.layout.typeSizeScale.linear',
        { defaultMessage: 'Linear' }
      );
    case 'log':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.layout.typeSizeScale.log',
        {
          defaultMessage: 'Logarithmic',
        }
      );
    case 'equal':
      return i18n.translate(
        'xpack.contextEngine.discoveryGraph.settings.layout.typeSizeScale.equal',
        { defaultMessage: 'Equal' }
      );
  }
};

export const LayoutSection = (): React.ReactElement => {
  const kiPackingAccordionId = useGeneratedHtmlId({
    prefix: 'contextDiscoveryGraphSettingsLayoutKiPacking',
  });
  const { settings, setSettings } = useDiscoveryGraphSettings();
  const { layout, geometry } = settings;

  const typeSizeScaleOptions = useMemo(
    () =>
      TYPE_SIZE_SCALE_IDS.map((id) => ({
        value: id,
        text: typeSizeScaleLabel(id),
      })),
    []
  );

  return (
    <>
      <EuiFormRow
        label={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.layout.packPaddingLabel',
          {
            defaultMessage: 'Gap between groups and types',
          }
        )}
        helpText={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.layout.packPaddingHelp',
          { defaultMessage: 'Space between circles, in graph units.' }
        )}
        display="rowCompressed"
        fullWidth
      >
        <EuiRange
          min={0}
          max={400}
          step={5}
          value={layout.packPadding}
          onChange={(e) => {
            const value = Number(e.currentTarget.value);
            setSettings((previous) => ({
              ...previous,
              layout: { ...previous.layout, packPadding: value },
            }));
          }}
          showInput
          showLabels
          data-test-subj="contextDiscoveryGraphSettingsLayoutPackPadding"
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiFormRow
        label={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.layout.typeSizeScaleLabel',
          { defaultMessage: 'Type size scale' }
        )}
        helpText={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.layout.typeSizeScaleHelp',
          {
            defaultMessage: 'How a type circle grows with its number of documents.',
          }
        )}
        display="rowCompressed"
        fullWidth
      >
        <EuiSelect
          options={typeSizeScaleOptions}
          value={layout.typeSizeScale}
          onChange={(e) => {
            const { value } = e.target;
            if (!isTypeSizeScaleId(value)) {
              return;
            }
            setSettings((previous) => ({
              ...previous,
              layout: { ...previous.layout, typeSizeScale: value },
            }));
          }}
          data-test-subj="contextDiscoveryGraphSettingsLayoutTypeSizeScale"
        />
      </EuiFormRow>

      <EuiSpacer size="m" />

      <EuiAccordion
        id={kiPackingAccordionId}
        initialIsOpen={false}
        paddingSize="s"
        buttonContent={i18n.translate(
          'xpack.contextEngine.discoveryGraph.settings.layout.kiPackingAccordionTitle',
          { defaultMessage: 'Knowledge document packing' }
        )}
        data-test-subj="contextDiscoveryGraphSettingsLayoutKiPackingAccordion"
      >
        <EuiText size="xs" color="subdued">
          {i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layout.kiPackingAccordionDescription',
            { defaultMessage: 'How dots are arranged inside a type circle.' }
          )}
        </EuiText>
        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layout.kiPackPaddingLabel',
            { defaultMessage: 'Gap between dots' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layout.kiPackPaddingHelp',
            {
              defaultMessage: 'Minimum space between neighboring dots, in graph units.',
            }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0}
            max={50}
            step={1}
            value={layout.kiPackPadding}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                layout: { ...previous.layout, kiPackPadding: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsLayoutKiPackPadding"
          />
        </EuiFormRow>

        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layout.kiSizeVariationLabel',
            { defaultMessage: 'Uneven spacing' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layout.kiSizeVariationHelp',
            {
              defaultMessage:
                '0 spreads dots evenly on a grid. 1 gives some dots more room than others, so spacing looks irregular.',
            }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0}
            max={1}
            step={0.05}
            value={layout.kiSizeVariation}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                layout: { ...previous.layout, kiSizeVariation: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsLayoutKiSizeVariation"
          />
        </EuiFormRow>

        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layout.kiPositionJitterLabel',
            { defaultMessage: 'Random offset' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layout.kiPositionJitterHelp',
            {
              defaultMessage:
                '0 keeps each dot centered in its slot. 1 lets it land anywhere inside the slot.',
            }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0}
            max={1}
            step={0.05}
            value={layout.kiPositionJitter}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                layout: { ...previous.layout, kiPositionJitter: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsLayoutKiPositionJitter"
          />
        </EuiFormRow>

        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layout.kiMaxRadiusRatioLabel',
            { defaultMessage: 'Max slot size' }
          )}
          helpText={i18n.translate(
            'xpack.contextEngine.discoveryGraph.settings.layout.kiMaxRadiusRatioHelp',
            {
              defaultMessage:
                'Upper limit for a dot slot, as a fraction of its type circle. Also sets the label width.',
            }
          )}
          display="rowCompressed"
          fullWidth
        >
          <EuiRange
            min={0.02}
            max={0.5}
            step={0.01}
            value={geometry.kiMaxRadiusRatio}
            onChange={(e) => {
              const value = Number(e.currentTarget.value);
              setSettings((previous) => ({
                ...previous,
                geometry: { ...previous.geometry, kiMaxRadiusRatio: value },
              }));
            }}
            showInput
            showLabels
            data-test-subj="contextDiscoveryGraphSettingsLayoutKiMaxRadiusRatio"
          />
        </EuiFormRow>
      </EuiAccordion>
    </>
  );
};
