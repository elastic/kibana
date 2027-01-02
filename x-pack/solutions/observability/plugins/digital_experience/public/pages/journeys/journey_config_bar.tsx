/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import useDebounce from 'react-use/lib/useDebounce';
import {
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiComboBox,
  EuiFieldNumber,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormControlLayoutDelimited,
  EuiFormLabel,
  EuiIconTip,
  EuiNotificationBadge,
  EuiPopover,
  EuiSelect,
  EuiSwitch,
  EuiText,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  JOURNEY_DIRECTIONS,
  JOURNEY_COMPARISONS,
  JOURNEY_STEP_COUNTS,
  MAX_JOURNEY_SESSION_STEPS,
  type JourneyComparison,
  type JourneyDirection,
  type JourneySessionSteps,
  type JourneyStepDetails,
  type JourneyStepOption,
} from '../../../common/journeys';
import {
  encodeJourneyStep,
  JOURNEY_STEP_TYPES,
  MAX_JOURNEY_STEP_KEY_LENGTH,
  type JourneyStep,
  type JourneyStepType,
} from '../../../common/analysis/step';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import { journeyStepLabels } from './to_journey_chart';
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

const SESSION_STEPS_LABEL = i18n.translate('xpack.digitalExperience.journeys.sessionSteps.label', {
  defaultMessage: 'Session length',
});

const SESSION_STEPS_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.journeys.sessionSteps.tooltip',
  {
    defaultMessage:
      'Only the sessions with this many steps in the time range: their page views and actions, and their clicks when clicks are steps, a reload counted again. Leave an end empty for no limit.',
  }
);

const SESSION_STEPS_INVALID = i18n.translate(
  'xpack.digitalExperience.journeys.sessionSteps.invalid',
  { defaultMessage: 'The fewest steps are more than the most steps.' }
);

/** A session-length bound as typed: a whole number of steps from one, or none. */
export const toSessionStepsBound = (text: string): number | undefined => {
  const value = Math.floor(Number(text));
  return text.trim() !== '' && Number.isFinite(value) && value >= 1
    ? Math.min(value, MAX_JOURNEY_SESSION_STEPS)
    : undefined;
};

/** The sessions' length in words, `undefined` for any length. */
export const describeSessionSteps = ({ min, max }: JourneySessionSteps): string | undefined => {
  if (min !== undefined && max !== undefined) {
    return min === max
      ? i18n.translate('xpack.digitalExperience.journeys.sessionSteps.exactly', {
          defaultMessage: '{min, plural, one {# step} other {# steps}}',
          values: { min },
        })
      : i18n.translate('xpack.digitalExperience.journeys.sessionSteps.between', {
          defaultMessage: '{min} to {max} steps',
          values: { min, max },
        });
  }
  if (min !== undefined) {
    return i18n.translate('xpack.digitalExperience.journeys.sessionSteps.atLeast', {
      defaultMessage: 'at least {min, plural, one {# step} other {# steps}}',
      values: { min },
    });
  }
  return max === undefined
    ? undefined
    : i18n.translate('xpack.digitalExperience.journeys.sessionSteps.atMost', {
        defaultMessage: 'at most {max, plural, one {# step} other {# steps}}',
        values: { max },
      });
};

const SESSION_STEPS_DEBOUNCE_MS = 600;

const draftOf = ({ min, max }: JourneySessionSteps) => ({
  min: min === undefined ? '' : String(min),
  max: max === undefined ? '' : String(max),
});

/**
 * The least and the most steps of the journey's sessions, either end open when empty. What is typed
 * applies once typing stops, so each digit does not draw another journey, and a least above the
 * most does not apply.
 */
