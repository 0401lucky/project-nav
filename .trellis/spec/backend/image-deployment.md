# Image deployment

## Scope and trigger

PRs targeting main run verification. Main pushes and manual runs on main may publish.
The host polls GHCR independently. Release jobs never need a host SSH key.

## Commands

Run `actionlint .github/workflows/image.yml` and `bash -n deploy/deploy.sh`.
Use `systemctl start project-nav.service` for one check. See [operations](../../../deploy/README.md).

## Contract

The build target must include test sources and Node 24 development dependencies.
The final image must serve the bundled manifest, support Docker health checks, and carry
`org.opencontainers.image.revision` as a full SHA. Only the main tip promotes `latest`.
Systemd provides `STATE_DIRECTORY` for the lock, last backup and rejected ID.

## Validation and errors

| Check | Expected outcome |
| --- | --- |
| Missing DB, bad config, failed pull or invalid revision | Stop before cutover |
| Backup error, wrong image, failed health or HTTP check | Attempt previous image and fail the unit |
| Valid release | Write revision after health checks pass |

## Cases

New healthy ID updates the service. Unchanged ID preserves the container.
Previously rejected ID fails without another stop.

## Regression tests

Use a separate Compose project, empty test data, unique local tags and loopback port.
Fail the first homepage check and verify the old image is healthy again. Retry the rejected ID,
then clear the test marker and verify backup contents, successful cutover and a stable container ID on repeat.

## Common mistake

Running `up --build` would replace the tested release with the host source snapshot.
Use `up -d --no-build --pull never --wait nav` after tagging the selected image by ID.
