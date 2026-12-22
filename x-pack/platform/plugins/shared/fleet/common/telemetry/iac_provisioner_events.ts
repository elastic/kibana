/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EventTypeOpts } from '@elastic/ebt/client';

/**
 * EBT events for IaC Provisioner template rendering. Defined in common/ so both
 * the server (render calls, brokered through the internal route) and the
 * browser (static-template fallback usage) can register and report them.
 *
 * `flow` identifies the consumer: 'cloud_connector' for the package-policy
 * cloud connector form; 'iac_key_check' is used by the verify endpoint and
 * 'iac_upgrade_task' by the daily upgrade-check background task (both compare
 * a stored digest rather than presenting the artifact to a user).
 */

export const CLOUD_CONNECTOR_RENDER_FLOW = 'cloud_connector' as const;
/** Comparison render issued by the Existing FI check / verify endpoint. */
export const IAC_KEY_CHECK_FLOW = 'iac_key_check' as const;
/** Comparison render issued by the daily `fleet:iac_upgrade_check` task. */
export const IAC_UPGRADE_TASK_FLOW = 'iac_upgrade_task' as const;

export type IacProvisionerRenderFlow =
  | typeof CLOUD_CONNECTOR_RENDER_FLOW
  | typeof IAC_KEY_CHECK_FLOW
  | typeof IAC_UPGRADE_TASK_FLOW;

/**
 * `reason` values for IAC_PROVISIONER_RENDER_FALLBACK_EVENT — telemetry
 * vocabulary, queried by exact string; change only with a migration plan.
 */
export const IAC_PROVISIONER_FALLBACK_REASON_MISSING_CONTEXT = 'missing_render_context' as const;
export const IAC_PROVISIONER_FALLBACK_REASON_RENDER_FAILED = 'render_failed' as const;

export interface IacProvisionerRenderRequestedFields {
  flow: IacProvisionerRenderFlow;
  integrationCount: number;
}

export interface IacProvisionerRenderCompletedFields {
  flow: IacProvisionerRenderFlow;
  success: boolean;
  httpStatus: number;
  errorCodes: string[];
  latencyMs: number;
}

export interface IacProvisionerRenderFallbackFields {
  flow: IacProvisionerRenderFlow;
  reason: string;
}

export const IAC_PROVISIONER_RENDER_REQUESTED_EVENT: EventTypeOpts<IacProvisionerRenderRequestedFields> =
  {
    eventType: 'iac_provisioner_render_requested',
    schema: {
      flow: {
        type: 'keyword',
        _meta: { description: 'The Kibana flow that requested the render.' },
      },
      integrationCount: {
        type: 'integer',
        _meta: { description: 'Number of integrations included in the render request.' },
      },
    },
  };

export const IAC_PROVISIONER_RENDER_COMPLETED_EVENT: EventTypeOpts<IacProvisionerRenderCompletedFields> =
  {
    eventType: 'iac_provisioner_render_completed',
    schema: {
      flow: {
        type: 'keyword',
        _meta: { description: 'The Kibana flow that requested the render.' },
      },
      success: {
        type: 'boolean',
        _meta: { description: 'Whether the IaC Provisioner returned a rendered artifact.' },
      },
      httpStatus: {
        type: 'integer',
        _meta: {
          description: 'HTTP status returned by the IaC Provisioner (0 for network failure).',
        },
      },
      errorCodes: {
        type: 'array',
        items: {
          type: 'keyword',
          _meta: { description: 'IaC Provisioner errors[].code value.' },
        },
        _meta: { description: 'Provider error codes returned on failure.' },
      },
      latencyMs: {
        type: 'long',
        _meta: { description: 'Render call latency in milliseconds.' },
      },
    },
  };

