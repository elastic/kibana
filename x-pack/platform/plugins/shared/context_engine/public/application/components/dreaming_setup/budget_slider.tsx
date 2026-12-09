/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiRange, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import {
  AI_INDEX_BUDGETS,
  BUDGET_TIER_TABLE,
  budgetRunsRelationships,
  budgetTierValue,
  isBudgetTier,
  type AiIndexBudget,
  type BudgetTier,
} from '../../../../common/dreaming_budget';

const BUDGET_LABELS: Record<AiIndexBudget, string> = {
  light: i18n.translate('xpack.contextEngine.budget.light', {
    defaultMessage: 'Light',
  }),
  normal: i18n.translate('xpack.contextEngine.budget.normal', {
    defaultMessage: 'Normal',
  }),
  heavy: i18n.translate('xpack.contextEngine.budget.heavy', {
    defaultMessage: 'Heavy',
  }),
  custom: i18n.translate('xpack.contextEngine.budget.custom', {
    defaultMessage: 'Custom',
  }),
};

const TICKS = AI_INDEX_BUDGETS.map((budget, index) => ({
  value: index,
  label: BUDGET_LABELS[budget],
}));

const sliderLabel = i18n.translate('xpack.contextEngine.budget.sliderLabel', {
  defaultMessage: 'Budget',
});

const needsContentReason = i18n.translate('xpack.contextEngine.budget.needsContent', {
  defaultMessage:
    'Normal and Heavy run maintenance, which needs at least one fact or entity type. Add one to choose them.',
});

/** What a tier runs, read from the tier table. */
export const budgetSummaryOf = (tier: BudgetTier): string => {
  const dreamingInterval = String(budgetTierValue(tier, 'dreaming.schedule.interval'));
  const relationships = budgetRunsRelationships(tier);
  const maintains = budgetTierValue(tier, 'dreaming.maintenance.enabled') === true;
  if (!maintains) {
    return i18n.translate('xpack.contextEngine.budget.summaryNoMaintenance', {
      defaultMessage:
        'Dreaming and transcript dreaming run every {dreamingInterval}. {relationships, select, true {Relationships are built.} other {Relationships are not built.}} Maintenance is off.',
      values: { dreamingInterval, relationships },
    });
  }
  return i18n.translate('xpack.contextEngine.budget.summaryMaintenance', {
    defaultMessage:
      'Dreaming and transcript dreaming run every {dreamingInterval}. {relationships, select, true {Relationships are built.} other {Relationships are not built.}} Maintenance runs every {maintenanceInterval}, reviewing {sweepSize} unchanged items against {neighbors} similar items each.',
    values: {
      dreamingInterval,
      relationships,
      maintenanceInterval: String(budgetTierValue(tier, 'dreaming.maintenance.schedule.interval')),
      sweepSize: budgetTierValue(tier, 'dreaming.maintenance.sweep_size') as number,
      neighbors: budgetTierValue(tier, 'dreaming.maintenance.neighbors') as number,
    },
  });
};

/** Whether a budget may be picked: Normal and Heavy turn maintenance on, which needs something to maintain. */
const needsContent = (budget: AiIndexBudget): boolean =>
  isBudgetTier(budget) &&
  BUDGET_TIER_TABLE[budget].settings.some(
    ({ path, value }) => path === 'dreaming.maintenance.enabled' && value === true
  );

interface BudgetSliderProps {
  budget: AiIndexBudget;
  onChange: (budget: AiIndexBudget) => void;
  /** Whether the config builds anything. While it does not, the tiers that turn maintenance on cannot be picked. */
  buildsAnything: boolean;
  isDisabled?: boolean;
  /** Shows what the selected tier runs. */
  showSummary?: boolean;
}

/** Picks how much the memory automations of an AI index cost: Light, Normal, Heavy or Custom. */
export const BudgetSlider = ({
  budget,
  onChange,
  buildsAnything,
  isDisabled = false,
  showSummary = true,
}: BudgetSliderProps) => {
  const isPickable = (candidate: AiIndexBudget) => buildsAnything || !needsContent(candidate);
  const hasBlockedTier = !buildsAnything;

  return (
    <div data-test-subj="contextBudgetSlider">
      <EuiRange
        fullWidth
        min={0}
        max={AI_INDEX_BUDGETS.length - 1}
        step={1}
        showTicks
        ticks={TICKS}
        value={AI_INDEX_BUDGETS.indexOf(budget)}
        disabled={isDisabled}
        aria-label={sliderLabel}
        aria-valuetext={BUDGET_LABELS[budget]}
        onChange={(event) => {
          const next = AI_INDEX_BUDGETS[Number(event.currentTarget.value)];
          if (next !== undefined && next !== budget && isPickable(next)) {
            onChange(next);
          }
        }}
        data-test-subj="contextBudgetSliderRange"
      />
      {hasBlockedTier && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued" data-test-subj="contextBudgetSliderBlockedReason">
            <p>{needsContentReason}</p>
          </EuiText>
        </>
      )}
      {showSummary && isBudgetTier(budget) && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" color="subdued" data-test-subj="contextBudgetSummary">
            <p>{budgetSummaryOf(budget)}</p>
          </EuiText>
        </>
      )}
    </div>
  );
};
