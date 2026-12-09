/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AppHeaderAction } from '../../components/app_header';
import { useAskNightshiftMessage } from './wiki/use_ask_nightshift';

/** The draft the user only has to send; the assistant's wiki skill takes it from there. */
export const GIVE_CONTEXT_PROMPT = 'Help me update wiki';

/** The "Give context" header action: drafts the prompt in the agent. Undefined without one. */
export const useGiveContextAction = (): AppHeaderAction | undefined => {
  const ask = useAskNightshiftMessage();
  if (!ask) return undefined;
  return {
    id: 'nightshiftKnowledgeGiveContext',
    label: i18n.translate('xpack.nightshift.knowledgePage.giveContext.label', {
      defaultMessage: 'Give context',
    }),
    iconType: 'sparkles',
    testId: 'nightshiftKnowledgeGiveContext',
    onClick: () => ask(GIVE_CONTEXT_PROMPT),
  };
};
