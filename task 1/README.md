# Task 1: Multi-Stage Dockerization

A Node.js (Express) app with PostgreSQL and Redis, run with Docker Compose.

## How to run

1. Copy `.env.example` to `.env` and set your own passwords.
2. Start the app:

```bash
docker compose up -d --build
```

For production settings:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Open http://localhost:3000. Health check: http://localhost:3000/health

## Image size

| Image | Disk usage | Content size |
|---|---|---|
| Baseline (`node:24`, single stage) | 1.65 GB | 413 MB |
| Final (Alpine, multi-stage) | 260 MB | 65 MB |

About 84% smaller.

## Design choices

- Multi-stage Alpine build with production dependencies only.
- Package files are copied first, so Docker can cache installed packages.
- The app runs as the non-root `node` user.
- npm is removed from the final image because the app does not need it at runtime.
- The app waits for PostgreSQL and Redis to be healthy.
- A named volume keeps database data.
- Production settings add restart policies, a read-only app filesystem and `no-new-privileges`.

## Security scan

Trivy 0.77.0 found no HIGH or CRITICAL vulnerabilities in the app image (30 December 2026).
The PostgreSQL and Redis images were not scanned.

## Screenshots

![Running services](screenshots/services.png)
![Web page](screenshots/web.png)
![Image sizes](screenshots/sizes.png)
![Trivy scan](screenshots/trivy.png)