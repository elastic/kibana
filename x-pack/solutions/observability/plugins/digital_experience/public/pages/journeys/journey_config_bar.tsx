/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiButtonGroup,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSelect,
  EuiSwitch,
  EuiText,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  encodeJourneyStep,
  JOURNEY_DIRECTIONS,
  MAX_JOURNEY_STEP_KEY_LENGTH,
  MAX_JOURNEY_STEPS,
  MIN_JOURNEY_STEPS,
  type JourneyDirection,
  type JourneyStep,
  type JourneyStepOption,
} from '../../../common/journeys';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import type { JourneySettings } from './use_journey_settings';

const DIRECTION_LABELS: Record<JourneyDirection, string> = {
  startsWith: i18n.translate('xpack.digitalExperience.journeys.direction.startsWith', {
    defaultMessage: 'Starts with',
  }),
  endsWith: i18n.translate('xpack.digitalExperience.journeys.direction.endsWith', {
    defaultMessage: 'Ends with',
  }),
};

const DIRECTION_LEGEND = i18n.translate('xpack.digitalExperience.journeys.direction.legend', {
  defaultMessage: 'Where the step is in the journey',
});

const ANCHOR_LABEL = i18n.translate('xpack.digitalExperience.journeys.anchor.label', {
  defaultMessage: 'Step',
});

/** The anchor picker's first option: the session's own entry or exit, not a step of its own. */
const BOUNDARY_LABELS: Record<JourneyDirection, string> = {
  startsWith: i18n.translate('xpack.digitalExperience.journeys.anchor.entryPages', {
    defaultMessage: 'Most common entry pages',
  }),
  endsWith: i18n.translate('xpack.digitalExperience.journeys.anchor.exitPages', {
    defaultMessage: 'Most common exit pages',
  }),
};

const STEPS_LABEL = i18n.translate('xpack.digitalExperience.journeys.steps.label', {
  defaultMessage: 'Steps',
});

const COMBINE_LABEL = i18n.translate('xpack.digitalExperience.journeys.combineRepeated', {
  defaultMessage: 'Combine repeated steps',
});

const BOUNDARY_VALUE = '';

const STEP_COUNTS = Array.from(
  { length: MAX_JOURNEY_STEPS - MIN_JOURNEY_STEPS + 1 },
  (_, index) => MIN_JOURNEY_STEPS + index
);

interface AnchorOption {
  step?: JourneyStep;
  sessions?: number;
}

/**
 * What the Journeys tab draws: from or to which step, the step itself, how many steps, and whether
 * a step that repeats the one before it counts once.
 */
export function JourneyConfigBar({
  settings,
  stepOptions,
  isLoadingSteps,
  onChange,
}: {
  settings: JourneySettings;
  /** The steps of the most sessions, for the step picker; `undefined` while they load. */
  stepOptions: JourneyStepOption[] | undefined;
  isLoadingSteps: boolean;
  onChange: (patch: Partial<JourneySettings>) => void;
}) {
  const { formatNumber } = useFormatters();
  const { direction, anchor, steps, combineRepeated } = settings;

  const options = useMemo<Array<EuiComboBoxOptionOption<AnchorOption>>>(() => {
    const listed = (stepOptions ?? []).map(({ step, sessions }) => ({
      label: step.key,
      key: encodeJourneyStep(step),
      value: { step, sessions },
    }));
    // A step from a link or typed in stays selectable when the list doesn't have it.
    const isListed = anchor && listed.some(({ key }) => key === encodeJourneyStep(anchor));
    return [
      { label: BOUNDARY_LABELS[direction], key: BOUNDARY_VALUE, value: {} },
      ...(anchor && !isListed
        ? [{ label: anchor.key, key: encodeJourneyStep(anchor), value: { step: anchor } }]
        : []),
      ...listed,
    ];
  }, [stepOptions, anchor, direction]);

  const selected = anchor
    ? options.filter(({ key }) => key === encodeJourneyStep(anchor))
    : options.slice(0, 1);

  return (
    <EuiFlexGroup gutterSize="m" alignItems="center" wrap responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiButtonGroup
          legend={DIRECTION_LEGEND}
          buttonSize="compressed"
          idSelected={direction}
          options={JOURNEY_DIRECTIONS.map((id) => ({
            id,
            label: DIRECTION_LABELS[id],
            'data-test-subj': `digitalExperienceJourneysDirection-${id}`,
          }))}
          onChange={(id) => onChange({ direction: id as JourneyDirection })}
          data-test-subj="digitalExperienceJourneysDirection"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ minInlineSize: 320 }}>
        <EuiComboBox<AnchorOption>
          compressed
          fullWidth
          prepend={ANCHOR_LABEL}
          aria-label={ANCHOR_LABEL}
          singleSelection={{ asPlainText: true }}
          isClearable={false}
          isLoading={isLoadingSteps}
          options={options}
          selectedOptions={selected}
          onChange={([option]) => onChange({ anchor: option?.value?.step })}
          onCreateOption={(searchValue) => {
            const key = searchValue.trim();
            if (key && key.length <= MAX_JOURNEY_STEP_KEY_LENGTH) {
              onChange({ anchor: { type: 'page', key } });
            }
          }}
          customOptionText={i18n.translate('xpack.digitalExperience.journeys.anchor.customOption', {
            defaultMessage: 'Use {searchValue} as a page',
            values: { searchValue: '{searchValue}' },
          })}
          renderOption={({ label, value }) => (
            <EuiFlexGroup gutterSize="s" justifyContent="spaceBetween" responsive={false}>
              <EuiFlexItem css={{ minInlineSize: 0 }}>
                <EuiText size="s" className="eui-textTruncate">
                  {label}
                </EuiText>
              </EuiFlexItem>
              {value?.sessions !== undefined && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    {i18n.translate('xpack.digitalExperience.journeys.anchor.sessions', {
                      defaultMessage:
                        '{count, plural, one {{value} session} other {{value} sessions}}',
                      values: { count: value.sessions, value: formatNumber(value.sessions) },
                    })}
                  </EuiText>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          )}
          data-test-subj="digitalExperienceJourneysAnchor"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiSelect
          compressed
          prepend={STEPS_LABEL}
          aria-label={STEPS_LABEL}
          value={steps}
          options={STEP_COUNTS.map((count) => ({ value: count, text: String(count) }))}
          onChange={(event) => onChange({ steps: Number(event.target.value) })}
          data-test-subj="digitalExperienceJourneysSteps"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CONFIGURE_JOURNEY,
            element: JOURNEYS_EBT_ELEMENTS.STEPS,
          })}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiSwitch
          compressed
          label={COMBINE_LABEL}
          checked={combineRepeated}
          onChange={(event) => onChange({ combineRepeated: event.target.checked })}
          data-test-subj="digitalExperienceJourneysCombineRepeated"
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
