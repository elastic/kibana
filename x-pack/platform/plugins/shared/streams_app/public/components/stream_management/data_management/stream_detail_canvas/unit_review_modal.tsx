/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { Unit } from '../../../../services/unit_repository';
import type { EndpointRef, UnitChange } from '../../../../services/unit_changes';
import type { UnitProblem } from '../../../../services/unit_problems';
import { SAVE_BLOCKED_BY_DISCARD_MESSAGE } from './canvas_save_area';
import type { UnitReviewCheck } from './use_unit_review_check';

export interface UnitReviewModalProps {
  changes: readonly UnitChange[];
  savedUnit: Unit;
  unsavedUnit: Unit;
  problems: readonly UnitProblem[];
  isSaving: boolean;
  isSaveBlocked?: boolean;
  error?: Error;
  diagnostics: readonly string[];
  /** The server check, which runs only once the browser checks pass. */
  check?: UnitReviewCheck;
  onCancel: () => void;
  onSave: () => void;
}

const IDLE_CHECK: UnitReviewCheck = { status: 'idle' };

const PROBLEMS_TITLE = i18n.translate('xpack.streams.canvas.reviewModal.problemsTitle', {
  defaultMessage: 'Fix these before saving',
});

type EndpointNamer = (ref: EndpointRef) => string;

const createEndpointNamer = (units: readonly Unit[]): EndpointNamer => {
  const names = new Map<string, string>();
  for (const { unit } of units) {
    for (const { id, name } of [...(unit.sources ?? []), ...(unit.destinations ?? [])]) {
      names.set(id, name?.trim() || id);
    }
    for (const { id, name } of unit.pipelines) {
      names.set(`pipeline:${id}`, name?.trim() || id);
    }
  }
  return (ref) =>
    ref.kind === 'pipeline'
      ? (names.get(`pipeline:${ref.pipelineId}`) ?? ref.pipelineId)
      : (names.get(ref.id) ?? ref.id);
};

const describeChange = (change: UnitChange, nameOf: EndpointNamer): string => {
  switch (change.kind) {
    case 'source':
      return change.op === 'added'
        ? i18n.translate('xpack.streams.canvas.reviewModal.newSource', {
            defaultMessage: 'New source {name}',
            values: { name: change.name },
          })
        : i18n.translate('xpack.streams.canvas.reviewModal.removedSource', {
            defaultMessage: 'Removed source {name}',
            values: { name: change.name },
          });
    case 'destination':
      return change.op === 'added'
        ? i18n.translate('xpack.streams.canvas.reviewModal.newDestination', {
            defaultMessage: 'New destination {name}',
            values: { name: change.name },
          })
        : i18n.translate('xpack.streams.canvas.reviewModal.removedDestination', {
            defaultMessage: 'Removed destination {name}',
            values: { name: change.name },
          });
    case 'connection':
      return change.op === 'added'
        ? i18n.translate('xpack.streams.canvas.reviewModal.connected', {
            defaultMessage: 'Connected {from} to {to}',
            values: { from: nameOf(change.from), to: nameOf(change.to) },
          })
        : i18n.translate('xpack.streams.canvas.reviewModal.disconnected', {
            defaultMessage: 'Disconnected {from} from {to}',
            values: { from: nameOf(change.from), to: nameOf(change.to) },
          });
    case 'routing':
      return i18n.translate('xpack.streams.canvas.reviewModal.routing', {
        defaultMessage:
          '{op, select, added {New routing} edited {Edited routing} other {Removed routing}} {label}',
        values: { op: change.op, label: change.label },
      });
    case 'processing':
      return i18n.translate('xpack.streams.canvas.reviewModal.processing', {
        defaultMessage:
          '{op, select, added {New processing} edited {Edited processing} other {Removed processing}} {label}',
        values: { op: change.op, label: change.label },
      });
    case 'other':
      return i18n.translate('xpack.streams.canvas.reviewModal.otherChanges', {
        defaultMessage: 'Other changes to the map',
      });
  }
};

