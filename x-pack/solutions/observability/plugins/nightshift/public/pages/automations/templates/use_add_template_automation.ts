/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useState } from 'react';
import type { SlackChannelBinding } from '@kbn/elastic-apps-common';
import {
  useCreateAutomation,
  useFetchAutomations,
} from '../../../data/automations/use_automations';
import { useAllRelayAppBindings } from '../../../data/relay_apps/use_relay_app_bindings';
import { isSlackTrigger, type AutomationFormValues } from '../flyouts/form/automation_form_values';
import { toAutomationRequestBody } from '../flyouts/form/to_automation_request';
import { canSaveAutomation } from '../flyouts/form/validation';
import type { AutomationTemplate } from './automation_templates';

export interface DefaultChannels {
  /** Channel a Slack trigger listens to; set only when the choice is unambiguous. */
  readonly listen: string | undefined;
  readonly post: string | undefined;
}

/** Picks channels a template can use without asking: public ones only, and one to listen to. */
export const getDefaultChannels = (bindings: readonly SlackChannelBinding[]): DefaultChannels => {
  const publicChannels = bindings.flatMap(({ channel, visibility }) =>
    channel && visibility !== 'private' ? [channel] : []
  );
  return {
    listen: publicChannels.length === 1 ? publicChannels[0] : undefined,
    post: publicChannels[0],
  };
};

/**
 * Fills the Slack fields a template leaves for the user, so the template can be added without
 * opening the form.
 */
export const withDefaultChannels = (
  values: AutomationFormValues,
  { listen, post }: DefaultChannels
): AutomationFormValues => {
  const { trigger, slackAction } = values;
  return {
    ...values,
    trigger:
      listen && trigger && isSlackTrigger(trigger) && trigger.channels.length === 0
        ? { ...trigger, channels: [listen] }
        : trigger,
    slackAction:
      post && slackAction?.target === 'channel' && !slackAction.destination.trim()
        ? { ...slackAction, destination: post }
        : slackAction,
  };
};

/** Returns the template title, numbered when an automation already uses it. */
export const toUniqueName = (title: string, existingNames: ReadonlySet<string>): string => {
  if (!existingNames.has(title)) return title;
  let copy = 2;
  while (existingNames.has(`${title} (${copy})`)) copy++;
  return `${title} (${copy})`;
};

export interface AddTemplateAutomation {
  /** Creates the template as an enabled automation. Returns false when it needs the form first. */
  readonly add: (template: AutomationTemplate) => boolean;
  readonly addingId: string | undefined;
}

export const useAddTemplateAutomation = (): AddTemplateAutomation => {
  const createAutomation = useCreateAutomation();
  const { data } = useFetchAutomations();
  const { bindings } = useAllRelayAppBindings();
  const [addingId, setAddingId] = useState<string | undefined>();
  const defaultChannels = useMemo(() => getDefaultChannels(bindings), [bindings]);
  const existingNames = useMemo(
    () => new Set((data?.automations ?? []).map(({ name }) => name)),
    [data?.automations]
  );

  const add = (template: AutomationTemplate): boolean => {
    if (addingId) return true;
    const values = {
      ...withDefaultChannels(template.toFormValues(), defaultChannels),
      name: toUniqueName(template.title, existingNames),
    };
    const { trigger } = values;
    if (!trigger || !canSaveAutomation(values)) return false;
    setAddingId(template.id);
    createAutomation.mutate(toAutomationRequestBody({ ...values, trigger, isEnabled: true }), {
      onSettled: () => setAddingId(undefined),
    });
    return true;
  };

  return { add, addingId };
};
