# infra

| Path                                           | What it is                                                                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `compose.yml`                                  | Local Postgres 17, Redis 7 (AOF) and Mailpit (inbox at http://localhost:8025)                                                     |
| `compose.prod.yml`                             | The Coolify stack for the demo and production apps: `migrate`, `web`, `worker`, `tools`. Postgres and Redis are Coolify databases |
| `docker/Dockerfile.{web,worker,migrate,tools}` | Images built by CI and published to GHCR on main, tagged with the git SHA; workflows pin IMAGE_TAG before deploying               |
| `runbooks/`                                    | One file per operational procedure. Start with `coolify-deploy.md`                                                                |