export const IAC_PROVISIONER_RENDER_FALLBACK_EVENT: EventTypeOpts<IacProvisionerRenderFallbackFields> =
  {
    eventType: 'iac_provisioner_render_fallback',
    schema: {
      flow: {
        type: 'keyword',
        _meta: { description: 'The Kibana flow that fell back to the static template.' },
      },
      reason: {
        type: 'keyword',
        _meta: { description: 'Why the fallback was used (e.g. render_failed).' },
      },
    },
  };

/**
 * Vocabulary for IAC_PROVISIONER_KEY_VERIFICATION_COMPLETED_EVENT.outcome — queried by exact
 * string. `not_checked` is the verify route's answer to `compare: false` (integration set only,
 * no IaCP call); it is a read and never reaches the event.
 */
export const IAC_KEY_VERIFICATION_OUTCOMES = [
  'matches',
  'no_key',
  'key_mismatch',
  'unsupported_provider',
  'no_integrations',
  'not_applicable',
  'key_unavailable',
  'not_checked',
] as const;
export type IacKeyVerificationOutcome = (typeof IAC_KEY_VERIFICATION_OUTCOMES)[number];
/**
 * Where the check was asked for. Derived server-side from the request: 'onboarding' when new
 * integrations are supplied (AWS onboarding, Existing Identity), 'flyout' when none are
 * (connector details re-check). The browser never names it.
 */
export type IacKeySurface = 'onboarding' | 'flyout';
/**
 * Where the user acted on a check's callout, named by the browser: the key check surfaces plus
 * 'package_policy_editor' (the Fleet create and edit pages). Only the action event carries it.
 */
export type IacKeyCheckActionSurface = IacKeySurface | 'package_policy_editor';
/**
 * update_stack_clicked: the callout's Update button; redeploy_clicked: the flyout's "Redeploy
 * CloudFormation stack" (a forced render for an identity with a stack ARN on record);
 * launch_clicked: the flyout's "Launch CloudFormation" (create-stack render for an identity with
 * no stack ARN on record).
 */
export type IacKeyCheckAction = 'update_stack_clicked' | 'redeploy_clicked' | 'launch_clicked';
export type IacKeyCheckReason = 'no_key' | 'key_mismatch';

export interface IacKeyVerificationCompletedFields {
  /** 'onboarding' or 'flyout', derived from whether new integrations were supplied. */
  surface: IacKeySurface;
  outcome: IacKeyVerificationOutcome;
  hasDeploymentId: boolean;
  integrationCount: number;
  latencyMs: number;
}

export const IAC_PROVISIONER_KEY_VERIFICATION_COMPLETED_EVENT: EventTypeOpts<IacKeyVerificationCompletedFields> =
  {
    eventType: 'iac_provisioner_key_verification_completed',
    schema: {
      surface: {
        type: 'keyword',
        _meta: {
          description:
            'UI surface that asked for the check: onboarding (AWS onboarding, Existing Identity) or flyout (connector details).',
        },
      },
      outcome: {
        type: 'keyword',
        _meta: {
          description:
            "Result of comparing the stored key with the current render: 'matches'; 'no_key' (connector deployed the static template); 'key_mismatch' (deployed template differs from the current render); 'unsupported_provider' (IaCP has no blueprints for this provider); 'no_integrations' (nothing attached); 'not_applicable' (no blueprint coverage or below support floor); 'key_unavailable' (IaCP unreachable or predates the templateSha contract — failed open). 'not_checked' (compare: false, integration set only) is never reported: no comparison ran.",
        },
      },
      hasDeploymentId: {
        type: 'boolean',
        _meta: { description: 'Whether the connector has a stored deployment id (stack ARN).' },
      },
      integrationCount: {
        type: 'integer',
        _meta: { description: 'Size of the merged integration set that was checked.' },
      },
      latencyMs: {
        type: 'long',
        _meta: { description: 'End-to-end check latency in milliseconds.' },
      },
    },
  };

export interface IacUpgradeCheckCompletedFields {
  upToDate: number;
  upgradeAvailable: number;
  skipped: number;
  durationMs: number;
}

