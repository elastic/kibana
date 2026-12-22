/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type Attributes,
  type Counter,
  type Histogram,
  metrics,
  ValueType,
} from '@opentelemetry/api';

interface BasicAttributes {
  outcome: 'success' | 'failure';
}

interface PrivilegeRegistrationAttributes extends BasicAttributes {
  application: string;
  deletedPrivileges?: number;
}

interface UserAuthenticationAttributes extends BasicAttributes {
  providerType: string;
}

interface GetCurrentProfileAttributes extends BasicAttributes {
  profileActivationRequired?: boolean;
  apiKeyRetrievalRequired?: boolean;
  fakeRequestProfileResolution?: boolean;
}

interface OAuthTokenExchangeAttributes extends BasicAttributes {
  oauthErrorType?: string;
  oauthErrorCode?: string;
}

interface TokenExchangeAttributes extends BasicAttributes {
  errorStatusCode?: number;
  errorCode?: string;
}

export type SecurityTelemetryAttributes = Partial<BasicAttributes> &
  Partial<PrivilegeRegistrationAttributes> &
  Partial<UserAuthenticationAttributes> &
  Partial<GetCurrentProfileAttributes> &
  Partial<OAuthTokenExchangeAttributes> &
  Partial<TokenExchangeAttributes>;

class SecurityTelemetry {
  private readonly meter = metrics.getMeter('kibana.security');

  private readonly loginDuration: Histogram<Attributes>;
  private readonly userProfileActivationDuration: Histogram<Attributes>;
  private readonly sessionCreationDuration: Histogram<Attributes>;
  private readonly logoutCounter: Counter<Attributes>;
  private readonly privilegeRegistrationDuration: Histogram<Attributes>;
  private readonly getCurrentProfileCounter: Counter<Attributes>;
  private readonly getCurrentProfileIdCounter: Counter<Attributes>;
  private readonly oauthTokenExchangeAttempts: Counter<Attributes>;
  private readonly oauthTokenExchangeDuration: Histogram<Attributes>;
  private readonly tokenExchangeAttempts: Counter<Attributes>;
  private readonly tokenExchangeDuration: Histogram<Attributes>;

  // Adds more boundaries in 50-500ms range where most operations typically fall
  private readonly DEFAULT_BUCKET_BOUNDARIES = [
    50, 75, 100, 150, 200, 250, 300, 400, 500, 650, 800, 1000, 1500, 2000, 3000, 5000, 7500, 10000,
    20000,
  ];

  // Provides detailed buckets in the 1.5s-4s range where most operations occur
  private readonly PRIVILEGE_REGISTRATION_BUCKET_BOUNDARIES = [
    0, 200, 350, 500, 650, 800, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 10000, 20000,
  ];

  // Provides detailed buckets in the under 1.5s range where most operations occur
  private readonly LOGIN_DURATION_BUCKET_BOUNDARIES = [
    0, 50, 100, 220, 280, 340, 400, 500, 650, 800, 1000, 1500, 2000, 3000, 5000, 7500, 10000, 20000,
  ];

  constructor() {
    this.loginDuration = this.meter.createHistogram('auth.login.duration', {
      description: 'Duration of login attempts',
      unit: 'ms',
      valueType: ValueType.DOUBLE,
      advice: {
        explicitBucketBoundaries: this.LOGIN_DURATION_BUCKET_BOUNDARIES,
      },
    });

    this.userProfileActivationDuration = this.meter.createHistogram(
      'auth.user_profile.activation.duration',
      {
        description: 'Duration of user profile activation attempts',
        unit: 'ms',
        valueType: ValueType.DOUBLE,
        advice: {
          explicitBucketBoundaries: this.DEFAULT_BUCKET_BOUNDARIES,
        },
      }
    );

    this.sessionCreationDuration = this.meter.createHistogram('auth.session.creation.duration', {
      description: 'Duration of session creation attempts',
      unit: 'ms',
      valueType: ValueType.DOUBLE,
      advice: {
        explicitBucketBoundaries: this.DEFAULT_BUCKET_BOUNDARIES,
      },
    });

    this.logoutCounter = this.meter.createCounter('auth.logout.attempts', {
      description: 'Number of logout attempts',
      unit: '1',
      valueType: ValueType.INT,
    });

    this.privilegeRegistrationDuration = this.meter.createHistogram(
      'auth.privilege.registration.duration',
      {
        description: 'Duration of privilege registration',
        unit: 'ms',
        valueType: ValueType.DOUBLE,
        advice: {
          explicitBucketBoundaries: this.PRIVILEGE_REGISTRATION_BUCKET_BOUNDARIES,
        },
      }
    );

    this.getCurrentProfileCounter = this.meter.createCounter(
      'user_profiles.get_current.invocations',
      {
        description: 'Number of invocations of getCurrent',
        unit: '1',
        valueType: ValueType.INT,
      }
    );

    this.getCurrentProfileIdCounter = this.meter.createCounter(
      'user_profiles.get_current_profile_id.invocations',
      {
        description: 'Number of invocations of getCurrentProfileId',
        unit: '1',
        valueType: ValueType.INT,
      }
    );

    this.oauthTokenExchangeAttempts = this.meter.createCounter(
      'auth.uiam.oauth_token_exchange.attempts',
      {
        description: 'Number of UIAM OAuth access token to ephemeral token exchange attempts',
        unit: '1',
        valueType: ValueType.INT,
      }
    );

    this.oauthTokenExchangeDuration = this.meter.createHistogram(
      'auth.uiam.oauth_token_exchange.duration',
      {
        description: 'Duration of UIAM OAuth access token to ephemeral token exchange attempts',
        unit: 'ms',
        valueType: ValueType.DOUBLE,
        advice: {
          explicitBucketBoundaries: this.DEFAULT_BUCKET_BOUNDARIES,
        },
      }
    );

    this.tokenExchangeAttempts = this.meter.createCounter('auth.uiam.token_exchange.attempts', {
      description:
        'Number of attempts to exchange a UIAM token presented by another service for an ephemeral token',
      unit: '1',
      valueType: ValueType.INT,
    });

    this.tokenExchangeDuration = this.meter.createHistogram('auth.uiam.token_exchange.duration', {
      description:
        'Duration of attempts to exchange a UIAM token presented by another service for an ephemeral token',
      unit: 'ms',
      valueType: ValueType.DOUBLE,
      advice: {
        explicitBucketBoundaries: this.DEFAULT_BUCKET_BOUNDARIES,
      },
    });
  }