function SessionStepsControl({
  value,
  onChange,
}: {
  value: JourneySessionSteps;
  onChange: (value: JourneySessionSteps) => void;
}) {
  const [draft, setDraft] = useState(() => draftOf(value));
  // The URL can change without typing, e.g. Back.
  useEffect(() => setDraft(draftOf({ min: value.min, max: value.max })), [value.min, value.max]);
  const min = toSessionStepsBound(draft.min);
  const max = toSessionStepsBound(draft.max);
  const isInvalid = min !== undefined && max !== undefined && min > max;
  useDebounce(
    () => {
      if (!isInvalid && (min !== value.min || max !== value.max)) {
        onChange({ min, max });
      }
    },
    SESSION_STEPS_DEBOUNCE_MS,
    [draft]
  );
  return (
    <EuiFormControlLayoutDelimited
      compressed
      isInvalid={isInvalid}
      prepend={
        <EuiFormLabel>
          {SESSION_STEPS_LABEL}{' '}
          <EuiIconTip content={SESSION_STEPS_TOOLTIP} type="question" size="s" />
        </EuiFormLabel>
      }
      startControl={
        <EuiFieldNumber
          controlOnly
          compressed
          min={1}
          max={MAX_JOURNEY_SESSION_STEPS}
          step={1}
          placeholder="1"
          isInvalid={isInvalid}
          value={draft.min}
          onChange={(event) => setDraft((current) => ({ ...current, min: event.target.value }))}
          aria-label={i18n.translate('xpack.digitalExperience.journeys.sessionSteps.minLabel', {
            defaultMessage: 'The fewest steps of a session',
          })}
          title={isInvalid ? SESSION_STEPS_INVALID : undefined}
          data-test-subj="digitalExperienceJourneysMinSessionSteps"
        />
      }
      endControl={
        <EuiFieldNumber
          controlOnly
          compressed
          min={1}
          max={MAX_JOURNEY_SESSION_STEPS}
          step={1}
          placeholder={i18n.translate('xpack.digitalExperience.journeys.sessionSteps.any', {
            defaultMessage: 'Any',
          })}
          isInvalid={isInvalid}
          value={draft.max}
          onChange={(event) => setDraft((current) => ({ ...current, max: event.target.value }))}
          aria-label={i18n.translate('xpack.digitalExperience.journeys.sessionSteps.maxLabel', {
            defaultMessage: 'The most steps of a session',
          })}
          title={isInvalid ? SESSION_STEPS_INVALID : undefined}
          data-test-subj="digitalExperienceJourneysMaxSessionSteps"
        />
      }
      data-test-subj="digitalExperienceJourneysSessionSteps"
    />
  );
}

const COMBINE_LABEL = i18n.translate('xpack.digitalExperience.journeys.combineRepeated', {
  defaultMessage: 'Combine repeated steps',
});

const CLICKS_LABEL = i18n.translate('xpack.digitalExperience.journeys.includeClicks', {
  defaultMessage: 'Include clicks',
});

const COMPARE_LABEL = i18n.translate('xpack.digitalExperience.journeys.compare.label', {
  defaultMessage: 'Compare to',
});

const COMPARE_OPTIONS: Array<{ value: JourneyComparison | ''; text: string }> = [
  {
    value: '',
    text: i18n.translate('xpack.digitalExperience.journeys.compare.none', {
      defaultMessage: 'Nothing',
    }),
  },
  {
    value: 'previousPeriod',
    text: i18n.translate('xpack.digitalExperience.journeys.compare.previousPeriodOption', {
      defaultMessage: 'Period before',
    }),
  },
  {
    value: 'previousDay',
    text: i18n.translate('xpack.digitalExperience.journeys.compare.previousDayOption', {
      defaultMessage: 'Day before',
    }),
  },
  {
    value: 'previousWeek',
    text: i18n.translate('xpack.digitalExperience.journeys.compare.previousWeekOption', {
      defaultMessage: 'Week before',
    }),
  },
];

const isComparison = (value: string): value is JourneyComparison =>
  JOURNEY_COMPARISONS.some((comparison) => comparison === value);

const OPTIONS_LABEL = i18n.translate('xpack.digitalExperience.journeys.options', {
  defaultMessage: 'Options',
});

const OPTIONS_POPOVER_LABEL = i18n.translate('xpack.digitalExperience.journeys.options.label', {
  defaultMessage: 'How the journey counts steps',
});

/**
 * How the journey counts steps, which is set once and rarely changed: whether a repeat is one step,
 * and whether clicks are steps. Its button counts the options changed from their defaults.
 */
