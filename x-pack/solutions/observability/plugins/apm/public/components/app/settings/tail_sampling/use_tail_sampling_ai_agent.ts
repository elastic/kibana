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
import { createPolicyDraft, type NewSamplingPolicy } from './add_policy_flyout';

type SamplingPolicy = NewSamplingPolicy;

interface AgentPolicy {
  kind: 'status' | 'share' | 'slow';
  sharePercent?: number;
  durationMs?: number;
  enabled?: boolean;
}

const setPoliciesSchema = lazySchema(() =>
  z.object({
    policies: z
      .array(
        z.object({
          kind: z
            .enum(['status', 'share', 'slow'])
            .describe(
              'status keeps traces with errors. share keeps a random percent. slow keeps traces at least durationMs long.'
            ),
          sharePercent: z
            .number()
            .int()
            .min(1)
            .max(100)
            .optional()
            .describe('Percent of traces to keep at random. Required when kind is share.'),
          durationMs: z
            .number()
            .int()
            .min(1)
            .max(3_600_000)
            .optional()
            .describe(
              'Minimum duration in milliseconds. Required when kind is slow. Use 1000 when the user says slow without a number.'
            ),
          enabled: z
            .boolean()
            .optional()
            .describe('Set false to leave the policy in the list without applying it.'),
        })
      )
      .max(20)
      .describe('The full policy list that should be on the page after this change.'),
  })
);

/**
 * While Use AI is on, the global AI Agent button and the page button share this page's policies
 * and the tool that writes a new set back.
 */
export function useTailSamplingAiAgent({
  active,
  open,
  policies,
  samplingOn,
  waitsToApply,
  onOpenChange,
  onApply,
}: {
  active: boolean;
  open: boolean;
  policies: SamplingPolicy[];
  samplingOn: boolean;
  waitsToApply: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: (policies: SamplingPolicy[]) => void;
}) {
  const { agentBuilder, core } = useApmPluginContext();
  const policiesRef = useRef(policies);
  const onApplyRef = useRef(onApply);
  const samplingOnRef = useRef(samplingOn);
  const waitsToApplyRef = useRef(waitsToApply);
  policiesRef.current = policies;
  onApplyRef.current = onApply;
  samplingOnRef.current = samplingOn;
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
        agentChatConfig(policies, samplingOn, waitsToApply, (next) => onApplyRef.current(next))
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
    policies,
    samplingOn,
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
        waitsToApplyRef.current,
        (next) => onApplyRef.current(next)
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
  waitsToApply: boolean,
  onApply: (policies: SamplingPolicy[]) => void
): EmbeddableConversationProps {
  const tool: BrowserApiToolDefinition<{ policies: AgentPolicy[] }> = {
    id: 'set_tail_sampling_policies',
    description: toolDescription(policies, samplingOn, waitsToApply),
    schema: setPoliciesSchema,
    handler: ({ policies: next }) => {
      onApply(toSamplingPolicies(next, policies));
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
          content: policiesContext(policies, samplingOn, waitsToApply),
        },
      },
    ],
    browserApiTools: [tool],
  };
}

function toolDescription(
  policies: SamplingPolicy[],
  samplingOn: boolean,
  waitsToApply: boolean
): string {
  const current =
    policies.length === 0
      ? 'The page has no policies yet.'
      : `Current policies: ${policies
          .map(
            (policy) =>
              `${policy.name} (${policy.draft.type}, ${
                policy.enabled === false ? 'disabled' : 'enabled'
              })`
          )
          .join('; ')}.`;
  const save = waitsToApply
    ? 'After this tool runs, the user still clicks Apply changes.'
    : 'This tool updates the page immediately.';
  return [
    'Write the tail-based sampling policies onto the Kibana page the user is looking at.',
    'This tool is how those policies are created and changed. There is no public Kibana or Elasticsearch API for them.',
    'When the user says which traces to keep, call this tool with the full resulting list. Do not answer that you cannot change the policies.',
    'Ask whether to replace the current set or add to it when the user does not say.',
    current,
    samplingOn ? 'Sampling is on.' : 'Sampling is off.',
    save,
  ].join(' ');
}

function policiesContext(
  policies: SamplingPolicy[],
  samplingOn: boolean,
  waitsToApply: boolean
): string {
  const sampling = samplingOn ? 'Sampling is on.' : 'Sampling is off.';
  const save = waitsToApply
    ? 'Changes stay unsaved until the user clicks Apply changes.'
    : 'Changes appear on the page immediately.';
  if (policies.length === 0) {
    return `Tail-based sampling settings. ${sampling} No policies yet. status keeps traces with errors. share keeps a random percent. slow keeps traces at least durationMs long. ${save}`;
  }
  const list = policies
    .map((policy) => {
      const state = policy.enabled === false ? 'disabled' : 'enabled';
      return `- ${policy.name} (${policy.draft.type}, ${state}): ${policy.detail}`;
    })
    .join('\n');
  return `Tail-based sampling settings. ${sampling}\n${list}\nstatus keeps traces with errors. share keeps a random percent. slow keeps traces at least durationMs long. ${save}`;
}

function toSamplingPolicies(items: AgentPolicy[], existing: SamplingPolicy[]): SamplingPolicy[] {
  const usedIds = new Set<string>();
  return items.map((item) => {
    const match = existing.find(
      (policy) => policy.draft.type === item.kind && !usedIds.has(policy.id)
    );
    if (match) {
      usedIds.add(match.id);
    }
    return policyFromAgent(item, match?.id ?? `ai-${item.kind}-${Date.now()}`);
  });
}

function policyFromAgent(item: AgentPolicy, id: string): SamplingPolicy {
  const enabled = item.enabled !== false;
  if (item.kind === 'status') {
    return {
      id,
      name: 'keep-errors',
      detail: i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.detailErrors', {
        defaultMessage: 'Status is ERROR',
      }),
      action: 'keep',
      enabled,
      draft: createPolicyDraft({ type: 'status' }),
    };
  }
  if (item.kind === 'slow') {
    const min = String(item.durationMs ?? 1000);
    return {
      id,
      name: min === '1000' ? 'keep-slow' : `keep-over-${min}ms`,
      detail: i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.detailSlow', {
        defaultMessage: 'Duration is at least {min}ms',
        values: { min },
      }),
      action: 'keep',
      enabled,
      draft: createPolicyDraft({ type: 'slow', durationAtLeast: min }),
    };
  }
  const percent = String(item.sharePercent ?? 10);
  return {
    id,
    name: `random-sample-${percent}-percent`,
    detail: i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.detailRandom', {
      defaultMessage: 'Random {percent}% traces',
      values: { percent },
    }),
    action: 'keep',
    enabled,
    draft: createPolicyDraft({ type: 'share', sharePercent: percent }),
  };
}