export const IAC_PROVISIONER_UPGRADE_CHECK_COMPLETED_EVENT: EventTypeOpts<IacUpgradeCheckCompletedFields> =
  {
    eventType: 'iac_provisioner_upgrade_check_completed',
    schema: {
      upToDate: {
        type: 'integer',
        _meta: { description: 'Connectors whose stored key matched.' },
      },
      upgradeAvailable: {
        type: 'integer',
        _meta: { description: 'Connectors flagged upgrade_available (mismatch or no key).' },
      },
      skipped: {
        type: 'integer',
        _meta: {
          description:
            'Connectors skipped: unsupported provider, no policies, or IaCP unavailable.',
        },
      },
      durationMs: { type: 'long', _meta: { description: 'Task run duration in milliseconds.' } },
    },
  };

export interface IacKeyCheckActionFields {
  surface: IacKeyCheckActionSurface;
  action: IacKeyCheckAction;
  reason: IacKeyCheckReason;
  hasDeploymentId: boolean;
}

/** Browser-side: what users do when shown an IaC callout — the conversion signal for the feature. */
export const IAC_PROVISIONER_KEY_CHECK_ACTION_EVENT: EventTypeOpts<IacKeyCheckActionFields> = {
  eventType: 'iac_provisioner_key_check_action',
  schema: {
    surface: {
      type: 'keyword',
      _meta: {
        description:
          'UI surface where the callout was shown: onboarding (AWS onboarding, Existing Identity), flyout (connector details) or package_policy_editor (Fleet create and edit pages).',
      },
    },
    action: {
      type: 'keyword',
      _meta: {
        description:
          'What the user clicked: update_stack_clicked opens the CloudFormation console with the freshly rendered template from the upgrade callout; redeploy_clicked does the same from the flyout\'s "Redeploy CloudFormation stack" action, which is offered even when the stack is current; launch_clicked is the flyout\'s "Launch CloudFormation" (create-stack quick-create) for an identity with no stack ARN on record.',
      },
    },
    reason: {
      type: 'keyword',
      _meta: {
        description:
          'Why the callout was shown: no_key (static template deployed) or key_mismatch (deployed template differs from the current render). For redeploy_clicked and launch_clicked, which have no callout, it reports whether the connector had a stored key (key_mismatch) or not (no_key).',
      },
    },
    hasDeploymentId: {
      type: 'boolean',
      _meta: {
        description:
          'Whether the connector had a stored stack ARN, i.e. whether a stack deep link (rather than the generic console) was offered.',
      },
    },
  },
};

/**
 * How a provisioning callback report proved where it came from: 'verified' by the provider's
 * proof; 'rejected' when the proof did not verify or was required and absent (the report was
 * refused); 'missing' when the
 * report carried none and was accepted as a report of a deployment launched before proofs were
 * sent. The proof becomes required once 'missing' stops being reported.
 */
export type IacCallbackOriginProof = 'verified' | 'rejected' | 'missing';

export interface IacCallbackReceivedFields {
  provider: string;
  originProof: IacCallbackOriginProof;
}

/** Server-side: one event per provisioning callback report judged, however it was judged. */
export const IAC_PROVISIONER_CALLBACK_RECEIVED_EVENT: EventTypeOpts<IacCallbackReceivedFields> = {
  eventType: 'iac_provisioner_callback_received',
  schema: {
    provider: {
      type: 'keyword',
      _meta: { description: 'Cloud provider of the record the report was received for.' },
    },
    originProof: {
      type: 'keyword',
      _meta: {
        description:
          "Whether the report proved the account it came from: 'verified'; 'rejected' (the proof did not verify, or was required by the launch and absent; the report was refused); 'missing' (no proof, accepted as a report of a deployment launched before proofs were sent; the proof becomes required once this is no longer reported).",
      },
    },
  },
};

