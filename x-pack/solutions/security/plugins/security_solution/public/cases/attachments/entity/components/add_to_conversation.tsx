/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiContextMenuItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { EntityToAttach } from '..';
import { entityDraft } from '../../../../agent_builder/add_to_conversation/drafts';
import { useAddToConversationActions } from '../../../../agent_builder/add_to_conversation/use_add_to_conversation_actions';

const ADD_TO_CONVERSATION = i18n.translate(
  'xpack.securitySolution.entity.addToConversation.menuItem',
  { defaultMessage: 'Add to chat' }
);

export interface AddToConversationProps {
  entity: EntityToAttach;
  onClick: () => void;
  onSuccess?: () => void;
}

/** Menu item that attaches an entity to a templated conversation. Renders nothing when the feature is off. */
export const AddToConversation: React.FC<AddToConversationProps> = ({
  entity,
  onClick,
  onSuccess,
}) => {
  const { addToConversationActionItems, addToConversationModal } = useAddToConversationActions({
    onMenuItemClick: onClick,
    titleHint: entity.name,
    onSuccess,
    getDrafts: () => [entityDraft({ id: entity.id, name: entity.name, type: entity.type })],
  });

  if (addToConversationActionItems.length === 0) {
    return null;
  }

  return (
    <>
      <EuiContextMenuItem
        data-test-subj="add-to-conversation-action-item"
        icon="editorComment"
        onClick={addToConversationActionItems[0].onClick}
      >
        {ADD_TO_CONVERSATION}
      </EuiContextMenuItem>
      {addToConversationModal}
    </>
  );
};
