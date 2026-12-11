/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import type { BrowserApiToolDefinition } from '@kbn/agent-builder-browser/tools/browser_api_tool';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import type { EmbeddableConversationProps } from '@kbn/agent-builder-browser';
import { i18n } from '@kbn/i18n';
import { lazySchema, z } from '@kbn/zod/v4';
import { useEffect, useRef } from 'react';
import { useApmPluginContext } from '../../../../context/apm_plugin/use_apm_plugin_context';
import { buildSamplingPolicy, type NewSamplingPolicy } from './add_policy_flyout';

type SamplingPolicy = NewSamplingPolicy;

interface AgentPolicy {
  kind: 'status' | 'slow' | 'attribute' | 'share';
  statuses?: Array<'ok' | 'error' | 'unset'>;
  durationMs?: number;
  durationAtMostMs?: number;
  attribute?: string;
  value?: string;
  useRegex?: boolean;
  match?: 'keep' | 'drop';
  sharePercent?: number;
  enabled?: boolean;
  name?: string;
}

export interface AiSamplingChange {
  policies?: SamplingPolicy[];
  samplingEnabled?: boolean;
  apply: boolean;
}

const samplingChangeSchema = lazySchema(() =>
  z.object({
    policies: z
      .array(
        z.object({
          kind: z
            .enum(['status', 'slow', 'attribute', 'share'])
            .describe(
              'status keeps traces by span status. slow keeps traces by duration. attribute keeps or drops traces by an attribute value. share keeps a random percent.'
            ),
          statuses: z
            .array(z.enum(['ok', 'error', 'unset']))
            .max(3)
            .optional()
            .describe(
              'Span statuses to keep. Required when kind is status. Combine every status the user names in this one policy. ERROR or UNSET is ["error", "unset"].'
            ),
          durationMs: z
            .number()
            .int()
            .min(0)
            .max(86_400_000)
            .optional()
            .describe(
              'Minimum duration in milliseconds. Required when kind is slow. Use 1000 when the user says slow without a number.'
            ),
          durationAtMostMs: z
            .number()
            .int()
            .min(0)
            .max(86_400_000)
            .optional()
            .describe(
              'Maximum duration in milliseconds. Only for slow, and only when the user gives a maximum.'
            ),
          attribute: z
            .string()
            .min(1)
            .max(256)
            .optional()
            .describe('Attribute name. Required when kind is attribute.'),
          value: z
            .string()
            .min(1)
            .max(512)
            .optional()
            .describe('Attribute value or regular expression. Required when kind is attribute.'),
          useRegex: z
            .boolean()
            .optional()
            .describe('Set true when the attribute value is a regular expression.'),
          match: z
            .enum(['keep', 'drop'])
            .optional()
            .describe(
              'Whether a matching attribute policy keeps or drops the trace. Defaults to keep.'
            ),
          sharePercent: z
            .number()
            .int()
            .min(1)
            .max(100)
            .optional()
            .describe('Percent of traces to keep at random. Required when kind is share.'),
          enabled: z
            .boolean()
            .optional()
            .describe(
              'Set false to leave the policy in the list without applying it. Omit to keep the current enabled state.'
            ),
          name: z
            .string()
            .min(1)
            .max(128)
            .optional()
            .describe('Keep the current policy name unless the user asks to rename it.'),
        })
      )
      .max(20)
      .optional()
      .describe(
        'The full policy list that should be on the page. Omit this when the user is only enabling, disabling, or applying sampling.'
      ),
    sampling: z
      .enum(['on', 'off'])
      .optional()
      .describe(
        'Turn sampling on or off. Set this when the user asks to enable or disable sampling. Omit it to leave the switch unchanged. Enabling needs at least one policy.'
      ),
    apply: z
      .boolean()
      .optional()
      .describe(
        'Save the page the way Apply changes does. Set true when the user asks to apply, save, enable, or disable sampling. Leave false when they are only choosing policies.'
      ),
  })
);