/**
 * Where a stack was launched from: the AWS onboarding (and Existing Identity) or the Fleet
 * package policy create and edit pages. Named by the browser at launch.
 */
export type IacCallbackLaunchSurface = IacKeyCheckActionSurface;

export interface IacCallbackLaunchedFields {
  /**
   * The record's id: a Kibana-generated UUID that joins the events for one launch. The launch
   * reported back when a report_judged event carries this id with an outcome other than
   * 'not_found', the one outcome a request without the record's token can produce.
   */
  callbackId: string;
  provider: string;
  surface?: IacCallbackLaunchSurface;
  /** False when the launch fell back to the static template (no key on the record). */
  hasRenderedTemplate: boolean;
  blueprintId?: string;
  blueprintVersion?: string;
  accountType?: string;
}

/**
 * Server-side: one event per callback record created, i.e. per Launch CloudFormation that can
 * report back. The denominator for every callback rate.
 */
export const IAC_PROVISIONER_CALLBACK_LAUNCHED_EVENT: EventTypeOpts<IacCallbackLaunchedFields> = {
  eventType: 'iac_provisioner_callback_launched',
  schema: {
    callbackId: {
      type: 'keyword',
      _meta: {
        description:
          'Id of the callback record, generated by Kibana at launch; joins this event to the others for the same record. Not a credential: the record is admitted by its token, which is never reported. The launch reported back when a report_judged event carries this id with an outcome other than not_found, the one outcome a request without the token can produce.',
      },
    },
    provider: {
      type: 'keyword',
      _meta: { description: 'Cloud provider the deployment was launched in.' },
    },
    surface: {
      type: 'keyword',
      _meta: {
        description:
          'UI surface the launch came from: onboarding (AWS onboarding, Existing Identity) or package_policy_editor (Fleet create and edit pages).',
        optional: true,
      },
    },
    hasRenderedTemplate: {
      type: 'boolean',
      _meta: {
        description:
          'Whether the launched template was rendered by the IaC Provisioner (a key is on the record) rather than the static fallback.',
      },
    },
    blueprintId: {
      type: 'keyword',
      _meta: {
        description: 'IaC Provisioner blueprint the template was rendered from.',
        optional: true,
      },
    },
    blueprintVersion: {
      type: 'keyword',
      _meta: { description: 'Version of that blueprint.', optional: true },
    },
    accountType: {
      type: 'keyword',
      _meta: {
        description: 'single-account or organization-account, as chosen at launch.',
        optional: true,
      },
    },
  },
};

/** Why a launched stack could not report back to this Kibana. Queried by exact string. */
export type IacCallbackUnavailableReason = 'no_public_url' | 'not_https';

export interface IacCallbackUnavailableFields {
  reason: IacCallbackUnavailableReason;
}

/**
 * Server-side: one event each time the browser asks whether the callback can be used and the
 * answer is no. Counts deployments the callback cannot serve, by cause.
 */
export const IAC_PROVISIONER_CALLBACK_UNAVAILABLE_EVENT: EventTypeOpts<IacCallbackUnavailableFields> =
  {
    eventType: 'iac_provisioner_callback_unavailable',
    schema: {
      reason: {
        type: 'keyword',
        _meta: {
          description:
            "Why the callback cannot be used: 'no_public_url' (server.publicBaseUrl is not set) or 'not_https' (it is set but not an https URL).",
        },
      },
    },
  };

/**
 * How a report was judged. 'received': applied now, an identity was created. 'replay': the same
 * report again, for a record already received. 'receiving': the same report is being applied by
 * another request. 'failed': accepted, but the identity could not be made; the stack retries.
 * 'error': Kibana threw before the report was accepted (a saved objects read, the claim, the
 * verifier), so nothing was decided about it; the stack retries. The rest refused it:
 * 'not_found' (unknown record or wrong token), 'conflict' (different values after the record
 * was received), 'gone' (expired or cancelled), 'invalid' (malformed, or a required proof
 * missing) and 'unverified' (the proof did not verify).
 */
