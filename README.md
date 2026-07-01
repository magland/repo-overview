# Repo Overview

A compact, space-filling dashboard of every GitHub repository you can access —
your own account plus every organization you belong to. Built with Vite +
React + TypeScript.

## Features

- **One-request-per-page loading.** Uses the single `GET /user/repos`
  endpoint (`affiliation=owner,organization_member,collaborator`) so all repos
  come back in as few paginated requests as possible — friendly to GitHub's
  rate limits.
- **Rate-limit aware.** Reads `X-RateLimit-*` headers and shows remaining quota
  and reset time in the status bar; surfaces a clear message if you hit the
  limit.
- **Local caching.** Results are cached in `localStorage`, so the page loads
  instantly on refresh and only hits the API when you click **Refresh**.
- **Dense, filterable grid.** Fills all available space with small cards. Filter
  by text, owner/org, sort by recent push / name / stars / owner, and toggle
  forks, archived, and private repos.
- **Token stays local.** The personal access token is stored only in your
  browser's `localStorage` and sent only to `api.github.com`.

## Getting a token

Use a **classic** personal access token with the `repo` and `read:org` scopes:
[create one here](https://github.com/settings/tokens/new?scopes=repo,read:org&description=Repo%20Overview).

- `read:org` is **required** to list the organizations you belong to. Without
  it, `GET /user/orgs` returns only orgs whose membership you've made public, so
  you'll likely see just your own account.
- `repo` lets the dashboard see private repositories.
- If an org enforces SSO, authorize the token for that org (button next to the
  token in GitHub's settings).

Avoid **fine-grained** tokens for this app: each one is scoped to a single
account *or* organization, so it can't span multiple orgs.

Already have a classic token without `read:org`? You can edit its scopes in
GitHub settings without changing the token value, then click **Refresh owners**.

An authenticated token also raises the API limit from 60 to 5,000 requests/hour.

## Run

```bash
npm install
npm run dev
```

Then open the printed URL and paste your token.

## Build

```bash
npm run build
npm run preview
```