/**
 * While Use AI is on, the global AI Agent button and the page button share this page's sampling
 * controls: policies, the sampling switch, and Apply.
 */
export function useTailSamplingAiAgent({
  active,
  open,
  policies,
  samplingOn,
  samplingSwitchOn,
  hasUnsavedChanges,
  waitsToApply,
  onOpenChange,
  onChange,
}: {
  active: boolean;
  open: boolean;
  policies: SamplingPolicy[];
  samplingOn: boolean;
  samplingSwitchOn: boolean;
  hasUnsavedChanges: boolean;
  waitsToApply: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (change: AiSamplingChange) => void;
}) {
  const { agentBuilder, core } = useApmPluginContext();
  const policiesRef = useRef(policies);
  const onChangeRef = useRef(onChange);
  const samplingOnRef = useRef(samplingOn);
  const samplingSwitchOnRef = useRef(samplingSwitchOn);
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
  const waitsToApplyRef = useRef(waitsToApply);
  policiesRef.current = policies;
  onChangeRef.current = onChange;
  samplingOnRef.current = samplingOn;
  samplingSwitchOnRef.current = samplingSwitchOn;
  hasUnsavedChangesRef.current = hasUnsavedChanges;
  waitsToApplyRef.current = waitsToApply;

  useEffect(() => {
    if (!agentBuilder) {
      return;
    }
    if (!active) {
      agentBuilder.clearChatConfig();
      return;
    }
    if (!agentBuilder.openChat) {
      core.notifications.toasts.addWarning({
        title: i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.unavailable', {
          defaultMessage: 'The AI Agent is not available.',
        }),
      });
      return;
    }
    const apply = () => {
      agentBuilder.setChatConfig(
        agentChatConfig(
          policies,
          samplingOn,
          samplingSwitchOn,
          hasUnsavedChanges,
          waitsToApply,
          () => policiesRef.current,
          (change) => onChangeRef.current(change)
        )
      );
    };
    apply();

    // The header button opens whatever chat is already there. Re-apply once it is open so that
    // chat receives this page's tool even if it opened before the config was stored.
    const subscription = core.chrome.sidebar.hasApp('agentBuilder')
      ? core.chrome.sidebar
          .getApp('agentBuilder')
          .isOpen$()
          .subscribe((isOpen) => {
            if (isOpen) {
              apply();
            }
          })
      : undefined;

    return () => {
      subscription?.unsubscribe();
      agentBuilder.clearChatConfig();
    };
  }, [
    active,
    agentBuilder,
    core.chrome.sidebar,
    core.notifications.toasts,
    hasUnsavedChanges,
    policies,
    samplingOn,
    samplingSwitchOn,
    waitsToApply,
  ]);

  useEffect(() => {
    if (!active || !open || !agentBuilder?.openChat) {
      return;
    }

    let closed = false;
    const { chatRef } = agentBuilder.openChat({
      ...agentChatConfig(
        policiesRef.current,
        samplingOnRef.current,
        samplingSwitchOnRef.current,
        hasUnsavedChangesRef.current,
        waitsToApplyRef.current,
        () => policiesRef.current,
        (change) => onChangeRef.current(change)
      ),
      newConversation: true,
      onClose: () => {
        if (!closed) {
          onOpenChange(false);
        }
      },
    });

    return () => {
      closed = true;
      chatRef.close();
    };
  }, [active, agentBuilder, onOpenChange, open]);
}