export type IacCallbackReportOutcome =
  | 'received'
  | 'replay'
  | 'receiving'
  | 'failed'
  | 'error'
  | 'not_found'
  | 'conflict'
  | 'gone'
  | 'invalid'
  | 'unverified';

export interface IacCallbackReportJudgedFields {
  /**
   * The record's id, when the request named a record Kibana holds, with or without its token.
   * Absent for an unknown id and for a body refused before the handler ran. The route is public,
   * so events without it include traffic from anything that can reach it.
   */
  callbackId?: string;
  /** The record's provider, or 'unknown' when no record was admitted. */
  provider: string;
  outcome: IacCallbackReportOutcome;
  /**
   * For 'unverified', the verifier's rejection (e.g. sts_unreachable, account_mismatch); for
   * 'invalid', which check refused it (no_receiver, report_shape, report_values, proof_required).
   * 'report_shape' is also sent by the route when the body is no provider's shape at all.
   */
  rejectionReason?: string;
  /** How the report proved its origin, when the proof was judged. */
  originProof?: IacCallbackOriginProof;
  /** Seconds between the launch (record creation) and this report. */
  secondsSinceLaunch?: number;
  /** Round trip of the origin verification, when one ran. */
  verifyLatencyMs?: number;
}

/**
 * Server-side: one event per report judged, whatever the verdict. Unlike
 * IAC_PROVISIONER_CALLBACK_RECEIVED_EVENT, which counts a record's first accepted report once,
 * this counts every request to the public receive route, from the stack or not, so retries,
 * refusals and stray traffic are visible. Only events with a callbackId belong to a launch.
 */
export const IAC_PROVISIONER_CALLBACK_REPORT_JUDGED_EVENT: EventTypeOpts<IacCallbackReportJudgedFields> =
  {
    eventType: 'iac_provisioner_callback_report_judged',
    schema: {
      callbackId: {
        type: 'keyword',
        _meta: {
          description:
            'Id of the callback record, generated by Kibana at launch; joins this event to the others for the same record. Not a credential: the record is admitted by its token, which is never reported. Set when the request named a record Kibana holds, with or without its token: not_found with an id means the caller knew the id but not the token. Absent for an unknown id or a body refused before the handler ran; the route is public, so events without it include stray traffic.',
          optional: true,
        },
      },
      provider: {
        type: 'keyword',
        _meta: {
          description:
            "Cloud provider of the record the report was received for; 'unknown' when no record was admitted.",
        },
      },
      outcome: {
        type: 'keyword',
        _meta: {
          description:
            "How the report was judged: 'received' (applied, identity created), 'replay' (same report again after receipt), 'receiving' (same report being applied elsewhere), 'failed' (accepted but the identity could not be made; the stack retries), 'error' (Kibana threw before the report was accepted; the stack retries), 'not_found' (unknown record or wrong token), 'conflict' (different values after receipt), 'gone' (expired or cancelled), 'invalid' (malformed or required proof missing), 'unverified' (proof did not verify).",
        },
      },
      rejectionReason: {
        type: 'keyword',
        _meta: {
          description:
            "Why it was refused: for 'unverified' the verifier's reason (invalid_region, malformed_authorization, unsigned_binding, proof_not_bound, sts_unreachable, sts_rejected, account_mismatch, not_callback_function); for 'invalid' the failed check (no_receiver, report_shape, report_values, not_the_identity_updated, proof_required); report_shape is also sent by the route when the body is no provider's shape.",
          optional: true,
        },
      },
      originProof: {
        type: 'keyword',
        _meta: {
          description:
            "How the report proved its origin ('verified', 'rejected', 'missing'), when judged.",
          optional: true,
        },
      },
      secondsSinceLaunch: {
        type: 'long',
        _meta: {
          description: 'Seconds between the record creation (Launch) and this report.',
          optional: true,
        },
      },
      verifyLatencyMs: {
        type: 'long',
        _meta: {
          description: 'Origin verification round trip in milliseconds, when one ran.',
          optional: true,
        },
      },
    },
  };

