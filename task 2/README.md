# DevOps Internship — Task 2: CI/CD Pipeline

This folder contains the Node.js (Express + PostgreSQL + Redis) app for Task 2, along with ESLint, `node --test` unit tests, and the Docker configuration used by the GitHub Actions pipeline at `.github/workflows/ci-cd.yml`.

## Pipeline Overview

The workflow runs automatically on **pull requests** and **pushes** to the `main` branch. All third-party actions are pinned to verified full commit SHAs, and every job uses least-privilege `permissions` (defaulting to `permissions: {}` at the top of the workflow).

### What Each Job Does

1. **`quality` (Parallel Matrix: `Lint (ESLint)` & `Unit Tests (node --test)`)**
   - Runs inside `"task 2"` on Node.js 24 with npm caching.
   - Runs `npm ci`, then executes `npm run lint` (`eslint .`) and `npm test` (`node --test`) in parallel.
   - Permissions: `contents: read`.

2. **`gitleaks` (Secret Scan)**
   - Checks out the full Git history (`fetch-depth: 0`) and scans commits for leaked secrets using Gitleaks.
   - Runs with `GITLEAKS_ENABLE_COMMENTS: "false"` so it does not require write access to pull requests.
   - Permissions: `contents: read`, `pull-requests: read`.

3. **`codeql` (SAST)**
   - Runs GitHub CodeQL static analysis for `javascript-typescript` to catch security issues in source code.
   - Permissions: `actions: read`, `contents: read`, `security-events: write` (to upload SARIF results).

4. **`build-and-scan` (Docker Build & Trivy Scan)**
   - Reads the semantic version from `task 2/package.json` (currently `1.0.0`) and builds the production Docker image using `"task 2"` as the build context and `"task 2/Dockerfile"`.
   - Adds the `org.opencontainers.image.source` label linking the image back to the repository.
   - Scans the locally built image with a safe pinned Trivy release (`v0.77.0`, avoiding the compromised March 2026 releases) and fails the job on any `HIGH` or `CRITICAL` vulnerability.
   - **On pushes to `main` only**, saves the exact scanned image as a tarball and uploads it as a short-lived workflow artifact (`scanned-image`). Pull requests never log in to GHCR or upload/push images.
   - Permissions: `contents: read`.

5. **`publish` (Push Image to GHCR)**
   - Runs **only** on `push` to `main` and **only** after `quality`, `gitleaks`, `codeql`, and `build-and-scan` all pass.
   - Downloads the `scanned-image` artifact, logs in to `ghcr.io` with `GITHUB_TOKEN`, loads the exact image that Trivy scanned, tags it, and pushes it to GHCR.
   - Permissions: `packages: write` (the only job granted package write access).

6. **`notify` (Discord Notification)**
   - Runs after all upstream jobs (`if: always()`), reporting **SUCCEEDED** or **FAILED** along with each job's status to Discord.
   - If the `DISCORD_WEBHOOK` secret is missing (for example on fork PRs or before setup), the job logs a skip message and exits cleanly (`0`) without failing the workflow.
   - Permissions: `{}`.

---

## Container Image & Tags

- **Image name:** `ghcr.io/ayushchavan0402-cmyk/devops-internship-task-2`
- **Tags pushed on `main`:**
  - Commit SHA: `ghcr.io/ayushchavan0402-cmyk/devops-internship-task-2:<full-git-sha>`
  - Semantic version (from `task 2/package.json`): `ghcr.io/ayushchavan0402-cmyk/devops-internship-task-2:1.0.0`

---

## Required GitHub Secret

To enable Discord notifications:

1. In your GitHub repository, open **Settings → Secrets and variables → Actions**.
2. Click **New repository secret**.
3. Set the Name to `DISCORD_WEBHOOK` and paste your Discord channel webhook URL as the value.

Never commit or print the webhook URL in code, logs, or documentation.

---

## Running Lint & Unit Tests Locally

From inside the `task 2` directory:

```bash
npm ci
npm run lint
npm test
```

- `npm run lint` runs ESLint (`eslint .`) using `eslint.config.js`.
- `npm test` runs Node's built-in test runner (`node --test`) against `test/server.test.js` using mocked PostgreSQL and Redis clients (no live databases required).
- `npm start` (`node server.js`) still starts the full Express server and connects to PostgreSQL and Redis normally.

---

## Local Container Verification Results (Step 3)

The stack was tested locally with both Compose files (`docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait`):

- **`docker compose ps`:** All 3 services (`task2-app-1`, `task2-cache-1`, `task2-db-1`) reached `Up ... (healthy)` status.
- **`GET /health`:** Returned HTTP `200` with `{"status":"ok","postgres":"up","redis":"up"}`.
- **Note round-trip:** `POST /api/notes` returned HTTP `201` saving `"Step 3 verification note"`, and `GET /api/data` returned HTTP `200` with `visits: 1` and the saved note.
- **Production image contents:** Verified `/app` contains only production `node_modules`, `package.json`, `package-lock.json`, `server.js`, and `public` (no `eslint`, `@eslint`, `eslint.config.js`, or `test`).
- **Local Trivy scan (`aquasec/trivy:0.77.0`):** Scanned `task2-app:latest` with `--severity HIGH,CRITICAL --exit-code 1` and exited `0` with `0` HIGH or CRITICAL vulnerabilities across Alpine and all production Node packages.

> **Note on GitHub Actions status & 3-minute target:** The workflow in `.github/workflows/ci-cd.yml` has not been pushed or executed on GitHub Actions yet. Passing status on GitHub and whether the full run completes under the 3-minute target still need to be confirmed from the live GitHub Actions run after pushing.

## GitHub Actions result

The first run on 31 December 2026 passed all jobs in 2m 20s.

![Pipeline](screenshots/pipeline.png)

![Discord alert](screenshots/discord.png)
