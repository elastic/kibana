/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiNotificationBadge,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
  type EuiCallOutProps,
  type IconType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { Unit, UnitConflict } from '../../../../services/unit_repository';
import {
  endpointRefKey,
  toEndpointRef,
  type EndpointRef,
  type UnitChange,
  type UnitChangeOp,
} from '../../../../services/unit_changes';
import {
  GRAPH_ENDPOINT_KIND,
  buildUnitGraph,
  getPipelineSourceIds,
  getSlotDestinationIds,
  type UnitGraph,
} from '../../../../services/unit_graph';
import type { UnitProblem } from '../../../../services/unit_problems';
import type { UnitReviewCheck } from './use_unit_review_check';

export interface UnitReviewModalProps {
  changes: readonly UnitChange[];
  savedUnit: Unit;
  unsavedUnit: Unit;
  problems: readonly UnitProblem[];
  isSaving: boolean;
  isReloading: boolean;
  /** Holds Reload for the same reasons as the Reload of the Map warning. */
  isReloadBusy: boolean;
  error?: Error;
  diagnostics: readonly string[];
  /** The server check, which runs only once the browser checks pass. */
  check: UnitReviewCheck;
  /** The saved Map is not the one this Map loaded or saved, so Save asks to replace it. */
  conflict?: UnitConflict;
  onCancel: () => void;
  onSave: () => void;
  onSaveAnyway: (conflict: UnitConflict) => void;
  onReload: () => void;
}

const PROBLEMS_TITLE = i18n.translate('xpack.streams.canvas.reviewModal.problemsTitle', {
  defaultMessage: 'Fix these before saving',
});

type EndpointNamer = (ref: EndpointRef) => string;

interface ReviewGraphs {
  saved: UnitGraph;
  unsaved: UnitGraph;
}

const graphOf = (graphs: ReviewGraphs, op: UnitChangeOp): UnitGraph =>
  op === 'removed' ? graphs.saved : graphs.unsaved;

const PROCESSING_END = i18n.translate('xpack.streams.canvas.reviewModal.processingEnd', {
  defaultMessage: 'processing',
});

const ROUTING_END = i18n.translate('xpack.streams.canvas.reviewModal.routingEnd', {
  defaultMessage: 'routing',
});

const getProcessingBeforeEnd = (destination: string): string =>
  i18n.translate('xpack.streams.canvas.reviewModal.processingBeforeDestinationEnd', {
    defaultMessage: 'processing before {destination}',
    values: { destination },
  });

type ConnectionChange = Extract<UnitChange, { kind: 'connection' }>;

/** A pipeline without a name reads as the node the line ends at, since the Map never shows its id. */
const createEndpointNamer = (units: readonly Unit[], graphs: ReviewGraphs) => {
  const names = new Map<string, string>();
  for (const { unit } of units) {
    for (const { id, name } of [...(unit.sources ?? []), ...(unit.destinations ?? [])]) {
      names.set(id, name?.trim() || id);
    }
    for (const { id, name } of unit.pipelines) {
      const trimmed = name?.trim();
      if (trimmed) {
        names.set(`pipeline:${id}`, trimmed);
      }
    }
  }
  const nameOf: EndpointNamer = (ref) =>
    ref.kind === 'pipeline'
      ? (names.get(`pipeline:${ref.pipelineId}`) ?? PROCESSING_END)
      : (names.get(ref.id) ?? ref.id);

  const nameEnd = (change: ConnectionChange, end: 'from' | 'to'): string => {
    const ref = change[end];
    if (ref.kind !== 'pipeline' || names.has(`pipeline:${ref.pipelineId}`)) {
      return nameOf(ref);
    }
    const graph = graphOf(graphs, change.op);
    const [fromKey, toKey] = [endpointRefKey(change.from), endpointRefKey(change.to)];
    const edge = graph.edges.find(
      ({ source, target }) =>
        endpointRefKey(toEndpointRef(source)) === fromKey &&
        endpointRefKey(toEndpointRef(target)) === toKey
    );
    const endpoint = edge && (end === 'from' ? edge.source : edge.target);
    if (
      endpoint?.kind === GRAPH_ENDPOINT_KIND.rule ||
      endpoint?.kind === GRAPH_ENDPOINT_KIND.routing
    ) {
      return ROUTING_END;
    }
    const destinationIds =
      endpoint?.kind === GRAPH_ENDPOINT_KIND.processing
        ? getSlotDestinationIds(graph, endpoint.ref)
        : [];
    const [destinationId] = destinationIds;
    // The row already names the destination a line from the node ends at.
    const isRowDestination =
      end === 'from' && change.to.kind === 'destination' && change.to.id === destinationId;
    return destinationIds.length === 1 && !isRowDestination
      ? getProcessingBeforeEnd(nameOf({ kind: 'destination', id: destinationId }))
      : PROCESSING_END;
  };
  return { nameOf, nameEnd };
};