const isRemoval = (change: UnitChange): boolean =>
  change.kind !== 'other' && change.op === 'removed';

const ChangeList = ({
  title,
  changes,
  nameOf,
  testSubj,
}: {
  title: string;
  changes: readonly UnitChange[];
  nameOf: EndpointNamer;
  testSubj: string;
}) =>
  changes.length === 0 ? null : (
    <>
      <EuiTitle size="xxs">
        <h3>{title}</h3>
      </EuiTitle>
      <EuiText size="s" data-test-subj={testSubj}>
        <ul>
          {changes.map((change, index) => (
            <li key={index} data-test-subj="streamsCanvasReviewChange">
              {describeChange(change, nameOf)}
              {change.kind === 'source' && change.op === 'added' ? (
                <EuiText size="xs" color="subdued">
                  {i18n.translate('xpack.streams.canvas.reviewModal.newSourceNote', {
                    defaultMessage: 'Already created. Saving keeps it.',
                  })}
                </EuiText>
              ) : null}
            </li>
          ))}
        </ul>
      </EuiText>
      <EuiSpacer size="m" />
    </>
  );

const MessageList = ({ messages }: { messages: readonly string[] }) => (
  <ul>
    {messages.map((message) => (
      <li key={message}>{message}</li>
    ))}
  </ul>
);

const NoProblems = () => (
  <EuiText size="s" color="subdued" data-test-subj="streamsCanvasReviewNoProblems">
    {i18n.translate('xpack.streams.canvas.reviewModal.noProblems', {
      defaultMessage: 'No problems found.',
    })}
  </EuiText>
);

const CHECK_WARNINGS_TITLE = i18n.translate('xpack.streams.canvas.reviewModal.checkWarningsTitle', {
  defaultMessage: 'You can save, but check these',
});

// Next to errors, Save is blocked, so the title must not say it can save.
const MIXED_WARNINGS_TITLE = i18n.translate(
  'xpack.streams.canvas.reviewModal.checkMixedWarningsTitle',
  { defaultMessage: 'Warnings' }
);

const CheckWarnings = ({
  warnings,
  title,
  announceOnMount,
}: {
  warnings: readonly string[];
  title: string;
  announceOnMount: boolean;
}) => (
  <KbnWarningCallout
    announceOnMount={announceOnMount}
    size="s"
    title={title}
    data-test-subj="streamsCanvasReviewCheckWarnings"
  >
    <MessageList messages={warnings} />
  </KbnWarningCallout>
);

const ReviewChecks = ({
  problems,
  check,
}: {
  problems: readonly UnitProblem[];
  check: UnitReviewCheck;
}) => {
  if (problems.length > 0) {
    return (
      <KbnDangerCallout
        announceOnMount
        size="s"
        title={PROBLEMS_TITLE}
        data-test-subj="streamsCanvasReviewProblems"
      >
        <ul>
          {problems.map(({ id, message }) => (
            <li key={id}>{message}</li>
          ))}
        </ul>
      </KbnDangerCallout>
    );
  }
  switch (check.status) {
    case 'idle':
      return <NoProblems />;
    case 'running':
      return (
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          responsive={false}
          data-test-subj="streamsCanvasReviewChecking"
        >
          <EuiFlexItem grow={false}>
            <EuiLoadingSpinner size="s" />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.streams.canvas.reviewModal.checking', {
                defaultMessage: 'Checking the map…',
              })}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      );
    case 'valid':
      return check.warnings.length > 0 ? (
        <CheckWarnings warnings={check.warnings} title={CHECK_WARNINGS_TITLE} announceOnMount />
      ) : (
        <NoProblems />
      );
    case 'invalid':
      return (
        <>
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={PROBLEMS_TITLE}
            data-test-subj="streamsCanvasReviewCheckErrors"
          >
            <MessageList messages={check.errors} />
          </KbnDangerCallout>
          {check.warnings.length > 0 ? (
            <>
              <EuiSpacer size="s" />
              <CheckWarnings
                warnings={check.warnings}
                title={MIXED_WARNINGS_TITLE}
                announceOnMount={false}
              />
            </>
          ) : null}
        </>
      );
    case 'unavailable':
      return (
        <EuiText size="s" color="subdued" data-test-subj="streamsCanvasReviewCheckUnavailable">
          {i18n.translate('xpack.streams.canvas.reviewModal.checkUnavailable', {
            defaultMessage: "Couldn't run the server checks. They run again when you save.",
          })}
        </EuiText>
      );
  }
};

