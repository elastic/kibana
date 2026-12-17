/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EMPTY, switchMap } from 'rxjs';
import { isToolUiEvent } from '@kbn/agent-builder-common';
import { i18n } from '@kbn/i18n';
import {
  getStreamsUnitAttachmentId,
  STREAMS_UNIT_DRAFT_UI_EVENT,
} from '@kbn/streams-plugin/common';
import type { UnitDraftUiEventData } from '@kbn/streams-plugin/common';
import { useKibana } from '../../../../../hooks/use_kibana';
import type { Unit } from '../../../../../services/unit_repository';
import { resolveUnitDraft } from './resolve_unit_draft';
import type { UnitDraftIgnoreReason } from './resolve_unit_draft';
import {
  buildUnitAttachment,
  buildUnitChatConfig,
  holdsUnitAttachment,
  registerUnitAttachmentUi,
} from './unit_copilot_chat';

export interface UseUnitCopilotParams {
  unitId: string;
  unit: Unit;
  hasUnsavedChanges: boolean;
  readOnly: boolean;
  /** False until the Map has loaded its unit. Nothing is shared with the chat before that. */
  isReady: boolean;
  /** Whether the Map takes an edit right now. It does not while it saves, discards or reloads. */
  canStage: () => boolean;
  stageDraft: (next: Unit) => void;
}

const getNotStagedText = (reason: UnitDraftIgnoreReason): string | undefined => {
  switch (reason) {
    case 'busy':
      return i18n.translate('xpack.streams.canvas.copilot.draftNotStagedBusyText', {
        defaultMessage:
          'The Map was saving or reloading when the draft arrived. Ask again once it is done.',
      });
    case 'stale':
      return i18n.translate('xpack.streams.canvas.copilot.draftNotStagedStaleText', {
        defaultMessage:
          'The draft was made from a Map that differs from this one, so it would undo changes here. Ask again.',
      });
    case 'invalid':
      return i18n.translate('xpack.streams.canvas.copilot.draftNotStagedInvalidText', {
        defaultMessage: 'The draft could not be read. Ask again.',
      });
    default:
      return undefined;
  }
};

export interface UnitCopilotRequest {
  message: string;
  /** Whether to send the message at once, or to leave it in the input for the user to finish. */
  send: boolean;
}

export interface UnitCopilot {
  isAvailable: boolean;
  open: () => void;
  /**
   * Opens the chat on a new conversation that starts with `message`. The chat takes a first
   * message only for a new conversation, so this does not continue the one that is open.
   */
  ask: (request: UnitCopilotRequest) => void;
}