function JourneyOptions({
  combineRepeated,
  includeClicks,
  onChange,
}: Pick<JourneySettings, 'combineRepeated' | 'includeClicks'> & {
  onChange: (patch: Partial<JourneySettings>) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const changed = Number(!combineRepeated) + Number(includeClicks);
  return (
    <EuiPopover
      aria-label={OPTIONS_POPOVER_LABEL}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downLeft"
      button={
        <EuiButtonEmpty
          size="s"
          iconType="controls"
          onClick={() => setIsOpen((open) => !open)}
          aria-expanded={isOpen}
          data-test-subj="digitalExperienceJourneysOptions"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CONFIGURE_JOURNEY,
            element: JOURNEYS_EBT_ELEMENTS.OPTIONS,
          })}
        >
          {OPTIONS_LABEL}
          {changed > 0 && (
            <>
              {' '}
              <EuiNotificationBadge color="subdued">{changed}</EuiNotificationBadge>
            </>
          )}
        </EuiButtonEmpty>
      }
    >
      <EuiFlexGroup direction="column" gutterSize="m" css={{ maxInlineSize: 320 }}>
        <EuiFlexItem>
          <EuiSwitch
            compressed
            label={COMBINE_LABEL}
            checked={combineRepeated}
            onChange={(event) => onChange({ combineRepeated: event.target.checked })}
            data-test-subj="digitalExperienceJourneysCombineRepeated"
          />
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.digitalExperience.journeys.combineRepeated.help', {
              defaultMessage: 'A reload, or a step that repeats the one before it, is one step.',
            })}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiSwitch
            compressed
            label={CLICKS_LABEL}
            checked={includeClicks}
            onChange={(event) => onChange({ includeClicks: event.target.checked })}
            data-test-subj="digitalExperienceJourneysIncludeClicks"
          />
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.digitalExperience.journeys.includeClicks.help', {
              defaultMessage:
                'Each click on an element is a step, named by its label or text, its data-otel-action, or its selector.',
            })}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPopover>
  );
}

/** The groups of the step picker, by what the steps are. */
const STEP_GROUP_LABELS: Record<JourneyStepType, string> = {
  page: i18n.translate('xpack.digitalExperience.journeys.anchor.pagesGroup', {
    defaultMessage: 'Pages',
  }),
  click: i18n.translate('xpack.digitalExperience.journeys.anchor.clicksGroup', {
    defaultMessage: 'Clicks',
  }),
  action: i18n.translate('xpack.digitalExperience.journeys.anchor.actionsGroup', {
    defaultMessage: 'Actions',
  }),
};

const BOUNDARY_VALUE = '';

/**
 * Whether typed text can be used as a page that the list doesn't have: a route or path, as Top
 * pages names pages. Other text only searches the list, so leaving the picker after a search for,
 * say, a click's name doesn't make it a page.
 */
const isPagePath = (value: string): boolean => value.trim().startsWith('/');

/** The counts the picker offers, and the journey's own when it is another, e.g. from a link. */
const stepCountsWith = (steps: number): number[] =>
  JOURNEY_STEP_COUNTS.includes(steps)
    ? [...JOURNEY_STEP_COUNTS]
    : [...JOURNEY_STEP_COUNTS, steps].sort((a, b) => a - b);

interface AnchorOption {
  step?: JourneyStep;
  sessions?: number;
  /** Where the step happened, and on what, as the option says under its name. */
  context?: string;
}

/**
 * A step as the picker lists it, searchable by its name and its key: a named click by both its
 * `data-otel-action` name and its selector.
 */
const toOption = (
  step: JourneyStep,
  sessions?: number,
  details?: JourneyStepDetails
): EuiComboBoxOptionOption<AnchorOption> => {
  const { kind, label } = journeyStepLabels(step, details);
  return {
    label: label === step.key ? label : `${label} · ${step.key}`,
    key: encodeJourneyStep(step),
    value: { step, sessions, context: step.type === 'page' ? undefined : kind },
  };
};

/**
 * What the Journeys tab draws: from or to which step, the step itself, how many steps, and whether
 * a step that repeats the one before it counts once.
 */
