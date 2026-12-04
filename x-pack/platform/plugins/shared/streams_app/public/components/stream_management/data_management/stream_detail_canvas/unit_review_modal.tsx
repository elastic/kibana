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
  EuiIcon,
  EuiLoadingSpinner,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiNotificationBadge,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
  type IconType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { Unit } from '../../../../services/unit_repository';
import type { EndpointRef, UnitChange } from '../../../../services/unit_changes';
import {
  buildUnitGraph,
  getPipelineSourceIds,
  getSlotDestinationIds,
} from '../../../../services/unit_graph';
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

type PipelineChange = Extract<UnitChange, { kind: 'routing' | 'processing' }>;

/** The one Map node next to the node of a change, or nothing when there is none or several. */
type NeighbourNamer = (change: PipelineChange) => string | undefined;

/**
 * Names the single source that feeds a routing node, or the single destination a processing node
 * leads to, on the unit the row describes.
 */
const createNeighbourNamer = (
  savedUnit: Unit,
  unsavedUnit: Unit,
  nameOf: EndpointNamer
): NeighbourNamer => {
  const savedGraph = buildUnitGraph(savedUnit);
  const unsavedGraph = buildUnitGraph(unsavedUnit);
  return (change) => {
    const graph = change.op === 'removed' ? savedGraph : unsavedGraph;
    if (change.kind === 'routing') {
      const sourceIds = getPipelineSourceIds(graph, change.pipelineId);
      return sourceIds.length === 1 ? nameOf({ kind: 'source', id: sourceIds[0] }) : undefined;
    }
    const destinationIds = getSlotDestinationIds(graph, change.slot);
    return destinationIds.length === 1
      ? nameOf({ kind: 'destination', id: destinationIds[0] })
      : undefined;
  };
};

const bold = (chunks: React.ReactNode) => <b>{chunks}</b>;

const describeRouting = (
  change: Extract<UnitChange, { kind: 'routing' }>,
  neighbourOf: NeighbourNamer
): React.ReactNode => {
  if (change.name) {
    return (
      <FormattedMessage
        id="xpack.streams.canvas.reviewModal.routing"
        defaultMessage="{op, select, added {New routing} edited {Edited routing} other {Removed routing}} <b>{label}</b>"
        values={{ op: change.op, label: change.name, b: bold }}
      />
    );
  }
  const source = neighbourOf(change);
  return source ? (
    <FormattedMessage
      id="xpack.streams.canvas.reviewModal.routingFromSource"
      defaultMessage="{op, select, added {New <b>routing</b>} edited {Edited <b>routing</b>} other {Removed <b>routing</b>}} from {source}"
      values={{ op: change.op, source, b: bold }}
    />
  ) : (
    <FormattedMessage
      id="xpack.streams.canvas.reviewModal.routingWithoutName"
      defaultMessage="{op, select, added {New <b>routing</b>} edited {Edited <b>routing</b>} other {Removed <b>routing</b>}}"
      values={{ op: change.op, b: bold }}
    />
  );
};

const describeProcessing = (
  change: Extract<UnitChange, { kind: 'processing' }>,
  neighbourOf: NeighbourNamer
): React.ReactNode => {
  if (change.name) {
    return (
      <FormattedMessage
        id="xpack.streams.canvas.reviewModal.processing"
        defaultMessage="{op, select, added {New processing} edited {Edited processing} other {Removed processing}} <b>{label}</b>"
        values={{ op: change.op, label: change.name, b: bold }}
      />
    );
  }
  const destination = neighbourOf(change);
  return destination ? (
    <FormattedMessage
      id="xpack.streams.canvas.reviewModal.processingBeforeDestination"
      defaultMessage="{op, select, added {New <b>processing</b>} edited {Edited <b>processing</b>} other {Removed <b>processing</b>}} before {destination}"
      values={{ op: change.op, destination, b: bold }}
    />
  ) : (
    <FormattedMessage
      id="xpack.streams.canvas.reviewModal.processingWithoutName"
      defaultMessage="{op, select, added {New <b>processing</b>} edited {Edited <b>processing</b>} other {Removed <b>processing</b>}}"
      values={{ op: change.op, b: bold }}
    />
  );
};