/** Connects the Map to the Agent Builder chat: shares its unit and stages the drafts the agent designs. */
export const useUnitCopilot = ({
  unitId,
  unit,
  hasUnsavedChanges,
  readOnly,
  isReady,
  canStage,
  stageDraft,
}: UseUnitCopilotParams): UnitCopilot => {
  const {
    core: {
      application: { capabilities },
      notifications: { toasts },
    },
    dependencies: {
      start: { agentBuilder },
    },
  } = useKibana();
  const canShowChat = capabilities.agentBuilder?.show === true;
  const [hasAccess, setHasAccess] = useState(false);

  useEffect(() => {
    if (!agentBuilder || !canShowChat) {
      setHasAccess(false);
      return;
    }
    let cancelled = false;
    agentBuilder
      .getAgentBuilderAccess()
      .then(({ hasRequiredLicense, hasLlmConnector }) => {
        if (!cancelled) {
          setHasAccess(hasRequiredLicense && hasLlmConnector);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHasAccess(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [agentBuilder, canShowChat]);

  const isAvailable = Boolean(agentBuilder) && hasAccess && isReady;
  const chatState = useMemo(
    () => ({ unitId, unit, hasUnsavedChanges, canEdit: !readOnly }),
    [hasUnsavedChanges, readOnly, unit, unitId]
  );
  const chatConfig = useMemo(() => buildUnitChatConfig(chatState), [chatState]);

  // The chat reads the attachment when a round starts, so it is kept at what the Map shows.
  useEffect(() => {
    if (!agentBuilder || !isAvailable) {
      return;
    }
    registerUnitAttachmentUi(agentBuilder);
    agentBuilder.setChatConfig(chatConfig);
  }, [agentBuilder, chatConfig, isAvailable]);

  // The chat drops what a page attached when a round ends and when the user starts, opens or
  // deletes a conversation. The Map attaches itself again to a conversation that does not hold
  // what it shows, or the agent would draft from the saved unit for a Map it cannot see.
  const attachment = useMemo(() => buildUnitAttachment(chatState), [chatState]);
  const attachmentRef = useRef(attachment);
  useEffect(() => {
    attachmentRef.current = attachment;
  }, [attachment]);

  useEffect(() => {
    if (!agentBuilder || !isAvailable) {
      return;
    }
    const subscription = agentBuilder.events.ui.activeConversation$.subscribe((active) => {
      const isLoading = active?.id !== undefined && active.conversation === undefined;
      if (!active || isLoading) {
        return;
      }
      if (!holdsUnitAttachment(active.conversation, attachmentRef.current)) {
        agentBuilder.addAttachment(attachmentRef.current);
      }
    });
    return () => subscription.unsubscribe();
  }, [agentBuilder, isAvailable]);

  // Leaving the Map takes its unit out of the chat, or the agent would keep drafting for a Map
  // that is no longer there to receive the draft.
  useEffect(() => {
    if (!agentBuilder || !isAvailable) {
      return;
    }
    return () => {
      agentBuilder.clearChatConfig();
      agentBuilder.removeAttachment(getStreamsUnitAttachmentId(unitId));
    };
  }, [agentBuilder, isAvailable, unitId]);

  // The subscription outlives renders, so it reads the Map's state through a ref.
  const mapRef = useRef({ unit, readOnly, canStage, stageDraft });
  useEffect(() => {
    mapRef.current = { unit, readOnly, canStage, stageDraft };
  });

  useEffect(() => {
    if (!agentBuilder || !isAvailable) {
      return;
    }
    const { events } = agentBuilder;
    const subscription = events.ui.activeConversation$
      .pipe(switchMap((active) => (active?.id ? events.getChatEvents$(active.id) : EMPTY)))
      .subscribe((event) => {
        if (
          !isToolUiEvent<typeof STREAMS_UNIT_DRAFT_UI_EVENT, UnitDraftUiEventData>(
            event,
            STREAMS_UNIT_DRAFT_UI_EVENT
          )
        ) {
          return;
        }
        const draft = event.data.data;
        const map = mapRef.current;
        const resolution = resolveUnitDraft({
          draft,
          unitId,
          current: map.unit,
          readOnly: map.readOnly,
          isBusy: !map.canStage(),
        });

        if (resolution.kind === 'stage') {
          map.stageDraft(resolution.unit);
          toasts.addSuccess({
            title: i18n.translate('xpack.streams.canvas.copilot.draftStagedTitle', {
              defaultMessage: 'AI draft added as unsaved changes',
            }),
            text:
              draft.needs_setup.length > 0
                ? i18n.translate('xpack.streams.canvas.copilot.draftStagedNeedsSetupText', {
                    defaultMessage:
                      'Nothing is saved yet. The draft leaves out {components}, which need credentials: add them on the Map, then review and save.',
                    values: {
                      components: draft.needs_setup.map(({ name }) => name).join(', '),
                    },
                  })
                : i18n.translate('xpack.streams.canvas.copilot.draftStagedText', {
                    defaultMessage:
                      'Nothing is saved yet. Review the changes, then save or discard.',
                  }),
          });
          return;
        }
        const notStagedText = getNotStagedText(resolution.reason);
        if (notStagedText) {
          toasts.addWarning({
            title: i18n.translate('xpack.streams.canvas.copilot.draftNotStagedTitle', {
              defaultMessage: 'AI draft was not added to the Map',
            }),
            text: notStagedText,
          });
        }
      });
    return () => subscription.unsubscribe();
  }, [agentBuilder, isAvailable, toasts, unitId]);

  const open = useCallback(() => {
    if (!agentBuilder || !isAvailable) {
      return;
    }
    registerUnitAttachmentUi(agentBuilder);
    // Options given to `openChat` replace the stored config, so the whole config goes with them.
    agentBuilder.openChat(chatConfig);
  }, [agentBuilder, chatConfig, isAvailable]);

  const ask = useCallback(
    ({ message, send }: UnitCopilotRequest) => {
      if (!agentBuilder || !isAvailable) {
        return;
      }
      registerUnitAttachmentUi(agentBuilder);
      agentBuilder.openChat({
        ...chatConfig,
        newConversation: true,
        initialMessage: message,
        autoSendInitialMessage: send,
      });
    },
    [agentBuilder, chatConfig, isAvailable]
  );

  return { isAvailable, open, ask };
};