export function JourneyConfigBar({
  settings,
  stepOptions,
  areStepSessionsEstimated = false,
  isLoadingSteps,
  onChange,
  compareTo,
  onCompareChange,
}: {
  settings: JourneySettings;
  /** The steps of the most sessions, for the step picker; `undefined` while they load. */
  stepOptions: JourneyStepOption[] | undefined;
  /** Whether the steps' sessions are estimated from a slice of the sessions. */
  areStepSessionsEstimated?: boolean;
  isLoadingSteps: boolean;
  onChange: (patch: Partial<JourneySettings>) => void;
  /** What the journey is compared with; nothing when unset. */
  compareTo?: JourneyComparison;
  onCompareChange: (compareTo: JourneyComparison | undefined) => void;
}) {
  const { formatNumber } = useFormatters();
  const { direction, anchor, steps, combineRepeated, includeClicks } = settings;
  const [search, setSearch] = useState('');

  const { options, flat } = useMemo(() => {
    const listed = (stepOptions ?? []).map(({ step, sessions, details }) =>
      toOption(step, sessions, details)
    );
    // A step from a link or typed in stays selectable when the list doesn't have it.
    const isListed = anchor && listed.some(({ key }) => key === encodeJourneyStep(anchor));
    const ungrouped = [
      { label: BOUNDARY_LABELS[direction], key: BOUNDARY_VALUE, value: {} },
      ...(anchor && !isListed ? [toOption(anchor)] : []),
    ];
    const groups = JOURNEY_STEP_TYPES.map((type) => ({
      label: STEP_GROUP_LABELS[type],
      key: `group-${type}`,
      options: listed.filter(({ value }) => value?.step?.type === type),
    })).filter((group) => group.options.length > 0);
    return {
      options: [...ungrouped, ...groups] as Array<EuiComboBoxOptionOption<AnchorOption>>,
      flat: [...ungrouped, ...listed],
    };
  }, [stepOptions, anchor, direction]);

  const selected = anchor
    ? flat.filter(({ key }) => key === encodeJourneyStep(anchor))
    : flat.slice(0, 1);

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
      <EuiFlexItem grow={false} css={{ minInlineSize: 280 }}>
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
          onSearchChange={setSearch}
          onCreateOption={
            isPagePath(search)
              ? (searchValue) => {
                  const key = searchValue.trim();
                  if (isPagePath(key) && key.length <= MAX_JOURNEY_STEP_KEY_LENGTH) {
                    onChange({ anchor: { type: 'page', key } });
                  }
                }
              : undefined
          }
          customOptionText={i18n.translate('xpack.digitalExperience.journeys.anchor.customOption', {
            defaultMessage: 'Use {searchValue} as a page',
            values: { searchValue: '{searchValue}' },
          })}
          rowHeight={44}
          renderOption={({ label, value }) => (
            <EuiFlexGroup
              gutterSize="s"
              justifyContent="spaceBetween"
              alignItems="center"
              responsive={false}
            >
              <EuiFlexItem css={{ minInlineSize: 0 }}>
                <EuiText size="s" className="eui-textTruncate">
                  {label}
                </EuiText>
                {value?.context && (
                  <EuiText size="xs" color="subdued" className="eui-textTruncate">
                    {value.context}
                  </EuiText>
                )}
              </EuiFlexItem>
              {value?.sessions !== undefined && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    {areStepSessionsEstimated
                      ? i18n.translate('xpack.digitalExperience.journeys.anchor.sessionsEstimate', {
                          defaultMessage:
                            '{count, plural, one {about {value} session} other {about {value} sessions}}',
                          values: { count: value.sessions, value: formatNumber(value.sessions) },
                        })
                      : i18n.translate('xpack.digitalExperience.journeys.anchor.sessions', {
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
          options={stepCountsWith(steps).map((count) => ({ value: count, text: String(count) }))}
          onChange={(event) => onChange({ steps: Number(event.target.value) })}
          data-test-subj="digitalExperienceJourneysSteps"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CONFIGURE_JOURNEY,
            element: JOURNEYS_EBT_ELEMENTS.STEPS,
          })}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ inlineSize: 250 }}>
        <SessionStepsControl
          value={settings.sessionSteps}
          onChange={(sessionSteps) => onChange({ sessionSteps })}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiSelect
          compressed
          prepend={COMPARE_LABEL}
          aria-label={COMPARE_LABEL}
          options={COMPARE_OPTIONS}
          value={compareTo ?? ''}
          onChange={(event) =>
            onCompareChange(isComparison(event.target.value) ? event.target.value : undefined)
          }
          data-test-subj="digitalExperienceJourneysCompare"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CONFIGURE_JOURNEY,
            element: JOURNEYS_EBT_ELEMENTS.COMPARE,
          })}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <JourneyOptions
          combineRepeated={combineRepeated}
          includeClicks={includeClicks}
          onChange={onChange}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