function agentChatConfig(
  policies: SamplingPolicy[],
  samplingOn: boolean,
  samplingSwitchOn: boolean,
  hasUnsavedChanges: boolean,
  waitsToApply: boolean,
  getPolicies: () => SamplingPolicy[],
  onChange: (change: AiSamplingChange) => void
): EmbeddableConversationProps {
  const tool: BrowserApiToolDefinition<{
    policies?: AgentPolicy[];
    sampling?: 'on' | 'off';
    apply?: boolean;
  }> = {
    id: 'set_tail_sampling_policies',
    description: toolDescription(
      policies,
      samplingOn,
      samplingSwitchOn,
      hasUnsavedChanges,
      waitsToApply
    ),
    schema: samplingChangeSchema,
    handler: ({ policies: next, sampling, apply }) => {
      onChange({
        policies: next ? toSamplingPolicies(next, getPolicies()) : undefined,
        samplingEnabled: sampling === 'on' ? true : sampling === 'off' ? false : undefined,
        apply: apply === true,
      });
    },
  };

  return {
    agentId: agentBuilderDefaultAgentId,
    sessionTag: 'apm-tail-sampling',
    greetingMessage: i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.greeting', {
      defaultMessage: 'Which traces should sampling keep?',
    }),
    conversationStarters: [
      {
        label: i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.starterErrors', {
          defaultMessage: 'Errors and 25% random',
        }),
        prompt: i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.starterErrorsPrompt', {
          defaultMessage: 'Keep only error traces, plus 25% random traces',
        }),
      },
      {
        label: i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.starterSlow', {
          defaultMessage: 'Add slow traces',
        }),
        prompt: i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.starterSlowPrompt', {
          defaultMessage: 'Also keep slow traces over 2 seconds',
        }),
      },
    ],
    attachments: [
      {
        id: 'tail-sampling-policies',
        type: AttachmentType.text,
        description: i18n.translate(
          'xpack.apm.settings.tailBasedSampling.aiAgent.attachmentDescription',
          { defaultMessage: 'Tail-based sampling policies' }
        ),
        data: {
          content: policiesContext(
            policies,
            samplingOn,
            samplingSwitchOn,
            hasUnsavedChanges,
            waitsToApply
          ),
        },
      },
    ],
    browserApiTools: [tool],
  };
}

function toolDescription(
  policies: SamplingPolicy[],
  samplingOn: boolean,
  samplingSwitchOn: boolean,
  hasUnsavedChanges: boolean,
  waitsToApply: boolean
): string {
  return [
    'Update tail-based sampling on the Kibana page the user is looking at.',
    'You can replace the policies, turn sampling on or off, and apply the change. Do that when the user asks. Do not say you cannot apply, save, enable, or disable sampling.',
    'status keeps traces by span status. Put every status they name on that one policy. ERROR or UNSET is statuses error and unset, not two policies.',
    'slow keeps traces at least durationMs long. Add durationAtMostMs only when they give a maximum. Use 1000 when they say slow without a number.',
    'attribute keeps or drops traces where an attribute matches a value. Set match to drop when those traces should be dropped, and useRegex when the value is a regular expression.',
    'share keeps sharePercent of traces at random.',
    'Send the full policy list when policies change, and keep each current name unless the user renames it. Omit policies when the user is only enabling, disabling, or applying.',
    'Set sampling to on or off when they ask to enable or disable sampling, and set apply to true. Enabling needs at least one policy.',
    'Set apply to true when they ask to apply or save. Leave apply false when they only describe which traces to keep, so the change stays unsaved until they click Apply changes.',
    'Ask whether to replace the current set or add to it when the user does not say.',
    policiesSummary(policies),
    samplingSummary(samplingOn, samplingSwitchOn),
    saveSummary(hasUnsavedChanges, waitsToApply),
  ].join(' ');
}

function policiesContext(
  policies: SamplingPolicy[],
  samplingOn: boolean,
  samplingSwitchOn: boolean,
  hasUnsavedChanges: boolean,
  waitsToApply: boolean
): string {
  const intro = `Tail-based sampling settings. ${samplingSummary(samplingOn, samplingSwitchOn)} ${saveSummary(
    hasUnsavedChanges,
    waitsToApply
  )}`;
  if (policies.length === 0) {
    return `${intro} No policies yet. status keeps traces by span status (ok, error, unset, and combinations). slow keeps traces by duration. attribute keeps or drops traces by an attribute value. share keeps a random percent.`;
  }
  return `${intro}\n${policies.map(describePolicy).join('\n')}`;
}