/**
 * Which request applied the stored report: the stack's own report, or the browser poll taking
 * over a report nobody was applying any more.
 */
export type IacCallbackIdentitySource = 'report' | 'poll_recovery';
export type IacCallbackIdentityErrorClass = 'cloud_connector_create' | 'saved_object' | 'other';

export interface IacCallbackIdentityCreatedFields {
  callbackId: string;
  provider: string;
  source: IacCallbackIdentitySource;
  success: boolean;
  errorClass?: IacCallbackIdentityErrorClass;
  /** From the accepted report being applied to the record being marked received, or to the failure. */
  applyLatencyMs: number;
}

/** Server-side: one event per attempt to create the identity from an accepted report. */
export const IAC_PROVISIONER_CALLBACK_IDENTITY_CREATED_EVENT: EventTypeOpts<IacCallbackIdentityCreatedFields> =
  {
    eventType: 'iac_provisioner_callback_identity_created',
    schema: {
      callbackId: {
        type: 'keyword',
        _meta: {
          description:
            'Id of the callback record, generated by Kibana at launch; joins this event to the others for the same record. Not a credential: the record is admitted by its token, which is never reported.',
        },
      },
      provider: {
        type: 'keyword',
        _meta: { description: 'Cloud provider of the record the identity was created from.' },
      },
      source: {
        type: 'keyword',
        _meta: {
          description:
            "Which request applied the report: 'report' (the stack's own request) or 'poll_recovery' (the browser poll took over a report nobody was applying).",
        },
      },
      success: {
        type: 'boolean',
        _meta: { description: 'Whether the identity was created and the record marked received.' },
      },
      errorClass: {
        type: 'keyword',
        _meta: {
          description:
            "On failure, what failed: 'cloud_connector_create' (the connector service refused it), 'saved_object' (a saved objects error), 'other'.",
          optional: true,
        },
      },
      applyLatencyMs: {
        type: 'long',
        _meta: { description: 'Milliseconds from applying the accepted report to the outcome.' },
      },
    },
  };

/**
 * How the browser's wait on a launched stack ended. 'received': the identity was created from
 * the stack's report. 'expired': the poll deadline passed without one. 'not_found': the record
 * vanished. 'cancelled_*': the form retired the record: at the user's request, because a later
 * render failed (the stack could never report), or to create the identity by hand.
 * 'superseded': a later Launch replaced it. 'unmounted': the form went away while waiting.
 * 'unwatched': the poll deadline passed but the record was left live for a stack update's late
 * report, which the server applies on its own.
 */
export type IacCallbackWaitOutcome =
  | 'received'
  | 'expired'
  | 'not_found'
  | 'cancelled_by_user'
  | 'cancelled_template_error'
  | 'cancelled_for_manual_create'
  | 'superseded'
  | 'unmounted'
  | 'unwatched';

export interface IacCallbackWaitEndedFields {
  callbackId: string;
  provider: string;
  surface?: IacCallbackLaunchSurface;
  outcome: IacCallbackWaitOutcome;
  /** Milliseconds from the browser receiving the created record to the end of the wait. */
  waitMs: number;
  /** How many times the browser asked the server for the record. */
  pollCount: number;
}

