/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { fromKueryExpression } from '@kbn/es-query';
import { checkErrorDetails, isAuthenticationFailure } from './check_error_details';

describe('checkErrorDetails', () => {
  describe('syntax errors', () => {
    it('should mark as user error from search response body', () => {
      const errorResponse = {
        errBody: {
          error: {
            root_cause: [
              {
                type: 'parsing_exception',
                reason:
                  "line 1:33: mismatched input '|' expecting {'dissect', 'drop', 'enrich', 'eval', 'grok', 'keep', 'limit', 'mv_expand', 'rename', 'sort', 'stats', 'where', 'lookup', DEV_CHANGE_POINT, DEV_INLINESTATS, DEV_LOOKUP, DEV_JOIN_LEFT, DEV_JOIN_RIGHT}",
              },
            ],
            type: 'parsing_exception',
            reason:
              "line 1:33: mismatched input '|' expecting {'dissect', 'drop', 'enrich', 'eval', 'grok', 'keep', 'limit', 'mv_expand', 'rename', 'sort', 'stats', 'where', 'lookup', DEV_CHANGE_POINT, DEV_INLINESTATS, DEV_LOOKUP, DEV_JOIN_LEFT, DEV_JOIN_RIGHT}",
            caused_by: {
              type: 'input_mismatch_exception',
              reason: null,
            },
          },
        },
      };

      expect(checkErrorDetails(errorResponse)).toHaveProperty('isUserError', true);
    });

    it('should mark as user error from error message', () => {
      const errorMessage = `parsing_exception
        Caused by:
            input_mismatch_exception: null
        Root causes:
            parsing_exception: line 1:33: mismatched input '|' expecting {'dissect', 'drop', 'enrich', 'eval', 'grok', 'keep', 'limit', 'mv_expand', 'rename', 'sort', 'stats', 'where', 'lookup', DEV_CHANGE_POINT, DEV_INLINESTATS, DEV_LOOKUP, DEV_JOIN_LEFT, DEV_JOIN_RIGHT}
    `;

      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });
    it('should mark string literal error as user error from error message', () => {
      const errorMessage = `parsing_exception
	Root causes:
		parsing_exception: line 1:28: Use double quotes ["] to define string literals, not single quotes [']`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });
  });

  describe('response size errors', () => {
    it('should mark a response exceeding the maximum size as user error', () => {
      const error = new errors.RequestAbortedError(
        'The content length (104864532) is bigger than the maximum allowed string (104857600)'
      );

      expect(checkErrorDetails(error)).toHaveProperty('isUserError', true);
    });

    it('should not mark other aborted requests as user error', () => {
      expect(checkErrorDetails(new errors.RequestAbortedError('Request aborted'))).toHaveProperty(
        'isUserError',
        false
      );
    });
  });

  describe('data source verification errors', () => {
    it('should mark as user error when index_not_found exceptoin', () => {
      const errorMessage = `index_not_found_exception
	Root causes:
		index_not_found_exception: no such index [logs-ti_rapid7_threat_command_latest.vulnerability]`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });
    it('should mark as user error from search response body', () => {
      const errorResponse = {
        errBody: {
          error: {
            root_cause: [
              {
                type: 'verification_exception',
                reason:
                  'Found 1 problem\nline 1:45: invalid [test_not_lookup] resolution in lookup mode to an index in [standard] mode',
              },
            ],
            type: 'verification_exception',
            reason:
              'Found 1 problem\nline 1:45: invalid [test_not_lookup] resolution in lookup mode to an index in [standard] mode',
          },
        },
      };

      expect(checkErrorDetails(errorResponse)).toHaveProperty('isUserError', true);
    });

    it('should mark as user error from error message', () => {
      const errorMessage = `verification_exception
	Root causes:
		verification_exception: Found 1 problem
line 1:45: invalid [test_not_lookup] resolution in lookup mode to an index in [standard] mode
`;

      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });
    it('should mark query verification errors as user error', () => {
      const errorMessage = `x_content_parse_exception Caused by: x_content_parse_exception: [1:266] [bool] failed to parse field [filter] Root causes: x_content_parse_exception: [1:266] [bool] failed to parse field [filter]`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });
  });

  describe('shard errors caused by data/mapping issues', () => {
    it('should mark as user error when shard error is caused by number_format_exception', () => {
      const errorMessage = `index: ".ds-my-index-2026.05.16-000008" reason: "failed to create query: Character is neither a decimal digit number, decimal point, nor \\"e\\" notation exponential mark." type: "query_shard_exception" caused by reason: "Character is neither a decimal digit number, decimal point, nor \\"e\\" notation exponential mark." caused by type: "number_format_exception"`;
      expect(checkErrorDetails(errorMessage)).toHaveProperty('isUserError', true);
    });
  });

  describe('missing ml job errors', () => {
    it('should mark as user error error string', () => {
      const errorMessage = `problem_child_rare_process_by_user missing`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });
  });

  describe('license errors', () => {
    it('should mark as user error from search response body', () => {
      const errorResponse = {
        errBody: {
          error: {
            root_cause: [
              {
                type: 'status_exception',
                reason:
                  'A valid Enterprise license is required to run ES|QL cross-cluster searches. License found: active basic license',
              },
            ],
            type: 'status_exception',
            reason:
              'A valid Enterprise license is required to run ES|QL cross-cluster searches. License found: active basic license',
          },
        },
      };

      expect(checkErrorDetails(errorResponse)).toHaveProperty('isUserError', true);
    });

    it('should mark as user error from error message', () => {
      const errorMessage = `status_exception
	Root causes:
		status_exception: A valid Enterprise license is required to run ES|QL cross-cluster searches. License found: active basic license
`;

      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });
  });

  describe('user-driven query errors matched by reason substring', () => {
    it('should mark as user error when reason contains "is not an IP string literal"', () => {
      const errorMessage = `index: ".ds-logs-fortinet_fortigate.log-default-2026.05.29-000027" reason: "failed to create query: ' 115.77.100.113' is not an IP string literal." type: "query_shard_exception" caused by reason: "' 115.77.100.113' is not an IP string literal." caused by type: "illegal_argument_exception"`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    it('should mark as user error when reason contains "Fielddata is disabled on"', () => {
      const errorMessage = `index: "packetbeat-9.4.1" reason: "Fielddata is disabled on [source.ip] in [packetbeat-9.4.1]. Text fields are not optimised for operations that require per-document field data like aggregations and sorting, so these operations are disabled by default. Please use a keyword field instead." type: "query_shard_exception" caused by reason: "Fielddata is disabled on [source.ip] in [packetbeat-9.4.1]. Text fields are not optimised for operations that require per-document field data like aggregations and sorting, so these operations are disabled by default. Please use a keyword field instead." caused by type: "illegal_argument_exception"`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    it('should not mark as user error when illegal_argument_exception has no known user-driven reason', () => {
      const errorMessage = `index: "logs-*" reason: "failed to execute query" type: "query_shard_exception" caused by reason: "some unexpected framework error" caused by type: "illegal_argument_exception"`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', false);
    });

    it('should mark prefix-on-ip shard failure as user error', () => {
      const errorMessage = `index: ".ds-logs-fortinet_fortigate.log-default-2026.05.29-000027" reason: "Can only use prefix queries on keyword, text and wildcard fields - not on [source.ip] which is of type [ip]" type: "query_shard_exception"`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    it('should mark a non-digit character in a numeric value as user error when only root causes are listed', () => {
      const errorMessage = `Error searching events
Error: ResponseError: search_phase_execution_exception
	Caused by:
		no_such_element_exception: null
	Root causes:
		query_shard_exception: failed to create query: Character   is neither a decimal digit number, decimal point, nor "e" notation exponential mark.`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    it('should mark IP string literal error as user error when wrapped in search_phase_execution_exception without illegal_argument_exception', () => {
      const errorMessage = `search_phase_execution_exception
	Root causes:
		query_shard_exception: failed to create query: 'exists' is not an IP string literal.`;
      expect(checkErrorDetails(errorMessage)).toHaveProperty('isUserError', true);
    });

    it('should mark a wildcard query on a keyed flattened field as user error', () => {
      const errorMessage = `Error while performing ES|QL search: query_shard_exception
	Caused by:
		illegal_argument_exception: [wildcard] queries are not currently supported on keyed [flattened] fields.
	Root causes:
		query_shard_exception: failed to create query: [wildcard] queries are not currently supported on keyed [flattened] fields.`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    it('should mark a wildcard query on a keyed flattened field as user error when the error is a string', () => {
      const errorMessage = `index: "logs-custom-default" reason: "failed to create query: [wildcard] queries are not currently supported on keyed [flattened] fields." type: "query_shard_exception" caused by reason: "[wildcard] queries are not currently supported on keyed [flattened] fields." caused by type: "illegal_argument_exception"`;
      expect(checkErrorDetails(errorMessage)).toHaveProperty('isUserError', true);
    });

    // Fielddata errors can also come from framework-generated aggregations and sorts, so they
    // still require the illegal_argument_exception wrapper to be classified as user errors.
    it('should not mark Fielddata error without illegal_argument_exception as user error', () => {
      const errorMessage = `index: "packetbeat-9.4.1" reason: "Fielddata is disabled on [source.ip] in [packetbeat-9.4.1]. Text fields are not optimised for operations that require per-document field data like aggregations and sorting, so these operations are disabled by default. Please use a keyword field instead." type: "query_shard_exception"`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', false);
    });

    it('should not mark a query_shard_exception with a reason outside the known list as user error', () => {
      const errorMessage = `index: "logs-*" reason: "failed to create query: some unexpected framework error" type: "query_shard_exception"`;
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', false);
    });
  });

  describe('KQL syntax errors', () => {
    it('should mark a KQLSyntaxError as user error', () => {
      expect(() => fromKueryExpression('host.name: (a or')).toThrow();
      try {
        fromKueryExpression('host.name: (a or');
      } catch (error) {
        expect(checkErrorDetails(error)).toEqual({ isUserError: true });
      }
    });
  });

  describe('authorization errors', () => {
    it('should mark security_exception from a shard failure string as user error', () => {
      const error =
        'cluster: "kayak" index: "kayak:logs-a-000001" reason: "action [indices:data/read/search] is unauthorized for API key id [abc] of user [analyst]" type: "security_exception"';
      expect(checkErrorDetails(error)).toEqual({ isUserError: true });
    });

    it('should mark security_exception from an Error message as user error', () => {
      const error = new Error(
        'security_exception: action [indices:data/read/search] is unauthorized for user [analyst]'
      );
      expect(checkErrorDetails(error)).toEqual({ isUserError: true });
    });
  });

  describe('authentication failures', () => {
    const authenticationFailureReason =
      'unable to authenticate with provided credentials and anonymous access is not allowed for this request';
    const authenticationFailureMessage = `security_exception\n\tRoot causes:\n\t\tsecurity_exception: ${authenticationFailureReason}`;
    const authenticationFailureResponse = {
      errBody: {
        error: {
          root_cause: [{ type: 'security_exception', reason: authenticationFailureReason }],
          type: 'security_exception',
          reason: authenticationFailureReason,
        },
      },
    };

    it('should mark an authentication failure as user error when the API key was created by the user', () => {
      const options = { apiKeyCreatedByUser: true };

      expect(checkErrorDetails(new Error(authenticationFailureMessage), options)).toEqual({
        isUserError: true,
      });
      expect(checkErrorDetails(authenticationFailureMessage, options)).toEqual({
        isUserError: true,
      });
      expect(checkErrorDetails(authenticationFailureResponse, options)).toEqual({
        isUserError: true,
      });
    });

    it('should not mark an authentication failure as user error when the API key was created by Kibana', () => {
      const options = { apiKeyCreatedByUser: false };

      expect(checkErrorDetails(new Error(authenticationFailureMessage), options)).toEqual({
        isUserError: false,
      });
      expect(checkErrorDetails(authenticationFailureMessage, options)).toEqual({
        isUserError: false,
      });
      expect(checkErrorDetails(authenticationFailureResponse, options)).toEqual({
        isUserError: false,
      });
    });

    it('should not mark an authentication failure as user error when the API key owner is unknown', () => {
      const error = new Error(authenticationFailureMessage);

      expect(checkErrorDetails(error)).toEqual({ isUserError: false });
      expect(checkErrorDetails(error, {})).toEqual({ isUserError: false });
      expect(checkErrorDetails(error, { apiKeyCreatedByUser: null })).toEqual({
        isUserError: false,
      });
    });

    it('should keep marking authorization security_exceptions as user errors regardless of the API key owner', () => {
      const error = new Error(
        'security_exception: action [indices:data/read/search] is unauthorized for user [analyst]'
      );

      expect(checkErrorDetails(error, { apiKeyCreatedByUser: false })).toEqual({
        isUserError: true,
      });
      expect(checkErrorDetails(error, { apiKeyCreatedByUser: true })).toEqual({
        isUserError: true,
      });
    });

    describe('isAuthenticationFailure', () => {
      it('should detect the failure from an Error, a string and a search response body', () => {
        expect(isAuthenticationFailure(new Error(authenticationFailureMessage))).toBe(true);
        expect(isAuthenticationFailure(authenticationFailureMessage)).toBe(true);
        expect(isAuthenticationFailure(authenticationFailureResponse)).toBe(true);
      });

      it('should not detect a security_exception that is not an authentication failure', () => {
        expect(
          isAuthenticationFailure(
            new Error('security_exception: action [indices:data/read/search] is unauthorized')
          )
        ).toBe(false);
      });

      it('should not detect an authentication reason that is not a security_exception', () => {
        expect(isAuthenticationFailure(new Error(authenticationFailureReason))).toBe(false);
        expect(isAuthenticationFailure(undefined)).toBe(false);
        expect(isAuthenticationFailure({ errBody: { error: {} } })).toBe(false);
      });

      it('should detect the failure in a shard failure rendered by createErrorsFromShard', () => {
        expect(
          isAuthenticationFailure(
            `index: "logs-a-000001" reason: "${authenticationFailureReason}" type: "security_exception"`
          )
        ).toBe(true);
        expect(
          isAuthenticationFailure(
            `index: "logs-a-000001" reason: "all shards failed" type: "search_phase_execution_exception" caused by reason: "${authenticationFailureReason}" caused by type: "security_exception"`
          )
        ).toBe(true);
        expect(
          isAuthenticationFailure(
            `index: "logs-a-000001" reason: "${authenticationFailureReason}" type: "illegal_argument_exception"`
          )
        ).toBe(false);
      });

      it('should detect the failure in a root cause wrapped by another exception type', () => {
        const wrappedResponse = {
          errBody: {
            error: {
              root_cause: [{ type: 'security_exception', reason: authenticationFailureReason }],
              type: 'search_phase_execution_exception',
              reason: 'all shards failed',
            },
          },
        };

        expect(isAuthenticationFailure(wrappedResponse)).toBe(true);
        expect(checkErrorDetails(wrappedResponse, { apiKeyCreatedByUser: true })).toEqual({
          isUserError: true,
        });
        expect(checkErrorDetails(wrappedResponse, { apiKeyCreatedByUser: false })).toEqual({
          isUserError: false,
        });
      });

      it('should not detect a reason that only quotes the authentication failure text', () => {
        const verificationError = new Error(
          'verification_exception: Found 1 problem\nline 1:20: Unknown column [security_exception unable to authenticate]'
        );
        const verificationResponse = {
          errBody: {
            error: {
              root_cause: [{ type: 'verification_exception', reason: verificationError.message }],
              type: 'verification_exception',
              reason: verificationError.message,
            },
          },
        };

        expect(isAuthenticationFailure(verificationError)).toBe(false);
        expect(isAuthenticationFailure(verificationResponse)).toBe(false);
        // Still a user error, through the verification_exception entry rather than the key owner.
        expect(checkErrorDetails(verificationError, { apiKeyCreatedByUser: false })).toEqual({
          isUserError: true,
        });
        expect(checkErrorDetails(verificationResponse, { apiKeyCreatedByUser: false })).toEqual({
          isUserError: true,
        });
      });

      it('should not detect a security_exception body whose reason is an authorization failure', () => {
        expect(
          isAuthenticationFailure({
            errBody: {
              error: {
                type: 'security_exception',
                reason: 'action [indices:data/read/search] is unauthorized for user [analyst]',
              },
            },
          })
        ).toBe(false);
      });
    });
  });

  describe('rule timeout errors', () => {
    // These strings are copied verbatim from the Alerting Framework
    // (x-pack/platform/plugins/shared/alerting/server/lib/wrap_scoped_cluster_client.ts) and from the
    // ES|QL executor. They are not exported there, so these tests cannot catch a change upstream;
    // they only pin what this classifier currently matches.
    it.each([
      'ES|QL search has been aborted due to cancelled execution',
      'EQL search has been aborted due to cancelled execution',
      'Search has been aborted due to cancelled execution',
      'Rule execution cancelled due to timeout',
    ])('should mark "%s" as user error', (errorMessage) => {
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
      expect(checkErrorDetails(errorMessage)).toHaveProperty('isUserError', true);
    });

    it('should mark the abort error logged by performEsqlRequest with its prefix as user error', () => {
      const errorMessage =
        'Error while performing ES|QL search: ES|QL search has been aborted due to cancelled execution';
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    it('should mark the abort error logged by singleSearchAfter with its prefix as user error', () => {
      const errorMessage =
        'Error searching events\nError: Error: Search has been aborted due to cancelled execution';
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    it('should mark the abort error logged by searchAfterAndBulkCreate with its prefix as user error', () => {
      const errorMessage =
        '1: Error extracting/processing events or creating alerts\nError: Error: Search has been aborted due to cancelled execution';
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    it('should mark an ES client request timeout on an ES|QL rule search as user error', () => {
      const errorMessage = 'Error while performing ES|QL search: Request timed out';
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    it('should mark an ES client request timeout on a query rule search as user error', () => {
      const errorMessage = 'Error searching events\nError: TimeoutError: Request timed out';
      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', true);
    });

    // The bare text is what the rule type wrapper logs from the executor result, and the run is only
    // a user error if every logged entry is, so it has to match without a prefix.
    it('should mark a bare "Request timed out" as user error', () => {
      expect(checkErrorDetails(new Error('Request timed out'))).toHaveProperty('isUserError', true);
      expect(checkErrorDetails('TimeoutError: Request timed out')).toHaveProperty(
        'isUserError',
        true
      );
    });

    it('should not mark the max alerts error as user error', () => {
      expect(checkErrorDetails(new Error('Rule reported more than 1000 alerts.'))).toHaveProperty(
        'isUserError',
        false
      );
    });
  });

  describe('non user errors', () => {
    it('should not mark as user error shard exception', () => {
      const errorResponse = {
        errBody: {
          error: {
            root_cause: [
              {
                type: 'no_shard_available_action_exception',
              },
            ],
            type: 'no_shard_available_action_exception',
          },
        },
      };
      expect(checkErrorDetails(errorResponse)).toHaveProperty('isUserError', false);
    });
    it('should not mark as user error from search response body', () => {
      const errorResponse = {
        errBody: {
          error: {
            root_cause: [
              {
                type: 'unknown_exception',
              },
            ],
            type: 'unknown_exception',
          },
        },
      };

      expect(checkErrorDetails(errorResponse)).toHaveProperty('isUserError', false);
    });

    it('should not mark as user error from error message', () => {
      const errorMessage = `Fatal server error`;

      expect(checkErrorDetails(new Error(errorMessage))).toHaveProperty('isUserError', false);
    });
  });
});
