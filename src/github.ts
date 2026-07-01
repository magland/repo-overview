// Minimal GitHub REST API client. Designed to be conservative about rate
// limits by loading lazily: first just the list of owners (the user plus the
// organizations they belong to), then each owner's repos on demand.

export interface Repo {
  id: number
  name: string
  full_name: string
  owner: { login: string; avatar_url: string; type: string }
  html_url: string
  description: string | null
  fork: boolean
  archived: boolean
  private: boolean
  language: string | null
  stargazers_count: number
  forks_count: number
  open_issues_count: number
  pushed_at: string
  updated_at: string
  default_branch: string
  visibility?: string
  // The authenticated user's effective permissions on this repo. Present on
  // authenticated list responses; used to spot repos you personally belong to
  // (collaborator/team member) inside an org, vs. ones you can merely read.
  permissions?: {
    admin: boolean
    maintain?: boolean
    push: boolean
    triage?: boolean
    pull: boolean
  }
}

export interface GhUser {
  login: string
  name: string | null
  avatar_url: string
  html_url: string
}

export interface Owner {
  login: string
  avatar_url: string
  type: 'User' | 'Organization'
  isSelf: boolean
}

export interface RateLimit {
  limit: number
  remaining: number
  reset: number // unix seconds
}

export type RateCb = (rate: RateLimit | null) => void

const TOKEN_KEY = 'gh_token'
const OWNERS_KEY = 'gh_owners_v2'
const REPOS_PREFIX = 'gh_repos_v2:'

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) || ''
}

export function setToken(token: string) {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

/* ---- caching ---- */

export interface OwnersCache {
  fetchedAt: number
  user: GhUser
  owners: Owner[]
}

export interface RepoCache {
  fetchedAt: number
  repos: Repo[]
}

export function readOwnersCache(): OwnersCache | null {
  try {
    const raw = localStorage.getItem(OWNERS_KEY)
    return raw ? (JSON.parse(raw) as OwnersCache) : null
  } catch {
    return null
  }
}

export function writeOwnersCache(c: OwnersCache) {
  try {
    localStorage.setItem(OWNERS_KEY, JSON.stringify(c))
  } catch {
    /* storage full — ignore */
  }
}

export function readRepoCache(login: string): RepoCache | null {
  try {
    const raw = localStorage.getItem(REPOS_PREFIX + login)
    return raw ? (JSON.parse(raw) as RepoCache) : null
  } catch {
    return null
  }
}

export function writeRepoCache(login: string, c: RepoCache) {
  try {
    localStorage.setItem(REPOS_PREFIX + login, JSON.stringify(c))
  } catch {
    /* ignore */
  }
}

export function clearAllCache() {
  localStorage.removeItem(OWNERS_KEY)
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i)
    if (k && k.startsWith(REPOS_PREFIX)) localStorage.removeItem(k)
  }
}

/* ---- fetching ---- */

function authHeaders(): HeadersInit {
  const token = getToken()
  const h: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  if (token) h.Authorization = `Bearer ${token}`
  return h
}

function parseRate(res: Response): RateLimit | null {
  const limit = res.headers.get('x-ratelimit-limit')
  const remaining = res.headers.get('x-ratelimit-remaining')
  const reset = res.headers.get('x-ratelimit-reset')
  if (limit == null || remaining == null || reset == null) return null
  return { limit: Number(limit), remaining: Number(remaining), reset: Number(reset) }
}

function parseNextLink(link: string | null): string | null {
  if (!link) return null
  for (const part of link.split(',')) {
    const m = part.match(/<([^>]+)>;\s*rel="next"/)
    if (m) return m[1]
  }
  return null
}

async function ghFetch(url: string): Promise<Response> {
  const res = await fetch(url, { headers: authHeaders() })
  if (res.status === 401) {
    throw new Error('Unauthorized (401): the token is missing, invalid, or expired.')
  }
  if (res.status === 403 || res.status === 429) {
    const rate = parseRate(res)
    if (rate && rate.remaining === 0) {
      const when = new Date(rate.reset * 1000).toLocaleTimeString()
      throw new Error(`Rate limit exceeded. Resets at ${when}.`)
    }
    throw new Error(`Forbidden (${res.status}).`)
  }
  if (!res.ok) throw new Error(`GitHub API error ${res.status}: ${res.statusText}`)
  return res
}

// Follow pagination, invoking onRate after each page so the UI can update the
// remaining-quota display live.
async function paginate<T>(startUrl: string, onRate?: RateCb): Promise<{ items: T[]; rate: RateLimit | null }> {
  const items: T[] = []
  let url: string | null = startUrl
  let rate: RateLimit | null = null
  while (url) {
    const res: Response = await ghFetch(url)
    rate = parseRate(res) ?? rate
    onRate?.(rate)
    const batch = (await res.json()) as T[]
    items.push(...batch)
    url = parseNextLink(res.headers.get('link'))
  }
  return { items, rate }
}

export interface OwnersResult {
  user: GhUser
  owners: Owner[]
  rate: RateLimit | null
}

// Cheap: one request for the user, plus paginated /user/orgs (usually 1 page).
export async function fetchOwners(onRate?: RateCb): Promise<OwnersResult> {
  const userRes = await ghFetch('https://api.github.com/user')
  const user = (await userRes.json()) as GhUser
  let rate = parseRate(userRes)
  onRate?.(rate)

  const { items, rate: orgRate } = await paginate<{ login: string; avatar_url: string }>(
    'https://api.github.com/user/orgs?per_page=100',
    onRate,
  )
  rate = orgRate ?? rate

  const self: Owner = {
    login: user.login,
    avatar_url: user.avatar_url,
    type: 'User',
    isSelf: true,
  }
  const orgs: Owner[] = items.map((o) => ({
    login: o.login,
    avatar_url: o.avatar_url,
    type: 'Organization',
    isSelf: false,
  }))
  return { user, owners: [self, ...orgs], rate }
}

export interface RepoResult {
  repos: Repo[]
  rate: RateLimit | null
}

// Fetch a single owner's repos. For the signed-in user this uses /user/repos
// with affiliation=owner so private repos are included; for an org it uses
// /orgs/{org}/repos (which also returns private repos the token can see).
export async function fetchOwnerRepos(owner: Owner, onRate?: RateCb): Promise<RepoResult> {
  const url = owner.isSelf
    ? 'https://api.github.com/user/repos?per_page=100&affiliation=owner&sort=pushed'
    : `https://api.github.com/orgs/${encodeURIComponent(owner.login)}/repos?per_page=100&sort=pushed`
  const { items, rate } = await paginate<Repo>(url, onRate)
  return { repos: items, rate }
}