type ConnectionEndNamer = ReturnType<typeof createEndpointNamer>['nameEnd'];

type PipelineChange = Extract<UnitChange, { kind: 'routing' | 'processing' }>;

type NeighbourNamer = (change: PipelineChange) => string | undefined;

/**
 * Names the single source that feeds a routing node, or the single destination a processing node
 * leads to, on the unit the row describes.
 */
const createNeighbourNamer =
  (graphs: ReviewGraphs, nameOf: EndpointNamer): NeighbourNamer =>
  (change) => {
    const graph = graphOf(graphs, change.op);
    if (change.kind === 'routing') {
      const sourceIds = getPipelineSourceIds(graph, change.pipelineId);
      return sourceIds.length === 1 ? nameOf({ kind: 'source', id: sourceIds[0] }) : undefined;
    }
    const { slot, savedRouteIndex } = change;
    const destinationIds = getSlotDestinationIds(
      graph,
      slot.kind === 'route' && savedRouteIndex !== undefined
        ? { ...slot, routeIndex: savedRouteIndex }
        : slot
    );
    return destinationIds.length === 1
      ? nameOf({ kind: 'destination', id: destinationIds[0] })
      : undefined;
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
        defaultMessage="{op, select, added {New processing} edited {Edited processing} other {Removed processors}} <b>{label}</b>"
        values={{ op: change.op, label: change.name, b: bold }}
      />
    );
  }
  const destination = neighbourOf(change);
  return destination ? (
    <FormattedMessage
      id="xpack.streams.canvas.reviewModal.processingBeforeDestination"
      defaultMessage="{op, select, added {New <b>processing</b>} edited {Edited <b>processing</b>} other {Removed <b>processors</b>}} before {destination}"
      values={{ op: change.op, destination, b: bold }}
    />
  ) : (
    <FormattedMessage
      id="xpack.streams.canvas.reviewModal.processingWithoutName"
      defaultMessage="{op, select, added {New <b>processing</b>} edited {Edited <b>processing</b>} other {Removed <b>processors</b>}}"
      values={{ op: change.op, b: bold }}
    />
  );
};

const describeChange = (
  change: UnitChange,
  nameEnd: ConnectionEndNamer,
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
          values={{ from: nameEnd(change, 'from'), to: nameEnd(change, 'to'), b: bold }}
        />
      ) : (
        <FormattedMessage
          id="xpack.streams.canvas.reviewModal.disconnected"
          defaultMessage="Disconnected <b>{from}</b> from <b>{to}</b>"
          values={{ from: nameEnd(change, 'from'), to: nameEnd(change, 'to'), b: bold }}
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

const changeTextStyles = css({ overflowWrap: 'anywhere' });

const isRemoval = (change: UnitChange): boolean =>
  change.kind !== 'other' && change.op === 'removed';

const ChangeList = ({
  title,
  changes,
  nameEnd,
  neighbourOf,
  testSubj,
}: {
  title: string;
  changes: readonly UnitChange[];
  nameEnd: ConnectionEndNamer;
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
              <EuiText size="s" css={changeTextStyles}>
                {describeChange(change, nameEnd, neighbourOf)}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ))}
      </EuiFlexGroup>
      <EuiSpacer size="m" />
    </>
  );

