# @kbn/secrets-ui

The browser side of managing named secrets. A feature that uses secrets registers its own secrets routes, implements `SecretsApi` for them, and passes it to `SecretsUiProvider` with the notifications service and a `queryKey` that names the feature.

- `SecretsApi` calls the routes of one feature. No call returns the value of a secret.
- `useSecrets`, `useCreateSecret`, `useUpdateSecret` and `useDeleteSecret` are the react-query hooks over it. They must be used within a `SecretsUiProvider` and a `QueryClientProvider`.
