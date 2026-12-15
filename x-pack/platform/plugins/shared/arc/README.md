# Arc

Proof of concept. Owns the Arc app at `/app/arc`: the page frame, the router's top level and the
hook other plugins register their pages into.

- **Resident app.** One plugin registers a provider, a sidebar and its routes as React components.
  Arc renders them in its own tree. Agent Builder is the resident app.
- **Hosted apps.** Any plugin registers a mount function for one path segment. Arc gives it an
  element inside the frame and a history scoped to that segment. Context is a hosted app.
