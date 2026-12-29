/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIconTip,
  EuiLink,
  EuiPanel,
  EuiRange,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import React from 'react';
import type { RunSettingsResponse } from '../../../../../common/http_api/run_settings';
import {
  BUDGET_TIERS,
  MIXED,
  TIER_PRESETS,
  type Budget,
  type BudgetTier,
  type KnobId,
} from '../../../../../common/run_settings_model';
import { parseIntervalMinutes } from '../../../../../common/validation';
import { useAiIndexSpend } from '../../../hooks/use_ai_index_spend';
import { useFailedRunsCount } from '../../../hooks/use_failed_runs_count';
import { useCanWriteContextEngine } from '../../../hooks/use_can_write_context_engine';
import { useRunSettingsActions } from '../../../hooks/use_run_settings_actions';
import { formatUsd } from '../../../utils/spend';
import { AUTOMATIONS_PANEL_ID, goToAutomations } from '../automations_panel_id';
import {
  INTERVAL_CHOICES,
  customLabel,
  managedAutomationLabels,
  tierLabels,
} from './run_settings_labels';
import { SettingsRow } from './settings_row';
import { useSaveBarSection } from './settings_save_bar';
import { useRunSettingsDraft, type RunSettingsDraft } from './use_run_settings_draft';

const BUDGET_TICKS: Budget[] = [...BUDGET_TIERS, 'custom'];

const knobTitles: Record<KnobId, string> = {
  dreaming: i18n.translate('xpack.contextEngine.runSettings.knob.dreaming', {
    defaultMessage: 'Dreaming',
  }),
  learn_every: i18n.translate('xpack.contextEngine.runSettings.knob.learnEvery', {
    defaultMessage: 'Learn every',
  }),
  link_relationships: i18n.translate('xpack.contextEngine.runSettings.knob.linkRelationships', {
    defaultMessage: 'Link relationships',
  }),
  tidy_up: i18n.translate('xpack.contextEngine.runSettings.knob.tidyUp', {
    defaultMessage: 'Tidy up',
  }),
  analyze_feedback_every: i18n.translate('xpack.contextEngine.runSettings.knob.analyzeFeedback', {
    defaultMessage: 'Analyze feedback every',
  }),
};

const tierBlurbs: Record<BudgetTier, string> = {
  light: i18n.translate('xpack.contextEngine.runSettings.tierBlurb.light', {
    defaultMessage: 'The least background AI work. Learns slowly, and does not tidy up memory.',
  }),
  normal: i18n.translate('xpack.contextEngine.runSettings.tierBlurb.normal', {
    defaultMessage: 'A balance of freshness and cost for most AI indices.',
  }),
  heavy: i18n.translate('xpack.contextEngine.runSettings.tierBlurb.heavy', {
    defaultMessage:
      'The most background AI work. Learns often and tidies memory more thoroughly on every run.',
  }),
};

const pausedBecauseLabel = i18n.translate('xpack.contextEngine.runSettings.runAsYou', {
  defaultMessage: 'Automations will run as you.',
});

const intervalOptions = (current: string | null | undefined) => {
  const values = current && !INTERVAL_CHOICES.includes(current) ? [current] : [];
  return [...values, ...INTERVAL_CHOICES].map((value) => ({ value, text: value }));
};

const automationName = ({
  kind,
  name,
}: {
  kind?: keyof typeof managedAutomationLabels;
  name: string;
}) => (kind ? managedAutomationLabels[kind] : name);