function policiesSummary(policies: SamplingPolicy[]): string {
  if (policies.length === 0) {
    return 'The page has no policies yet.';
  }
  return `Current policies: ${policies
    .map(
      (policy) =>
        `${policy.name} (${policy.draft.type}, ${policy.enabled === false ? 'disabled' : 'enabled'})`
    )
    .join('; ')}.`;
}

function samplingSummary(samplingOn: boolean, samplingSwitchOn: boolean): string {
  if (samplingOn) {
    return 'Sampling is on.';
  }
  if (samplingSwitchOn) {
    return 'Sampling is off. The enable switch is on and still needs to be applied.';
  }
  return 'Sampling is off.';
}

function saveSummary(hasUnsavedChanges: boolean, waitsToApply: boolean): string {
  if (hasUnsavedChanges) {
    return 'There are unsaved changes on the page.';
  }
  if (waitsToApply) {
    return 'Nothing is waiting to be applied.';
  }
  return 'Policy edits go live immediately while sampling is on. Enabling and disabling still use this tool.';
}

function describePolicy(policy: SamplingPolicy): string {
  const state = policy.enabled === false ? 'disabled' : 'enabled';
  const { draft } = policy;
  if (draft.type === 'status') {
    const selected = (['ok', 'error', 'unset'] as const).filter((status) => draft.statuses[status]);
    return `- ${policy.name} (status, ${state}): statuses ${selected.join(', ')}`;
  }
  if (draft.type === 'slow') {
    const max = draft.durationAtMost.trim();
    const range = max
      ? `durationMs ${draft.durationAtLeast}, durationAtMostMs ${max}`
      : `durationMs ${draft.durationAtLeast}`;
    return `- ${policy.name} (slow, ${state}): ${range}`;
  }
  if (draft.type === 'attribute') {
    return `- ${policy.name} (attribute, ${state}): match ${draft.matchAction}, attribute ${draft.attribute}, value ${draft.value}, useRegex ${draft.useRegex}`;
  }
  return `- ${policy.name} (share, ${state}): sharePercent ${draft.sharePercent}`;
}

function toSamplingPolicies(items: AgentPolicy[], existing: SamplingPolicy[]): SamplingPolicy[] {
  const usedIds = new Set<string>();
  return items.map((item, index) => {
    const preview = policyFromAgent(item, 'preview');
    const named = item.name?.trim();
    const match = existing.find((policy) => {
      if (usedIds.has(policy.id) || policy.draft.type !== item.kind) {
        return false;
      }
      return policy.name === (named || preview.name);
    });
    if (match) {
      usedIds.add(match.id);
    }
    return policyFromAgent(
      item,
      match?.id ?? `ai-${item.kind}-${index}-${Date.now()}`,
      match && item.enabled === undefined ? match.enabled !== false : undefined,
      match?.warning
    );
  });
}

function policyFromAgent(
  item: AgentPolicy,
  id: string,
  enabled?: boolean,
  warning?: SamplingPolicy['warning']
): SamplingPolicy {
  return buildSamplingPolicy({
    id,
    name: item.name,
    enabled: enabled ?? item.enabled,
    type: item.kind,
    statuses: item.statuses,
    durationAtLeast: item.durationMs === undefined ? undefined : String(item.durationMs),
    durationAtMost: item.durationAtMostMs === undefined ? undefined : String(item.durationAtMostMs),
    attribute: item.attribute,
    value: item.value,
    useRegex: item.useRegex,
    matchAction: item.match,
    sharePercent: item.sharePercent === undefined ? undefined : String(item.sharePercent),
    warning,
  });
}
