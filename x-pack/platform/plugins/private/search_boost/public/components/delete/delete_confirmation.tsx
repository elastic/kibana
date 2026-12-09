/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { IHttpFetchError } from '@kbn/core/public';
import { useQueryClient } from '@kbn/react-query';
import type { BoostProfile, BoostRuleListItem } from '../../../common/types';
import { useProfileDeletedRules, useRuleFallbacks } from '../../api';
import { useSearchBoostServices } from '../../services_context';
import type { ActionContext } from '../actions/run_with_toasts';
import type { AffectedLoadState } from '../modals/confirm_modal';
import { DeleteProfileModal } from '../modals/delete_profile_modal';
import { DeleteRuleModal } from '../modals/delete_rule_modal';
import { deleteProfileWithToasts, deleteRuleWithToasts } from './delete_actions';

/** A rule or profile whose "Delete" action was chosen. */
export type DeleteTarget =
  | { kind: 'rule'; rule: BoostRuleListItem }
  | { kind: 'profile'; profile: BoostProfile };

interface DeleteImpactQuery {
  error: IHttpFetchError<{ message: string }> | null;
  isFetching: boolean;
  refetch: () => unknown;
}

// The server's message says more than the response's status text.
const getLoadState = ({ error, isFetching, refetch }: DeleteImpactQuery): AffectedLoadState => ({
  isLoading: isFetching,
  loadError: error && !isFetching ? { message: error.body?.message ?? error.message } : undefined,
  onRetryLoad: () => refetch(),
});

interface ConfirmationProps {
  onClose: () => void;
  /** Runs once the rule or profile is deleted, also when deleted again from the error toast. */
  onDone?: () => void;
}

/** Runs the deletion once confirmed, then closes the modal; toasts report how it went. */
const useConfirmDeletion = (
  { onClose, onDone }: ConfirmationProps,
  runDeletion: (context: ActionContext) => Promise<void>
) => {
  const services = useSearchBoostServices();
  const queryClient = useQueryClient();
  const [isDeleting, setIsDeleting] = useState(false);
  const confirm = async () => {
    setIsDeleting(true);
    try {
      await runDeletion({ services, queryClient, onDone });
    } finally {
      onClose();
    }
  };
  return { isDeleting, confirm };
};

type DeleteRuleConfirmationProps = ConfirmationProps & { rule: BoostRuleListItem };

const DeleteRuleConfirmation = ({
  rule: { name, type },
  ...props
}: DeleteRuleConfirmationProps) => {
  const { http } = useSearchBoostServices();
  const query = useRuleFallbacks(http, name);
  const { isDeleting, confirm } = useConfirmDeletion(props, (context) =>
    deleteRuleWithToasts(context, name)
  );

  return (
    <DeleteRuleModal
      {...getLoadState(query)}
      ruleName={name}
      type={type}
      fallbacks={query.data?.fallbacks ?? []}
      isDeleting={isDeleting}
      onCancel={props.onClose}
      onConfirm={confirm}
    />
  );
};

type DeleteProfileConfirmationProps = ConfirmationProps & { profile: BoostProfile };

const DeleteProfileConfirmation = ({
  profile: { name, type },
  ...props
}: DeleteProfileConfirmationProps) => {
  const { http } = useSearchBoostServices();
  const query = useProfileDeletedRules(http, name);
  const { isDeleting, confirm } = useConfirmDeletion(props, (context) =>
    deleteProfileWithToasts(
      context,
      name,
      (query.data?.rules ?? []).map((rule) => rule.name)
    )
  );

  return (
    <DeleteProfileModal
      {...getLoadState(query)}
      profileName={name}
      type={type}
      rules={query.data?.rules ?? []}
      isDeleting={isDeleting}
      onCancel={props.onClose}
      onConfirm={confirm}
    />
  );
};

type DeleteConfirmationProps = ConfirmationProps & { target: DeleteTarget };

/** Asks to confirm deleting a rule or profile, showing what it affects, and deletes it. */
export const DeleteConfirmation = ({ target, ...props }: DeleteConfirmationProps) =>
  target.kind === 'rule' ? (
    <DeleteRuleConfirmation {...props} rule={target.rule} />
  ) : (
    <DeleteProfileConfirmation {...props} profile={target.profile} />
  );