const describeChange = (
  change: UnitChange,
  nameOf: EndpointNamer,
  neighbourOf: NeighbourNamer
): React.ReactNode => {
  switch (change.kind) {
    case 'source':
      return change.op === 'added' ? (
        <FormattedMessage
          id="xpack.streams.canvas.reviewModal.newSource"
          defaultMessage="New source: <b>{name}</b>"
          values={{ name: change.name, b: bold }}
        />
      ) : (
        <FormattedMessage
          id="xpack.streams.canvas.reviewModal.removedSource"
          defaultMessage="Removed source: <b>{name}</b>"
          values={{ name: change.name, b: bold }}
        />
      );
    case 'destination':
      return change.op === 'added' ? (
        <FormattedMessage
          id="xpack.streams.canvas.reviewModal.newDestination"
          defaultMessage="New destination: <b>{name}</b>"
          values={{ name: change.name, b: bold }}
        />
      ) : (
        <FormattedMessage
          id="xpack.streams.canvas.reviewModal.removedDestination"
          defaultMessage="Removed destination: <b>{name}</b>"
          values={{ name: change.name, b: bold }}
        />
      );
    case 'connection':
      return change.op === 'added' ? (
        <FormattedMessage
          id="xpack.streams.canvas.reviewModal.connected"
          defaultMessage="Connected <b>{from}</b> to <b>{to}</b>"
          values={{ from: nameOf(change.from), to: nameOf(change.to), b: bold }}
        />
      ) : (
        <FormattedMessage
          id="xpack.streams.canvas.reviewModal.disconnected"
          defaultMessage="Disconnected <b>{from}</b> from <b>{to}</b>"
          values={{ from: nameOf(change.from), to: nameOf(change.to), b: bold }}
        />
      );
    case 'routing':
      return describeRouting(change, neighbourOf);
    case 'processing':
      return describeProcessing(change, neighbourOf);
    case 'other':
      return i18n.translate('xpack.streams.canvas.reviewModal.otherChanges', {
        defaultMessage: 'Other changes to the map',
      });
  }
};

/** The icon of the Map node or line a change is about. */
const changeIcon = (change: UnitChange): IconType => {
  switch (change.kind) {
    case 'source':
      return 'logIn';
    case 'destination':
      return 'database';
    case 'connection':
      return change.op === 'added' ? 'link' : 'linkSlash';
    case 'routing':
      return 'branch';
    case 'processing':
      return 'processor';
    case 'other':
      return 'dot';
  }
};

const isRemoval = (change: UnitChange): boolean =>
  change.kind !== 'other' && change.op === 'removed';

const ChangeList = ({
  title,
  changes,
  nameOf,
  neighbourOf,
  testSubj,
}: {
  title: string;
  changes: readonly UnitChange[];
  nameOf: EndpointNamer;
  neighbourOf: NeighbourNamer;
  testSubj: string;
}) =>
  changes.length === 0 ? null : (
    <>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h3>{title}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiNotificationBadge color="subdued" data-test-subj={`${testSubj}Count`}>
            {changes.length}
          </EuiNotificationBadge>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiFlexGroup
        component="ul"
        direction="column"
        gutterSize="s"
        responsive={false}
        data-test-subj={testSubj}
      >
        {changes.map((change, index) => (
          <EuiFlexGroup
            key={index}
            component="li"
            gutterSize="s"
            alignItems="center"
            responsive={false}
            data-test-subj="streamsCanvasReviewChange"
          >
            <EuiFlexItem grow={false}>
              <EuiIcon
                type={changeIcon(change)}
                color={isRemoval(change) ? 'danger' : undefined}
                aria-hidden={true}
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiText size="s">{describeChange(change, nameOf, neighbourOf)}</EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ))}
      </EuiFlexGroup>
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
  const neighbourOf = useMemo(
    () => createNeighbourNamer(savedUnit, unsavedUnit, nameOf),
    [nameOf, savedUnit, unsavedUnit]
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
          neighbourOf={neighbourOf}
          testSubj="streamsCanvasReviewAdded"
        />
        <ChangeList
          title={i18n.translate('xpack.streams.canvas.reviewModal.removed', {
            defaultMessage: 'Removed',
          })}
          changes={removed}
          nameOf={nameOf}
          neighbourOf={neighbourOf}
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