/** Browser-side: one event per launched record the form stopped waiting on, however it ended. */
export const IAC_PROVISIONER_CALLBACK_WAIT_ENDED_EVENT: EventTypeOpts<IacCallbackWaitEndedFields> =
  {
    eventType: 'iac_provisioner_callback_wait_ended',
    schema: {
      callbackId: {
        type: 'keyword',
        _meta: {
          description:
            'Id of the callback record, generated by Kibana at launch; joins this event to the others for the same record. Not a credential: the record is admitted by its token, which is never reported.',
        },
      },
      provider: {
        type: 'keyword',
        _meta: { description: 'Cloud provider the deployment was launched in.' },
      },
      surface: {
        type: 'keyword',
        _meta: {
          description:
            'UI surface the launch came from: onboarding (AWS onboarding, Existing Identity) or package_policy_editor (Fleet create and edit pages).',
          optional: true,
        },
      },
      outcome: {
        type: 'keyword',
        _meta: {
          description:
            "How the wait ended: 'received' (identity created from the report), 'expired' (poll deadline passed), 'not_found' (record vanished), 'cancelled_by_user', 'cancelled_template_error' (a later render failed so the stack could never report), 'cancelled_for_manual_create' (the user created the identity by hand), 'superseded' (a later Launch replaced it), 'unmounted' (the form went away), 'unwatched' (the poll deadline passed but the record of a stack update was left live for a late report, which the server applies on its own).",
        },
      },
      waitMs: {
        type: 'long',
        _meta: {
          description:
            'Milliseconds from the browser receiving the created record to the end of the wait, by the browser clock.',
        },
      },
      pollCount: {
        type: 'integer',
        _meta: { description: 'How many times the browser polled the record.' },
      },
    },
  };

/**
 * Why the identity was typed in by hand rather than created from a stack's report: the feature
 * is off for this Kibana, the callback cannot be used here, a wait ended without an identity,
 * or the user chose to while the callback was available.
 */
export type IacCallbackManualCreateReason =
  | 'callback_disabled'
  | 'callback_unavailable'
  | 'callback_gave_up'
  | 'user_choice';

export interface IacCallbackManualCreateFields {
  provider: string;
  surface?: IacCallbackLaunchSurface;
  reason: IacCallbackManualCreateReason;
}

/**
 * Browser-side: one event per identity created by pasting ARNs. The counter-metric of the
 * callback: manual entries it did not replace, and why.
 */
export const IAC_PROVISIONER_CALLBACK_MANUAL_CREATE_EVENT: EventTypeOpts<IacCallbackManualCreateFields> =
  {
    eventType: 'iac_provisioner_callback_manual_create',
    schema: {
      provider: {
        type: 'keyword',
        _meta: { description: 'Cloud provider of the identity created by hand.' },
      },
      surface: {
        type: 'keyword',
        _meta: {
          description:
            'UI surface: onboarding (AWS onboarding, Existing Identity) or package_policy_editor (Fleet create and edit pages).',
          optional: true,
        },
      },
      reason: {
        type: 'keyword',
        _meta: {
          description:
            "Why the identity was typed in: 'callback_disabled' (feature off), 'callback_unavailable' (no https public URL), 'callback_gave_up' (a wait ended without an identity), 'user_choice' (the callback was available).",
        },
      },
    },
  };

/**
 * Minimal registrar interface so this file works with both
 * AnalyticsServiceSetup (server) and the browser analytics client without
 * importing @kbn/core.
 */
export interface IacProvisionerAnalyticsRegistrar {
  registerEventType: <T>(opts: EventTypeOpts<T>) => void;
}

export const registerIacProvisionerTelemetryEvents = (
  analytics: IacProvisionerAnalyticsRegistrar
): void => {
  analytics.registerEventType(IAC_PROVISIONER_RENDER_REQUESTED_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_RENDER_COMPLETED_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_RENDER_FALLBACK_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_KEY_VERIFICATION_COMPLETED_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_UPGRADE_CHECK_COMPLETED_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_KEY_CHECK_ACTION_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_CALLBACK_RECEIVED_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_CALLBACK_LAUNCHED_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_CALLBACK_UNAVAILABLE_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_CALLBACK_REPORT_JUDGED_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_CALLBACK_IDENTITY_CREATED_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_CALLBACK_WAIT_ENDED_EVENT);
  analytics.registerEventType(IAC_PROVISIONER_CALLBACK_MANUAL_CREATE_EVENT);
};
