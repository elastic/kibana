/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { DASHBOARD_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import React, { useMemo } from 'react';
import {
  TOKEN_USAGE_DASHBOARD_ID,
  type AiIndexSpendResponse,
  type OtherWorkflowsSpend,
  type SpendTotals,
  type TokenTotals,
  type WorkflowSpend,
} from '../../../../common/spend';
import { useAiIndexSpend } from '../../hooks/use_ai_index_spend';
import { useCloudBillingUrl } from '../../hooks/use_cloud_billing_url';
import { useKibana } from '../../hooks/use_kibana';
import { useWorkflowNames } from '../../hooks/use_workflow_names';
import { formatPeriodDates, formatTokens, formatUsd } from '../../utils/spend';
import { AiIndexDetailPanelDescription } from './ai_index_detail_panel_description';

const totalTokens = ({ input_tokens: input, output_tokens: output }: TokenTotals) => input + output;

/** Prices are available but none of the tokens could be priced, so a cost would read as zero. */
const hasOnlyUnpricedTokens = (spend: SpendTotals) =>
  totalTokens(spend.tokens) > 0 && spend.unpriced_tokens >= totalTokens(spend.tokens);

const TokenBreakdown = ({ tokens }: { tokens: TokenTotals }) => (
  <>
    {tokens.cached_tokens > 0
      ? i18n.translate('xpack.contextEngine.aiIndexDetail.spend.inputWithCached', {
          defaultMessage: 'Input {input} ({cached} cached)',
          values: {
            input: formatTokens(tokens.input_tokens),
            cached: formatTokens(tokens.cached_tokens),
          },
        })
      : i18n.translate('xpack.contextEngine.aiIndexDetail.spend.input', {
          defaultMessage: 'Input {input}',
          values: { input: formatTokens(tokens.input_tokens) },
        })}
    {' · '}
    {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.output', {
      defaultMessage: 'Output {output}',
      values: { output: formatTokens(tokens.output_tokens) },
    })}
  </>
);

const Headline = ({ spend, hasPrices }: { spend: SpendTotals; hasPrices: boolean }) => {
  if (!hasPrices || hasOnlyUnpricedTokens(spend)) {
    return (
      <>
        {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.headlineTokens', {
          defaultMessage: '{total} tokens',
          values: { total: formatTokens(totalTokens(spend.tokens)) },
        })}
      </>
    );
  }
  return (
    <>
      {spend.unpriced_tokens > 0
        ? i18n.translate('xpack.contextEngine.aiIndexDetail.spend.headlineCostPartial', {
            defaultMessage: 'At least {cost}',
            values: { cost: formatUsd(spend.cost_usd) },
          })
        : formatUsd(spend.cost_usd)}
    </>
  );
};