const MessageList = ({ messages }: { messages: readonly string[] }) => (
  <ul>
    {messages.map((message, index) => (
      <li key={index}>{message}</li>
    ))}
  </ul>
);

const CHECK_WARNINGS_TITLE = i18n.translate('xpack.streams.canvas.reviewModal.checkWarningsTitle', {
  defaultMessage: 'You can save, but check these',
});

// Next to errors, Save is blocked, so the title must not say it can save.
const MIXED_WARNINGS_TITLE = i18n.translate(
  'xpack.streams.canvas.reviewModal.checkMixedWarningsTitle',
  { defaultMessage: 'Warnings' }
);

const SAVED_UNIT_CHANGED_TITLE = i18n.translate(
  'xpack.streams.canvas.reviewModal.savedUnitChangedTitle',
  { defaultMessage: 'The saved Map has changed' }
);

const SAVED_UNIT_CHANGED_AGAIN_TITLE = i18n.translate(
  'xpack.streams.canvas.reviewModal.savedUnitChangedAgainTitle',
  { defaultMessage: 'The Map changed again. Confirm before saving.' }
);

const SAVED_UNIT_CHANGED_TEXT = i18n.translate(
  'xpack.streams.canvas.reviewModal.savedUnitChangedText',
  {
    defaultMessage:
      'Someone else may have saved changes, or an earlier save of yours may have gone through. Save anyway replaces the saved Map with your version. Reload Map lets you discard your changes and load the saved Map.',
  }
);

/** Counts the saved Map changes this review showed, so a newer one reads as such. */
const useShownConflictCount = (conflict: UnitConflict | undefined): number => {
  const [shown, setShown] = useState({ conflict, count: conflict === undefined ? 0 : 1 });
  if (conflict === undefined || conflict === shown.conflict) {
    return shown.count;
  }
  const next = { conflict, count: shown.count + 1 };
  setShown(next);
  return next.count;
};

