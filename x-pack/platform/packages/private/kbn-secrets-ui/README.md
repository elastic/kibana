# @kbn/secrets-ui

The browser side of managing named secrets. A feature that uses secrets registers its own secrets routes, implements `SecretsApi` for them, and passes it to `SecretsUiProvider` with the notifications service and the UI settings client.

- `SecretsApi` calls the routes of one feature. No call returns the value of a secret. The list route returns the authors of the secrets alongside them, resolved on the server, so that users who may manage secrets see who changed them without needing to look up user profiles themselves.
- `SecretsManagement` lists the secrets, and creates, edits and deletes them. It must be rendered within a `SecretsUiProvider`.
- `useSecrets`, `useCreateSecret`, `useUpdateSecret` and `useDeleteSecret` are the react-query hooks over it. They must be used within a `SecretsUiProvider` and a `QueryClientProvider`.

## Consumers

Workflows is the only consumer for now, as for the secrets plugin. The hooks cache the secrets under a single query key, because a secret belongs to a space, not to a consumer, so every consumer would list the same secrets.

When the secrets plugin scopes secrets per consumer, `SecretsUiProvider` needs to take the consumer too, so that the hooks cache the secrets of each consumer under their own key and a change refreshes only that consumer's secrets.