export function UnitReviewModal({
  changes,
  savedUnit,
  unsavedUnit,
  problems,
  isSaving,
  isSaveBlocked = false,
  error,
  diagnostics,
  check = IDLE_CHECK,
  onCancel,
  onSave,
}: UnitReviewModalProps) {
  const titleId = useGeneratedHtmlId({ prefix: 'streamsCanvasReviewTitle' });
  const nameOf = useMemo(
    () => createEndpointNamer([unsavedUnit, savedUnit]),
    [savedUnit, unsavedUnit]
  );
  const added = changes.filter((change) => !isRemoval(change));
  const removed = changes.filter(isRemoval);

  return (
    <EuiModal
      aria-labelledby={titleId}
      onClose={isSaving ? () => {} : onCancel}
      data-test-subj="streamsCanvasReviewModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>
          {i18n.translate('xpack.streams.canvas.reviewModal.title', {
            defaultMessage: 'Save changes',
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.streams.canvas.reviewModal.subtitle', {
            defaultMessage: 'Saving applies these changes to your live ingest.',
          })}
        </EuiText>
        <EuiSpacer size="m" />
        {error ? (
          <>
            <KbnDangerCallout
              announceOnMount
              size="s"
              title={i18n.translate('xpack.streams.canvas.reviewModal.saveFailedTitle', {
                defaultMessage: "Couldn't save the map",
              })}
              data-test-subj="streamsCanvasReviewSaveError"
              text={error.message}
            >
              {diagnostics.length > 0 ? (
                <ul>
                  {diagnostics.map((message, index) => (
                    <li key={index}>{message}</li>
                  ))}
                </ul>
              ) : null}
            </KbnDangerCallout>
            <EuiSpacer size="m" />
          </>
        ) : null}
        <ChangeList
          title={i18n.translate('xpack.streams.canvas.reviewModal.addedOrEdited', {
            defaultMessage: 'Added or edited',
          })}
          changes={added}
          nameOf={nameOf}
          testSubj="streamsCanvasReviewAdded"
        />
        <ChangeList
          title={i18n.translate('xpack.streams.canvas.reviewModal.removed', {
            defaultMessage: 'Removed',
          })}
          changes={removed}
          nameOf={nameOf}
          testSubj="streamsCanvasReviewRemoved"
        />
        <EuiTitle size="xxs">
          <h3>
            {i18n.translate('xpack.streams.canvas.reviewModal.checks', {
              defaultMessage: 'Checks',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        <ReviewChecks problems={problems} check={check} />
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty
          onClick={onCancel}
          isDisabled={isSaving}
          data-test-subj="streamsCanvasReviewCancel"
        >
          {i18n.translate('xpack.streams.canvas.reviewModal.cancel', {
            defaultMessage: 'Cancel',
          })}
        </EuiButtonEmpty>
        <EuiToolTip content={isSaveBlocked ? SAVE_BLOCKED_BY_DISCARD_MESSAGE : undefined}>
          <EuiButton
            fill
            onClick={onSave}
            isLoading={isSaving}
            isDisabled={
              problems.length > 0 ||
              changes.length === 0 ||
              isSaveBlocked ||
              check.status === 'running' ||
              check.status === 'invalid'
            }
            hasAriaDisabled={isSaveBlocked}
            data-test-subj="streamsCanvasReviewSave"
          >
            {i18n.translate('xpack.streams.canvas.reviewModal.save', {
              defaultMessage: 'Save changes',
            })}
          </EuiButton>
        </EuiToolTip>
      </EuiModalFooter>
    </EuiModal>
  );
}
