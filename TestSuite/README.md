# DSM TestSuite

Scaffold. REST API (`/api`) plus a WebSocket for live run updates.

- `POST /api/runs` – body `{"group": "group-4", "challenge": "week-0/first-peer"}`; loads `Challenges/Week-0/first-peer.yml` (case-insensitive), returns 202 + run id (404 if unknown, 409 if the group already has a pending or running run). Each run gets a `net-{group-name}-{challenge-id}-{8-alphanumeric-characters}` network ID.
- `GET /api/runs`, `GET /api/runs/{id}` – status
- `WS /api/runs/{id}/ws` – live events; closes after a terminal status
- `GET /api/groups/{group_id}/uptime` – all-history uptime/downtime totals and percentages from recorded health samples. `ONLINE` and `NOT_RESPONDING` count as uptime; `OFFLINE` counts as downtime. The first sample starts the measurement period, and the latest sample's state is carried through `as_of`.
- `GET /api/challenges/{challenge_id}/{group_id}/results` – group outcomes and the requested group's run history. Each passed group's `first_success`, `lowest_message_count`, and `shortest_duration` is a `[message_count, duration_seconds, completion_timestamp]` tuple from the corresponding successful run. Missing metrics are `null`; a ranking without a recorded metric is `null`. Ties are resolved by the earliest completion timestamp. `timestamp` remains the first success or, for a group without a success, the latest failure/error.
- Manual network actions are forwarded through `POST /api/groups/{group_id}/orchestrator/{start|join|leave|kill}`. Successful joins, leaves, and kills update the TestSuite's expected Chord model.
- `POST /api/networks/{network_id}/images` – body `{"peer_id": "...", "image_id": "...", "image": "<base64>"}`; forwards the image to the peer and records its ID in the model only after an ACK.
- `POST /api/networks/{network_id}/validate` – manually checks neighbors, all fingers, and image ownership against that model. Network model state is keyed by `network_id`, so peers joined through different groups share one expected ring. Returns `valid`, individual `errors`, and a summary `message`; invalid network state is returned as `valid: false` rather than an HTTP error. The model tracks actions accepted by this TestSuite process, so peers and images managed outside it are not reflected, and the model is reset when the process restarts.
- OpenAPI schema at `/openapi.json`

Run: `uv run testsuite` · Tests: `uv run pytest`

## Challenge protocol versions

Every challenge must pin the two independently evolving protocols:

```yaml
protocols:
  peer: v3
  orchestrator: v1
```

All peer versions use the same snake_case wire format. Peer versions describe
the message set officially supported at each curriculum stage: basic neighbors
in v1, fingers in v2, images in v3, and replicated images in v4. Orchestrator
versions independently control REST request payloads. Replication uses peer v4
with orchestrator v2 and a network-wide replication factor:

```yaml
protocols:
  peer: v4
  orchestrator: v2
replication-factor: 3
```

With `check_images: true`, `valid-network` checks the image list of every peer
against all replica keys. Replica level 1 uses the image ID's SHA-256 digest;
each subsequent level hashes the previous digest. Multiple levels may belong
to the same peer. An image is lost on an ungraceful stop only if that peer held
all of its expected copies.

Missing versions and incompatible version/factor combinations are rejected when
the challenge is loaded.

## Copy Challenges to server
Run the following command from the TestSuite folder
```
rsync -avz --delete Challenges vmadmin@dos-mobs-controller.informatik.uni-hamburg.de:~/DSM-TestSuite/TestSuite
```