const WorkflowRow = ({
  entry,
  name,
  hasPrices,
}: {
  entry: WorkflowSpend;
  name: string;
  hasPrices: boolean;
}) => (
  <EuiFlexGroup
    alignItems="center"
    gutterSize="s"
    responsive={false}
    data-test-subj="contextAiIndexSpendWorkflowRow"
  >
    <EuiFlexItem css={{ minWidth: 0 }}>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
          <EuiText size="s" className="eui-textTruncate">
            <strong>{name}</strong>
          </EuiText>
        </EuiFlexItem>
        {entry.removed && (
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow" data-test-subj="contextAiIndexSpendWorkflowRemovedBadge">
              {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.removedBadge', {
                defaultMessage: 'Removed',
              })}
            </EuiBadge>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiText size="xs" color="subdued">
        <TokenBreakdown tokens={entry.spend.tokens} />
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size="s" data-test-subj="contextAiIndexSpendWorkflowCost">
        <Headline spend={entry.spend} hasPrices={hasPrices} />
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const OtherWorkflowsRow = ({
  other,
  hasPrices,
}: {
  other: OtherWorkflowsSpend;
  hasPrices: boolean;
}) => (
  <EuiFlexGroup
    alignItems="center"
    gutterSize="s"
    responsive={false}
    data-test-subj="contextAiIndexSpendOtherWorkflowsRow"
  >
    <EuiFlexItem css={{ minWidth: 0 }}>
      <EuiText size="s">
        <strong>
          {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.otherWorkflows', {
            defaultMessage: 'Other workflows ({count})',
            values: { count: other.count },
          })}
        </strong>
      </EuiText>
      <EuiText size="xs" color="subdued">
        <TokenBreakdown tokens={other.spend.tokens} />
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size="s">
        <Headline spend={other.spend} hasPrices={hasPrices} />
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const WorkflowBreakdown = ({
  workflows,
  other,
  hasPrices,
}: {
  workflows: WorkflowSpend[];
  other?: OtherWorkflowsSpend;
  hasPrices: boolean;
}) => {
  const workflowIds = useMemo(() => workflows.map(({ workflow_id: id }) => id), [workflows]);
  const names = useWorkflowNames(workflowIds);

  return (
    <div data-test-subj="contextAiIndexSpendBreakdown">
      <EuiTitle size="xxs">
        <h3>
          {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.breakdownTitle', {
            defaultMessage: 'By automation',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      {workflows.length === 0 && !other ? (
        <EuiText size="s" color="subdued" data-test-subj="contextAiIndexSpendBreakdownEmpty">
          {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.breakdownEmpty', {
            defaultMessage: 'No automation run has used tokens in this period yet.',
          })}
        </EuiText>
      ) : (
        <EuiFlexGroup direction="column" gutterSize="s">
          {workflows.map((entry) => (
            <EuiFlexItem key={entry.workflow_id}>
              <WorkflowRow
                entry={entry}
                name={names.get(entry.workflow_id) ?? entry.workflow_name ?? entry.workflow_id}
                hasPrices={hasPrices}
              />
            </EuiFlexItem>
          ))}
          {other && (
            <EuiFlexItem>
              <OtherWorkflowsRow other={other} hasPrices={hasPrices} />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      )}
    </div>
  );
};

const SpendLinks = ({ dashboardReadable }: { dashboardReadable: boolean }) => {
  const {
    services: { share },
  } = useKibana();
  const billingUrl = useCloudBillingUrl();
  const dashboardHref = useMemo(
    () =>
      dashboardReadable
        ? share.url.locators
            .get<{ dashboardId: string }>(DASHBOARD_APP_LOCATOR)
            ?.getRedirectUrl({ dashboardId: TOKEN_USAGE_DASHBOARD_ID })
        : undefined,
    [dashboardReadable, share.url.locators]
  );

  if (!dashboardHref && !billingUrl) {
    return null;
  }
  return (
    <EuiFlexGroup gutterSize="l" responsive={false} wrap data-test-subj="contextAiIndexSpendLinks">
      {dashboardHref && (
        <EuiFlexItem grow={false}>
          <EuiLink href={dashboardHref} data-test-subj="contextAiIndexSpendDashboardLink">
            {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.dashboardLink', {
              defaultMessage: 'Token usage across Kibana',
            })}
          </EuiLink>
        </EuiFlexItem>
      )}
      {billingUrl && (
        <EuiFlexItem grow={false}>
          <EuiLink
            href={billingUrl}
            target="_blank"
            external
            data-test-subj="contextAiIndexSpendBillingLink"
          >
            {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.billingLink', {
              defaultMessage: 'Cloud billing',
            })}
          </EuiLink>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

const SpendSummary = ({ spend }: { spend: AiIndexSpendResponse }) => {
  const { ai_index: aiIndex } = spend;
  const hasPrices = spend.pricing.source !== 'unavailable';

  return (
    <div data-test-subj="contextAiIndexSpendSummary">
      <EuiText>
        <h3 data-test-subj="contextAiIndexSpendHeadline">
          <Headline spend={aiIndex} hasPrices={hasPrices} />
        </h3>
      </EuiText>
      <EuiText size="s" color="subdued" data-test-subj="contextAiIndexSpendTokens">
        <TokenBreakdown tokens={aiIndex.tokens} />
      </EuiText>
      {hasPrices && aiIndex.unpriced_tokens > 0 && (
        <EuiText size="xs" color="subdued" data-test-subj="contextAiIndexSpendUnpriced">
          {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.unpricedTokens', {
            defaultMessage: '{unpriced} tokens are from models without a known price.',
            values: { unpriced: formatTokens(aiIndex.unpriced_tokens) },
          })}
        </EuiText>
      )}
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued" data-test-subj="contextAiIndexSpendEstimateNote">
        {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.estimateNote', {
          defaultMessage:
            'The cost is an estimate based on list prices. Setup agent conversations and test runs are not included.',
        })}
      </EuiText>
      <EuiSpacer size="m" />
      <SpendLinks dashboardReadable={spend.token_usage_dashboard_readable} />
      <EuiSpacer size="l" />
      <WorkflowBreakdown
        workflows={spend.workflows}
        other={spend.other_workflows}
        hasPrices={hasPrices}
      />
    </div>
  );
};

interface SpendPanelProps {
  aiIndexId: string | undefined;
}

/** AI spend of the AI index's automation runs in the current budget window, in total and per automation. */
export const SpendPanel = ({ aiIndexId }: SpendPanelProps) => {
  const { spend, isLoading, error } = useAiIndexSpend(aiIndexId);
  const dates = spend ? formatPeriodDates(spend.period) : undefined;

  return (
    <EuiPanel hasBorder paddingSize="l" data-test-subj="contextAiIndexSpendPanel">
      <EuiTitle size="s">
        <h2>
          {i18n.translate('xpack.contextEngine.aiIndexDetail.spend.title', {
            defaultMessage: 'AI spend',
          })}
        </h2>
      </EuiTitle>
      <AiIndexDetailPanelDescription>
        {dates
          ? i18n.translate('xpack.contextEngine.aiIndexDetail.spend.descriptionWithPeriod', {
              defaultMessage:
                'Estimated cost of the AI models this AI index’s automations used from {start} to {end} (UTC). The period resets on {reset}.',
              values: { start: dates.start, end: dates.end, reset: dates.reset },
            })
          : i18n.translate('xpack.contextEngine.aiIndexDetail.spend.description', {
              defaultMessage:
                'Estimated cost of the AI models this AI index’s automations used this month.',
            })}
      </AiIndexDetailPanelDescription>
      <EuiSpacer size="m" />
      {error ? (
        <KbnWarningCallout
          announceOnMount
          size="s"
          title={i18n.translate('xpack.contextEngine.aiIndexDetail.spend.loadError', {
            defaultMessage: 'Unable to load the AI spend',
          })}
          data-test-subj="contextAiIndexSpendError"
        >
          {error.message}
        </KbnWarningCallout>
      ) : isLoading || !spend ? (
        <EuiSkeletonText lines={3} data-test-subj="contextAiIndexSpendLoading" />
      ) : (
        <>
          {spend.pricing.source === 'unavailable' && (
            <>
              <KbnWarningCallout
                announceOnMount
                size="s"
                title={i18n.translate('xpack.contextEngine.aiIndexDetail.spend.pricesUnavailable', {
                  defaultMessage:
                    'Model prices are unavailable, so spend cannot be estimated. Token counts are still reported.',
                })}
                data-test-subj="contextAiIndexSpendPricesUnavailable"
              />
              <EuiSpacer size="m" />
            </>
          )}
          <SpendSummary spend={spend} />
        </>
      )}
    </EuiPanel>
  );
};