  private transformAttributes<T extends SecurityTelemetryAttributes>(attributes: T): Attributes {
    const {
      application,
      providerType,
      outcome,
      deletedPrivileges,
      profileActivationRequired,
      apiKeyRetrievalRequired,
      fakeRequestProfileResolution,
      oauthErrorType,
      oauthErrorCode,
      errorStatusCode,
      errorCode,
      ...rest
    } = attributes;

    const transformed: Attributes = {
      ...(application ? { application } : {}),
      ...(deletedPrivileges ? { 'deleted.privileges': deletedPrivileges } : {}),
      ...(providerType ? { 'auth.provider.type': providerType } : {}),
      ...(outcome ? { outcome } : {}),
      ...(profileActivationRequired
        ? { 'profile.get_current.profile_activation_required': profileActivationRequired }
        : {}),
      ...(apiKeyRetrievalRequired
        ? { 'profile.get_current.api_key_retrieval_required': apiKeyRetrievalRequired }
        : {}),
      ...(fakeRequestProfileResolution
        ? { 'profile.get_current.fake_request_profile_resolution': fakeRequestProfileResolution }
        : {}),
      ...(oauthErrorType ? { 'oauth.error.type': oauthErrorType } : {}),
      ...(oauthErrorCode ? { 'oauth.error.code': oauthErrorCode } : {}),
      ...(errorStatusCode ? { 'http.response.status_code': errorStatusCode } : {}),
      ...(errorCode ? { 'uiam.error.code': errorCode } : {}),
      ...rest,
    };

    return transformed;
  }

  recordLoginDuration = (duration: number, attributes: UserAuthenticationAttributes) => {
    const transformedAttributes =
      this.transformAttributes<UserAuthenticationAttributes>(attributes);
    this.loginDuration.record(duration, transformedAttributes);
  };

  recordUserProfileActivationDuration = (
    duration: number,
    attributes: UserAuthenticationAttributes
  ) => {
    const transformedAttributes =
      this.transformAttributes<UserAuthenticationAttributes>(attributes);
    this.userProfileActivationDuration.record(duration, transformedAttributes);
  };

  recordSessionCreationDuration = (duration: number, attributes: UserAuthenticationAttributes) => {
    const transformedAttributes = this.transformAttributes(attributes);
    this.sessionCreationDuration.record(duration, transformedAttributes);
  };

  recordLogoutAttempt = (attributes: BasicAttributes) => {
    const transformedAttributes = this.transformAttributes<BasicAttributes>(attributes);
    this.logoutCounter.add(1, transformedAttributes);
  };

  recordPrivilegeRegistrationDuration = (
    duration: number,
    attributes: PrivilegeRegistrationAttributes
  ) => {
    const transformedAttributes =
      this.transformAttributes<PrivilegeRegistrationAttributes>(attributes);
    this.privilegeRegistrationDuration.record(duration, transformedAttributes);
  };

  recordGetCurrentProfileInvocation = (attributes: GetCurrentProfileAttributes) => {
    const transformedAttributes = this.transformAttributes<GetCurrentProfileAttributes>(attributes);
    this.getCurrentProfileCounter.add(1, transformedAttributes);
  };

  recordGetCurrentProfileIdInvocation = (attributes: GetCurrentProfileAttributes) => {
    const transformedAttributes = this.transformAttributes<GetCurrentProfileAttributes>(attributes);
    this.getCurrentProfileIdCounter.add(1, transformedAttributes);
  };

  recordOAuthTokenExchangeAttempt = (
    duration: number,
    attributes: OAuthTokenExchangeAttributes
  ) => {
    const transformedAttributes =
      this.transformAttributes<OAuthTokenExchangeAttributes>(attributes);
    this.oauthTokenExchangeAttempts.add(1, transformedAttributes);
    this.oauthTokenExchangeDuration.record(duration, transformedAttributes);
  };

  recordTokenExchangeAttempt = (duration: number, attributes: TokenExchangeAttributes) => {
    const transformedAttributes = this.transformAttributes<TokenExchangeAttributes>(attributes);
    this.tokenExchangeAttempts.add(1, transformedAttributes);
    this.tokenExchangeDuration.record(duration, transformedAttributes);
  };
}

export const securityTelemetry = new SecurityTelemetry();