const ErrorCallout = (props: Omit<EuiCallOutProps, 'color' | 'iconType' | 'size'>) => (
  <EuiCallOut announceOnMount color="danger" iconType="crossCircle" size="s" {...props} />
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

const getCheckCallouts = (
  problems: readonly UnitProblem[],
  check: UnitReviewCheck
): React.ReactNode => {
  if (problems.length > 0) {
    return (
      <ErrorCallout title={PROBLEMS_TITLE} data-test-subj="streamsCanvasReviewProblems">
        <MessageList messages={problems.map(({ message }) => message)} />
      </ErrorCallout>
    );
  }
  switch (check.status) {
    case 'idle':
    case 'running':
    case 'unavailable':
      return null;
    case 'valid':
      return check.warnings.length > 0 ? (
        <CheckWarnings warnings={check.warnings} title={CHECK_WARNINGS_TITLE} announceOnMount />
      ) : null;
    case 'invalid':
      return (
        <>
          <ErrorCallout title={PROBLEMS_TITLE} data-test-subj="streamsCanvasReviewCheckErrors">
            <MessageList messages={check.errors} />
          </ErrorCallout>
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
  }
};

export function UnitReviewModal({
  changes,
  savedUnit,
  unsavedUnit,
  problems,
  isSaving,
  isReloading,
  isReloadBusy,
  error,
  diagnostics,
  check,
  conflict,
  onCancel,
  onSave,
  onSaveAnyway,
  onReload,
}: UnitReviewModalProps) {
  const titleId = useGeneratedHtmlId({ prefix: 'streamsCanvasReviewTitle' });
  const { nameEnd, neighbourOf } = useMemo(() => {
    const graphs = { saved: buildUnitGraph(savedUnit), unsaved: buildUnitGraph(unsavedUnit) };
    const namer = createEndpointNamer([unsavedUnit, savedUnit], graphs);
    return { nameEnd: namer.nameEnd, neighbourOf: createNeighbourNamer(graphs, namer.nameOf) };
  }, [savedUnit, unsavedUnit]);
  const added = changes.filter((change) => !isRemoval(change));
  const removed = changes.filter(isRemoval);
  const checkCallouts = getCheckCallouts(problems, check);
  // A rejected Save's message already joins its diagnostics with "; ".
  const errorMessages = error?.message.split('; ') ?? [];
  const unlistedDiagnostics = diagnostics.filter((message) => !errorMessages.includes(message));
  const shownConflictCount = useShownConflictCount(conflict);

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
            <ErrorCallout
              title={i18n.translate('xpack.streams.canvas.reviewModal.saveFailedTitle', {
                defaultMessage: "Couldn't save the map",
              })}
              data-test-subj="streamsCanvasReviewSaveError"
              text={error.message}
            >
              {unlistedDiagnostics.length > 0 ? (
                <MessageList messages={unlistedDiagnostics} />
              ) : null}
            </ErrorCallout>
            <EuiSpacer size="m" />
          </>
        ) : null}
        {conflict !== undefined ? (
          <>
            {/* A new key mounts a new callout, so a further change is announced too. */}
            <KbnWarningCallout
              key={shownConflictCount}
              announceOnMount
              size="s"
              title={
                shownConflictCount > 1 ? SAVED_UNIT_CHANGED_AGAIN_TITLE : SAVED_UNIT_CHANGED_TITLE
              }
              text={SAVED_UNIT_CHANGED_TEXT}
              data-test-subj="streamsCanvasReviewSavedUnitChanged"
            />
            <EuiSpacer size="m" />
          </>
        ) : null}
        {checkCallouts ? (
          <>
            {checkCallouts}
            <EuiSpacer size="m" />
          </>
        ) : null}
        <ChangeList
          title={i18n.translate('xpack.streams.canvas.reviewModal.addedOrEdited', {
            defaultMessage: 'Added or edited',
          })}
          changes={added}
          nameEnd={nameEnd}
          neighbourOf={neighbourOf}
          testSubj="streamsCanvasReviewAdded"
        />
        <ChangeList
          title={i18n.translate('xpack.streams.canvas.reviewModal.removed', {
            defaultMessage: 'Removed',
          })}
          changes={removed}
          nameEnd={nameEnd}
          neighbourOf={neighbourOf}
          testSubj="streamsCanvasReviewRemoved"
        />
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
        {conflict !== undefined ? (
          <EuiButton
            onClick={() => onReload()}
            isDisabled={isSaving || isReloading || isReloadBusy}
            data-test-subj="streamsCanvasReviewReload"
          >
            {i18n.translate('xpack.streams.canvas.reviewModal.reloadButton', {
              defaultMessage: 'Reload Map',
            })}
          </EuiButton>
        ) : null}
        <EuiButton
          fill
          onClick={() => (conflict === undefined ? onSave() : onSaveAnyway(conflict))}
          isLoading={isSaving || check.status === 'running'}
          isDisabled={
            isReloading ||
            problems.length > 0 ||
            changes.length === 0 ||
            check.status === 'running' ||
            check.status === 'invalid'
          }
          data-test-subj="streamsCanvasReviewSave"
        >
          {conflict === undefined
            ? i18n.translate('xpack.streams.canvas.reviewModal.save', {
                defaultMessage: 'Save changes',
              })
            : i18n.translate('xpack.streams.canvas.reviewModal.saveAnywayButton', {
                defaultMessage: 'Save anyway',
              })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
}