const StatusBadge = ({ runSettings }: { runSettings: RunSettingsResponse }) => {
  const { status, counts } = runSettings;
  const active = counts.active_managed + counts.active_custom;
  if (status === 'no_automations') {
    return (
      <EuiBadge color="hollow" data-test-subj="contextRunSettingsStatusBadge">
        {i18n.translate('xpack.contextEngine.runSettings.status.none', {
          defaultMessage: 'No automations yet',
        })}
      </EuiBadge>
    );
  }
  if (status === 'paused') {
    return (
      <EuiBadge color="default" iconType="pause" data-test-subj="contextRunSettingsStatusBadge">
        {i18n.translate('xpack.contextEngine.runSettings.status.paused', {
          defaultMessage: 'All automations paused',
        })}
      </EuiBadge>
    );
  }
  if (status === 'partly_paused') {
    return (
      <EuiBadge color="warning" iconType="pause" data-test-subj="contextRunSettingsStatusBadge">
        {i18n.translate('xpack.contextEngine.runSettings.status.partlyPaused', {
          defaultMessage: '{active} active, {paused} paused',
          values: { active, paused: counts.paused },
        })}
      </EuiBadge>
    );
  }
  return (
    <EuiBadge color="success" iconType="check" data-test-subj="contextRunSettingsStatusBadge">
      {i18n.translate('xpack.contextEngine.runSettings.status.active', {
        defaultMessage: '{count, plural, one {# automation active} other {# automations active}}',
        values: { count: active },
      })}
    </EuiBadge>
  );
};

const Stat = ({ label, value, testSubj }: { label: string; value: string; testSubj: string }) => (
  <EuiFlexItem grow={false} data-test-subj={testSubj}>
    <EuiText size="xs" color="subdued">
      <p>{label}</p>
    </EuiText>
    <EuiText size="s">
      <p>
        <strong>{value}</strong>
      </p>
    </EuiText>
  </EuiFlexItem>
);

const SwitchHelp = ({ children }: { children: string }) => (
  <EuiText size="xs" color="subdued">
    <p>{children}</p>
  </EuiText>
);

interface KnobProps {
  runSettings: RunSettingsResponse;
  draft: RunSettingsDraft;
  isDisabled: boolean;
}

const Knobs = ({ runSettings, draft, isDisabled }: KnobProps) => {
  const { knobs: server } = runSettings;
  const { knobs, setKnobs } = draft;
  const mixedSources = server.learn_every.mixed_sources ?? [];
  const tierBase = draft.basedOn ?? 'normal';
  const reset = TIER_PRESETS[tierBase].learnEvery;
  // A setting that waits for Dreaming is open once the draft turns Dreaming on.
  const dreamingComesOn = server.dreaming.available === 'available' && knobs.dreaming;
  const isOff = (knob: keyof typeof server) =>
    server[knob].available === 'disabled' && !(knob !== 'dreaming' && dreamingComesOn);
  const reasonOf = (knob: keyof typeof server) => server[knob].reason;
  const shown = (knob: keyof typeof server) => server[knob].available !== 'hidden';
  const learnEveryDisabled = isDisabled || isOff('learn_every') || !knobs.dreaming;

  return (
    <div data-test-subj="contextRunSettingsKnobs">
      {shown('dreaming') && (
        <EuiFormRow
          label={knobTitles.dreaming}
          fullWidth
          helpText={i18n.translate('xpack.contextEngine.runSettings.knob.dreamingHelp', {
            defaultMessage:
              'Off removes dreaming, transcript dreaming, relationships and tidy up. Their settings are kept for when it is on again.',
          })}
          hasChildLabel={false}
        >
          <EuiSwitch
            compressed
            label={i18n.translate('xpack.contextEngine.runSettings.knob.dreamingLabel', {
              defaultMessage: 'Learn from memories',
            })}
            checked={knobs.dreaming}
            disabled={isDisabled || isOff('dreaming')}
            onChange={(event) => setKnobs({ dreaming: event.target.checked })}
            data-test-subj="contextRunSettingsDreamingSwitch"
          />
        </EuiFormRow>
      )}
      {shown('learn_every') && (
        <EuiFormRow
          label={knobTitles.learn_every}
          fullWidth
          helpText={i18n.translate('xpack.contextEngine.runSettings.knob.learnEveryHelp', {
            defaultMessage: 'Sets dreaming, transcript dreaming and relationships.',
          })}
        >
          {knobs.learnEvery === MIXED ? (
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiBadge color="warning" data-test-subj="contextRunSettingsLearnEveryMixed">
                  {i18n.translate('xpack.contextEngine.runSettings.knob.mixed', {
                    defaultMessage: 'Mixed ({intervals})',
                    values: {
                      // Shortest first, as the confirm table and the dry run list them.
                      intervals: [...new Set(mixedSources.map(({ interval }) => interval))]
                        .sort(
                          (a, b) => (parseIntervalMinutes(a) ?? 0) - (parseIntervalMinutes(b) ?? 0)
                        )
                        .join(', '),
                    },
                  })}
                </EuiBadge>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiIconTip
                  type="info"
                  content={mixedSources
                    .map(({ kind, interval }) =>
                      i18n.translate('xpack.contextEngine.runSettings.knob.mixedSource', {
                        defaultMessage: '{name}: every {interval}',
                        values: { name: managedAutomationLabels[kind], interval },
                      })
                    )
                    .join('. ')}
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="xs"
                  isDisabled={learnEveryDisabled}
                  onClick={() => setKnobs({ learn_every: reset })}
                  data-test-subj="contextRunSettingsLearnEveryReset"
                >
                  {i18n.translate('xpack.contextEngine.runSettings.knob.resetTo', {
                    defaultMessage: 'Reset to {interval}',
                    values: { interval: reset },
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            </EuiFlexGroup>
          ) : (
            <EuiSelect
              compressed
              aria-label={knobTitles.learn_every}
              options={intervalOptions(knobs.learnEvery)}
              value={knobs.learnEvery}
              disabled={learnEveryDisabled}
              onChange={(event) => setKnobs({ learn_every: event.target.value })}
              data-test-subj="contextRunSettingsLearnEvery"
            />
          )}
        </EuiFormRow>
      )}
      {shown('tidy_up') && (
        <EuiFormRow
          label={knobTitles.tidy_up}
          fullWidth
          helpText={i18n.translate('xpack.contextEngine.runSettings.knob.tidyUpHelp', {
            defaultMessage:
              'Merges duplicates and removes stale facts. Report lists the changes; Apply makes them.',
          })}
        >
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiSwitch
                compressed
                label={i18n.translate('xpack.contextEngine.runSettings.knob.tidyUpOn', {
                  defaultMessage: 'On',
                })}
                checked={knobs.tidyUp.enabled}
                disabled={isDisabled || isOff('tidy_up') || !knobs.dreaming}
                onChange={(event) => setKnobs({ tidy_up: { enabled: event.target.checked } })}
                data-test-subj="contextRunSettingsTidyUpSwitch"
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiSelect
                compressed
                aria-label={i18n.translate('xpack.contextEngine.runSettings.knob.tidyUpEvery', {
                  defaultMessage: 'Tidy up every',
                })}
                options={intervalOptions(knobs.tidyUp.every)}
                value={knobs.tidyUp.every}
                disabled={
                  isDisabled || !knobs.tidyUp.enabled || isOff('tidy_up') || !knobs.dreaming
                }
                onChange={(event) => setKnobs({ tidy_up: { every: event.target.value } })}
                data-test-subj="contextRunSettingsTidyUpEvery"
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonGroup
                buttonSize="compressed"
                legend={i18n.translate('xpack.contextEngine.runSettings.knob.tidyUpMode', {
                  defaultMessage: 'Tidy up mode',
                })}
                isDisabled={
                  isDisabled || !knobs.tidyUp.enabled || isOff('tidy_up') || !knobs.dreaming
                }
                idSelected={knobs.tidyUp.mode}
                options={[
                  {
                    id: 'report',
                    label: i18n.translate('xpack.contextEngine.runSettings.knob.modeReport', {
                      defaultMessage: 'Report',
                    }),
                  },
                  {
                    id: 'apply',
                    label: i18n.translate('xpack.contextEngine.runSettings.knob.modeApply', {
                      defaultMessage: 'Apply',
                    }),
                  },
                ]}
                onChange={(id) =>
                  setKnobs({ tidy_up: { mode: id === 'apply' ? 'apply' : 'report' } })
                }
                data-test-subj="contextRunSettingsTidyUpMode"
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFormRow>
      )}
      {shown('analyze_feedback_every') && knobs.analyzeFeedbackEvery !== null && (
        <EuiFormRow
          label={knobTitles.analyze_feedback_every}
          fullWidth
          helpText={i18n.translate('xpack.contextEngine.runSettings.knob.feedbackHelp', {
            defaultMessage: 'How often feedback analysis runs.',
          })}
        >
          <EuiSelect
            compressed
            aria-label={knobTitles.analyze_feedback_every}
            options={intervalOptions(knobs.analyzeFeedbackEvery)}
            value={knobs.analyzeFeedbackEvery}
            disabled={isDisabled}
            onChange={(event) => setKnobs({ analyze_feedback_every: event.target.value })}
            data-test-subj="contextRunSettingsFeedbackEvery"
          />
        </EuiFormRow>
      )}
      {(isOff('learn_every') || isOff('dreaming')) && (
        <SwitchHelp>{reasonOf('dreaming') ?? reasonOf('learn_every') ?? ''}</SwitchHelp>
      )}
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued">
        <p>
          {i18n.translate('xpack.contextEngine.runSettings.knob.footerBefore', {
            defaultMessage:
              'Changing any of these makes the budget Custom. Per-automation details are in',
          })}{' '}
          <EuiLink
            href={`#${AUTOMATIONS_PANEL_ID}`}
            onClick={(event: React.MouseEvent) => {
              event.preventDefault();
              goToAutomations();
            }}
            data-test-subj="contextRunSettingsAutomationsLink"
          >
            {i18n.translate('xpack.contextEngine.runSettings.knob.footerLink', {
              defaultMessage: 'Automations',
            })}
          </EuiLink>
          .
        </p>
      </EuiText>
    </div>
  );
};

const TierCard = ({
  tier,
  runSettings,
}: {
  tier: BudgetTier;
  runSettings: RunSettingsResponse;
}) => {
  const preset = TIER_PRESETS[tier];
  const relationshipsAvailable = runSettings.knobs.link_relationships.available !== 'hidden';
  return (
    <EuiPanel color="subdued" hasBorder paddingSize="m" data-test-subj="contextRunSettingsTierCard">
      <EuiTitle size="xs">
        <h3>{tierLabels[tier]}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText size="s">
        <p>{tierBlurbs[tier]}</p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="l" responsive={false}>
        <Stat
          testSubj="contextRunSettingsTierLearns"
          label={i18n.translate('xpack.contextEngine.runSettings.tierCard.learns', {
            defaultMessage: 'Learns',
          })}
          value={i18n.translate('xpack.contextEngine.runSettings.tierCard.every', {
            defaultMessage: 'Every {interval}',
            values: { interval: preset.learnEvery },
          })}
        />
        {relationshipsAvailable && (
          <Stat
            testSubj="contextRunSettingsTierRelationships"
            label={i18n.translate('xpack.contextEngine.runSettings.tierCard.relationships', {
              defaultMessage: 'Relationships',
            })}
            value={
              preset.linkRelationships
                ? i18n.translate('xpack.contextEngine.runSettings.tierCard.on', {
                    defaultMessage: 'On',
                  })
                : i18n.translate('xpack.contextEngine.runSettings.tierCard.off', {
                    defaultMessage: 'Off',
                  })
            }
          />
        )}
      </EuiFlexGroup>
    </EuiPanel>
  );
};

const SwitchModal = ({ draft }: { draft: RunSettingsDraft }) => {
  const { pendingSwitch, confirmSwitch, cancelSwitch } = draft;
  const titleId = useGeneratedHtmlId();
  if (!pendingSwitch) {
    return null;
  }
  const label = tierLabels[pendingSwitch.tier];
  return (
    <EuiConfirmModal
      aria-labelledby={titleId}
      titleProps={{ id: titleId }}
      title={i18n.translate('xpack.contextEngine.runSettings.switchModal.title', {
        defaultMessage: 'Switch to {tier}?',
        values: { tier: label },
      })}
      onCancel={cancelSwitch}
      onConfirm={confirmSwitch}
      cancelButtonText={i18n.translate('xpack.contextEngine.runSettings.switchModal.cancel', {
        defaultMessage: 'Cancel',
      })}
      confirmButtonText={i18n.translate('xpack.contextEngine.runSettings.switchModal.confirm', {
        defaultMessage: 'Switch to {tier}',
        values: { tier: label },
      })}
      defaultFocusedButton={pendingSwitch.blocked === undefined ? 'confirm' : 'cancel'}
      confirmButtonDisabled={pendingSwitch.blocked !== undefined}
      data-test-subj="contextRunSettingsSwitchModal"
    >
      {pendingSwitch.blocked !== undefined && (
        <>
          <KbnDangerCallout
            size="s"
            title={i18n.translate('xpack.contextEngine.runSettings.switchModal.blockedTitle', {
              defaultMessage: 'This budget cannot be applied',
            })}
            text={<p>{pendingSwitch.blocked}</p>}
            data-test-subj="contextRunSettingsSwitchBlocked"
          />
          <EuiSpacer size="s" />
        </>
      )}
      {pendingSwitch.overwrites.length > 0 && (
        <>
          <p>
            {i18n.translate('xpack.contextEngine.runSettings.switchModal.body', {
              defaultMessage: 'These settings were changed by hand and will be overwritten:',
            })}
          </p>
          <EuiSpacer size="s" />
          <EuiBasicTable
            tableCaption={i18n.translate('xpack.contextEngine.runSettings.switchModal.caption', {
              defaultMessage: 'Settings that change',
            })}
            items={pendingSwitch.overwrites.map((row) => ({
              ...row,
              setting: knobTitles[row.knob],
            }))}
            columns={[
              {
                field: 'setting',
                name: i18n.translate('xpack.contextEngine.runSettings.switchModal.setting', {
                  defaultMessage: 'Setting',
                }),
              },
              {
                field: 'now',
                name: i18n.translate('xpack.contextEngine.runSettings.switchModal.now', {
                  defaultMessage: 'Now',
                }),
              },
              {
                field: 'after',
                name: i18n.translate('xpack.contextEngine.runSettings.switchModal.after', {
                  defaultMessage: 'After',
                }),
              },
            ]}
          />
        </>
      )}
    </EuiConfirmModal>
  );
};

interface EffortAndCostPanelProps {
  aiIndexId: string;
  runSettings: RunSettingsResponse;
}

/**
 * The AI index's budget and run control: a budget tier, the Run automations switch, and the
 * settings a Custom budget lets the user change. Edits are saved with the Settings tab's save bar.
 */
export const EffortAndCostPanel = ({ aiIndexId, runSettings }: EffortAndCostPanelProps) => {
  const draft = useRunSettingsDraft(aiIndexId, runSettings);
  // Every change here is a write that needs Context Engine write access and the privilege to
  // update workflows. Without them the controls stay still, and say why.
  const canWrite = useCanWriteContextEngine();
  const { canUpdateWorkflow } = useWorkflowsCapabilities();
  const canEdit = canWrite && canUpdateWorkflow;
  const missingPrivilege = !canWrite
    ? i18n.translate('xpack.contextEngine.runSettings.needsWriteAccess', {
        defaultMessage: 'You need write access to Context Engine to change this.',
      })
    : !canUpdateWorkflow
      ? i18n.translate('xpack.contextEngine.runSettings.needsWorkflowsUpdate', {
          defaultMessage: 'You need the Workflows update privilege to change this.',
        })
      : undefined;
  const { save, pause, resume, isBusy } = useRunSettingsActions(aiIndexId);
  const { spend } = useAiIndexSpend(aiIndexId);
  const failedRuns = useFailedRunsCount(
    runSettings.workflows.filter(({ valid }) => valid).map(({ workflow_id: id }) => id)
  );
  const { pause: pauseState, status, counts } = runSettings;
  const switchId = useGeneratedHtmlId({ prefix: 'contextRunSettingsSwitch' });

  const { isFailed, isSaving } = useSaveBarSection({
    id: 'run_settings',
    order: 2,
    dirtyCount: draft.dirtyCount,
    canSave: draft.request !== undefined,
    save: async () => {
      if (!draft.request) {
        return true;
      }
      const result = await save(draft.request);
      if (result) {
        draft.discard();
      }
      return result !== undefined;
    },
    discard: draft.discard,
  });

  const hasNoAutomations = status === 'no_automations';
  const isPaused = pauseState.paused;
  const budgetTickIndex = BUDGET_TICKS.indexOf(draft.budget);
  // The budget sets how often dreaming and the automations that follow it run, so it waits for
  // dreaming to be on. A dreaming that is set up but off can still be turned on from here.
  const budgetLocked = !draft.knobs.dreaming;
  const dreamingAvailability = runSettings.knobs.dreaming.available;
  const lockedHint =
    dreamingAvailability === 'available'
      ? i18n.translate('xpack.contextEngine.runSettings.budget.lockedOff', {
          defaultMessage: 'Dreaming is off. Turn it on, under Custom, to change the budget.',
        })
      : dreamingAvailability === 'hidden'
        ? i18n.translate('xpack.contextEngine.runSettings.budget.lockedUnavailable', {
            defaultMessage:
              'The budget applies to dreaming, which is not available for this AI index.',
          })
        : i18n.translate('xpack.contextEngine.runSettings.budget.lockedNotSetUp', {
            defaultMessage:
              'Set up dreaming to change the budget. Saving the first dreaming setup stores {tier}.',
            values: {
              tier: tierLabels[
                draft.budget === 'custom' ? (draft.basedOn ?? 'normal') : draft.budget
              ],
            },
          });

  return (
    <EuiPanel hasBorder paddingSize="l" data-test-subj="contextAiIndexEffortAndCostPanel">
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h2>
              {i18n.translate('xpack.contextEngine.runSettings.title', {
                defaultMessage: 'Effort and cost',
              })}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <StatusBadge runSettings={runSettings} />
        </EuiFlexItem>
        <EuiFlexItem />
        <EuiFlexItem grow={false}>
          <EuiToolTip content={missingPrivilege} data-test-subj="contextRunSettingsNeedsPrivilege">
            <EuiSwitch
              id={switchId}
              label={i18n.translate('xpack.contextEngine.runSettings.runAutomations', {
                defaultMessage: 'Run automations',
              })}
              checked={!isPaused}
              disabled={hasNoAutomations || isBusy || !canEdit}
              onChange={() => (isPaused ? resume() : pause())}
              data-test-subj="contextRunSettingsRunAutomations"
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        <p>
          {i18n.translate('xpack.contextEngine.runSettings.subtitle', {
            defaultMessage: 'How much this AI index spends on background AI work.',
          })}
        </p>
      </EuiText>
      {missingPrivilege !== undefined && (
        <EuiText size="xs" color="subdued" data-test-subj="contextRunSettingsReadOnly">
          <p>{missingPrivilege}</p>
        </EuiText>
      )}
      {hasNoAutomations && (
        <EuiText size="xs" color="subdued" data-test-subj="contextRunSettingsNoAutomations">
          <p>
            {i18n.translate('xpack.contextEngine.runSettings.noAutomations', {
              defaultMessage:
                'Run automations is off until this AI index has an automation. Set up dreaming or add an automation.',
            })}
          </p>
        </EuiText>
      )}
      {isPaused && (
        <EuiText size="xs" color="subdued" data-test-subj="contextRunSettingsRunAsYou">
          <p>{pausedBecauseLabel}</p>
        </EuiText>
      )}
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="xl" responsive={false} wrap>
        <Stat
          testSubj="contextRunSettingsStatActive"
          label={i18n.translate('xpack.contextEngine.runSettings.stat.active', {
            defaultMessage: 'Active',
          })}
          value={
            counts.active_managed + counts.active_custom === 0
              ? '0'
              : i18n.translate('xpack.contextEngine.runSettings.stat.activeValue', {
                  defaultMessage: '{managed} managed, {custom} custom',
                  values: { managed: counts.active_managed, custom: counts.active_custom },
                })
          }
        />
        <Stat
          testSubj="contextRunSettingsStatPaused"
          label={i18n.translate('xpack.contextEngine.runSettings.stat.paused', {
            defaultMessage: 'Paused',
          })}
          value={
            runSettings.paused_automations.length > 0
              ? runSettings.paused_automations.map(automationName).join(', ')
              : String(counts.paused)
          }
        />
        <Stat
          testSubj="contextRunSettingsStatFailed"
          label={i18n.translate('xpack.contextEngine.runSettings.stat.failed', {
            defaultMessage: 'Failed runs (24h)',
          })}
          value={
            failedRuns.isIncomplete && failedRuns.count === 0
              ? '-'
              : failedRuns.isCapped || failedRuns.isIncomplete
                ? `${failedRuns.count}+`
                : String(failedRuns.count)
          }
        />
      </EuiFlexGroup>
      {isFailed && (
        <>
          <EuiSpacer size="m" />
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.contextEngine.runSettings.saveFailedTitle', {
              defaultMessage: 'The budget and settings were not saved',
            })}
            text={
              <p>
                {i18n.translate('xpack.contextEngine.runSettings.saveFailedBody', {
                  defaultMessage:
                    'Your other changes were saved. These changes are still unsaved. Save again to retry.',
                })}
              </p>
            }
            data-test-subj="contextRunSettingsSaveFailed"
          />
        </>
      )}
      {isPaused && (
        <>
          <EuiSpacer size="m" />
          <KbnInfoCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.contextEngine.runSettings.pausedCallout', {
              defaultMessage: 'All automations are paused. Changes apply when you resume.',
            })}
            data-test-subj="contextRunSettingsPausedCallout"
          />
        </>
      )}
      {status === 'partly_paused' && (
        <>
          <EuiSpacer size="m" />
          <KbnWarningCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.contextEngine.runSettings.partlyPausedCallout', {
              defaultMessage:
                '{count, plural, one {# automation is paused} other {# automations are paused}}',
              values: { count: runSettings.paused_automations.length },
            })}
            data-test-subj="contextRunSettingsPartlyPausedCallout"
            text={
              <p>
                {i18n.translate('xpack.contextEngine.runSettings.partlyPausedBody', {
                  defaultMessage:
                    '{names} was disabled in the Workflows app or through the API, so the budget shows Custom. Resuming runs {count, plural, one {it} other {them}} as you.',
                  values: {
                    names: runSettings.paused_automations.map(automationName).join(', '),
                    count: runSettings.paused_automations.length,
                  },
                })}
              </p>
            }
            actionProps={{
              primary: {
                children: i18n.translate('xpack.contextEngine.runSettings.resumeAll', {
                  defaultMessage: 'Resume all',
                }),
                onClick: () => resume(),
                isDisabled: isBusy || !canEdit,
                'data-test-subj': 'contextRunSettingsResumeAll',
              },
            }}
          />
        </>
      )}
      <EuiSpacer size="m" />
      <SettingsRow
        title={i18n.translate('xpack.contextEngine.runSettings.budget.title', {
          defaultMessage: 'Budget',
        })}
        description={i18n.translate('xpack.contextEngine.runSettings.budget.description', {
          defaultMessage: 'Applies to every managed automation of this AI index.',
        })}
        data-test-subj="contextRunSettingsBudget"
      >
        <EuiRange
          fullWidth
          min={0}
          max={BUDGET_TICKS.length - 1}
          step={1}
          showTicks
          aria-label={i18n.translate('xpack.contextEngine.runSettings.budget.ariaLabel', {
            defaultMessage: 'Budget',
          })}
          ticks={BUDGET_TICKS.map((budget, index) => ({
            label: budget === 'custom' ? customLabel : tierLabels[budget],
            value: index,
          }))}
          value={budgetTickIndex}
          disabled={draft.isCheckingSwitch || isSaving || !canEdit || budgetLocked}
          onChange={(event) => {
            if (canEdit && !budgetLocked) {
              draft.chooseBudget(BUDGET_TICKS[Number(event.currentTarget.value)] ?? 'normal');
            }
          }}
          data-test-subj="contextRunSettingsBudgetRange"
        />
        {budgetLocked && (
          <EuiText size="xs" color="subdued" data-test-subj="contextRunSettingsBudgetLocked">
            <p>{lockedHint}</p>
          </EuiText>
        )}
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            {draft.budget === 'custom' ? (
              <EuiBadge color="warning" data-test-subj="contextRunSettingsBudgetBadge">
                {i18n.translate('xpack.contextEngine.runSettings.budget.customBadge', {
                  defaultMessage: 'Custom (based on {tier})',
                  values: { tier: tierLabels[draft.basedOn ?? 'normal'] },
                })}
              </EuiBadge>
            ) : (
              <EuiBadge color="primary" data-test-subj="contextRunSettingsBudgetBadge">
                {tierLabels[draft.budget]}
              </EuiBadge>
            )}
          </EuiFlexItem>
          {draft.budget === 'custom' && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                isDisabled={isSaving || !canEdit || budgetLocked}
                onClick={() => draft.chooseBudget(draft.basedOn ?? 'normal')}
                data-test-subj="contextRunSettingsResetToTier"
              >
                {i18n.translate('xpack.contextEngine.runSettings.budget.reset', {
                  defaultMessage: 'Reset to {tier}',
                  values: { tier: tierLabels[draft.basedOn ?? 'normal'] },
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
          <EuiFlexItem />
          {spend && (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued" data-test-subj="contextRunSettingsSpend">
                <p>
                  {i18n.translate('xpack.contextEngine.runSettings.budget.spend', {
                    defaultMessage: 'AI spend, month to date:',
                  })}{' '}
                  <strong>{formatUsd(spend.ai_index.cost_usd)}</strong>
                  {' · '}
                  <EuiLink
                    href="#contextAiIndexSpendPanel"
                    onClick={(event: React.MouseEvent) => {
                      event.preventDefault();
                      document
                        .querySelector('[data-test-subj="contextAiIndexSpendPanel"]')
                        ?.scrollIntoView?.();
                    }}
                    data-test-subj="contextRunSettingsViewSpend"
                  >
                    {i18n.translate('xpack.contextEngine.runSettings.budget.viewSpend', {
                      defaultMessage: 'View AI spend',
                    })}
                  </EuiLink>
                </p>
              </EuiText>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        {draft.budget !== 'custom' ? (
          <TierCard tier={draft.budget} runSettings={runSettings} />
        ) : (
          <Knobs
            runSettings={runSettings}
            draft={draft}
            isDisabled={draft.isCheckingSwitch || isSaving || !canEdit}
          />
        )}
        <EuiSpacer size="m" />
        <KbnInfoCallout
          size="s"
          title={i18n.translate('xpack.contextEngine.runSettings.tiersNote', {
            defaultMessage:
              'Tiers reschedule managed automations only. Custom and template automations are paused by Run automations but never rescheduled.',
          })}
        />
      </SettingsRow>
      <SwitchModal draft={draft} />
    </EuiPanel>
  );
};
