import { useEffect, useMemo, useState } from 'react'
import {
  clearAllCache,
  fetchOwnerRepos,
  fetchOwners,
  getToken,
  readOwnersCache,
  readRepoCache,
  setToken,
  writeOwnersCache,
  writeRepoCache,
  type GhUser,
  type Owner,
  type RateLimit,
  type Repo,
} from './github'

type SortKey = 'pushed' | 'name' | 'stars'

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime()
  const s = Math.floor((Date.now() - then) / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d}d`
  const mo = Math.floor(d / 30)
  if (mo < 12) return `${mo}mo`
  return `${Math.floor(mo / 12)}y`
}

const LANG_COLORS: Record<string, string> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Python: '#3572A5',
  'C++': '#f34b7d',
  C: '#555555',
  'C#': '#178600',
  Java: '#b07219',
  Go: '#00ADD8',
  Rust: '#dea584',
  Ruby: '#701516',
  Shell: '#89e051',
  HTML: '#e34c26',
  CSS: '#563d7c',
  MATLAB: '#e16737',
  Fortran: '#4d41b1',
  Jupyter: '#DA5B0B',
  'Jupyter Notebook': '#DA5B0B',
  Vue: '#41b883',
  Svelte: '#ff3e00',
  Julia: '#a270ba',
  Dockerfile: '#384d54',
}

function langColor(lang: string | null): string {
  if (!lang) return '#8b949e'
  return LANG_COLORS[lang] || '#8b949e'
}

type Role = 'admin' | 'maintain' | 'write'

// Your role on a repo, if you have write access or higher. In an org this
// distinguishes repos you personally belong to (collaborator/team member) from
// ones you can only read via org membership. Returns null for read-only access.
function ownRole(r: Repo): Role | null {
  const p = r.permissions
  if (!p) return null
  if (p.admin) return 'admin'
  if (p.maintain) return 'maintain'
  if (p.push) return 'write'
  return null
}

export default function App() {
  const [token, setTokenState] = useState(getToken())
  const [tokenInput, setTokenInput] = useState('')

  const [user, setUser] = useState<GhUser | null>(null)
  const [owners, setOwners] = useState<Owner[]>([])
  const [ownersFetchedAt, setOwnersFetchedAt] = useState<number | null>(null)
  const [loadingOwners, setLoadingOwners] = useState(false)

  // Per-owner repo data, loaded lazily.
  const [reposByOwner, setReposByOwner] = useState<Record<string, Repo[]>>({})
  const [ownerFetchedAt, setOwnerFetchedAt] = useState<Record<string, number>>({})
  const [ownerLoading, setOwnerLoading] = useState<Set<string>>(new Set())
  const [ownerError, setOwnerError] = useState<Record<string, string>>({})

  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [rate, setRate] = useState<RateLimit | null>(null)

  const [query, setQuery] = useState('')
  const [ownerFilter, setOwnerFilter] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('pushed')
  const [showForks, setShowForks] = useState(true)
  const [showArchived, setShowArchived] = useState(true)
  const [showPrivate, setShowPrivate] = useState(true)
  const [mineOnly, setMineOnly] = useState(false)

  // Owners are collapsed by default; this set holds the expanded ones.
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  // Hydrate from cache, then refresh owners from the API — on page load.
  useEffect(() => {
    const oc = readOwnersCache()
    if (oc) {
      setUser(oc.user)
      setOwners(oc.owners)
      setOwnersFetchedAt(oc.fetchedAt)
      const repos: Record<string, Repo[]> = {}
      const at: Record<string, number> = {}
      for (const o of oc.owners) {
        const rc = readRepoCache(o.login)
        if (rc) {
          repos[o.login] = rc.repos
          at[o.login] = rc.fetchedAt
        }
      }
      setReposByOwner(repos)
      setOwnerFetchedAt(at)
    }
    if (getToken()) loadOwners()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function loadOwners() {
    if (!getToken()) {
      setError('Please enter a GitHub token first.')
      return
    }
    setLoadingOwners(true)
    setError('')
    setStatus('Loading owners…')
    try {
      const { user, owners, rate } = await fetchOwners((r) => r && setRate(r))
      setUser(user)
      setOwners(owners)
      setRate(rate)
      const now = Date.now()
      setOwnersFetchedAt(now)
      writeOwnersCache({ fetchedAt: now, user, owners })
      setStatus(`Found ${owners.length} owners. Expand one to load its repos.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStatus('')
    } finally {
      setLoadingOwners(false)
    }
  }

  async function loadOwnerRepos(owner: Owner, force = false) {
    if (ownerLoading.has(owner.login)) return
    if (!force && reposByOwner[owner.login] !== undefined) return
    setOwnerError((prev) => {
      const n = { ...prev }
      delete n[owner.login]
      return n
    })
    setOwnerLoading((prev) => new Set(prev).add(owner.login))
    try {
      const { repos, rate } = await fetchOwnerRepos(owner, (r) => r && setRate(r))
      if (rate) setRate(rate)
      const now = Date.now()
      setReposByOwner((prev) => ({ ...prev, [owner.login]: repos }))
      setOwnerFetchedAt((prev) => ({ ...prev, [owner.login]: now }))
      writeRepoCache(owner.login, { fetchedAt: now, repos })
    } catch (e) {
      setOwnerError((prev) => ({
        ...prev,
        [owner.login]: e instanceof Error ? e.message : String(e),
      }))
    } finally {
      setOwnerLoading((prev) => {
        const n = new Set(prev)
        n.delete(owner.login)
        return n
      })
    }
  }

  function saveToken() {
    const t = tokenInput.trim()
    setToken(t)
    setTokenState(t)
    setTokenInput('')
    loadOwners() // auto-load right after logging in
  }

  function signOut() {
    setToken('')
    setTokenState('')
    clearAllCache()
    setUser(null)
    setOwners([])
    setOwnersFetchedAt(null)
    setReposByOwner({})
    setOwnerFetchedAt({})
    setOwnerError({})
    setExpanded(new Set())
    setRate(null)
    setStatus('')
  }

  function toggleExpand(owner: Owner) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(owner.login)) next.delete(owner.login)
      else {
        next.add(owner.login)
        loadOwnerRepos(owner) // lazy-load on first expand
      }
      return next
    })
  }

  const visibleOwners = useMemo(
    () => (ownerFilter ? owners.filter((o) => o.login === ownerFilter) : owners),
    [owners, ownerFilter],
  )

  const allExpanded =
    visibleOwners.length > 0 && visibleOwners.every((o) => expanded.has(o.login))

  function toggleAll() {
    if (allExpanded) {
      setExpanded((prev) => {
        const next = new Set(prev)
        for (const o of visibleOwners) next.delete(o.login)
        return next
      })
    } else {
      setExpanded((prev) => {
        const next = new Set(prev)
        for (const o of visibleOwners) {
          next.add(o.login)
          loadOwnerRepos(o)
        }
        return next
      })
    }
  }

  function filterSort(list: Repo[], isSelf: boolean): Repo[] {
    const q = query.trim().toLowerCase()
    const out = list.filter((r) => {
      if (!showForks && r.fork) return false
      if (!showArchived && r.archived) return false
      if (!showPrivate && r.private) return false
      // "Mine only" keeps repos you belong to; everything in your own account
      // already counts as yours.
      if (mineOnly && !isSelf && !ownRole(r)) return false
      if (q) {
        const hay = `${r.name} ${r.description || ''} ${r.language || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    out.sort((a, b) => {
      switch (sortKey) {
        case 'name':
          return a.name.localeCompare(b.name)
        case 'stars':
          return b.stargazers_count - a.stargazers_count
        case 'pushed':
        default:
          return new Date(b.pushed_at).getTime() - new Date(a.pushed_at).getTime()
      }
    })
    return out
  }

  const loadedRepoCount = useMemo(
    () => Object.values(reposByOwner).reduce((n, r) => n + r.length, 0),
    [reposByOwner],
  )
  const loadedOwnerCount = Object.keys(reposByOwner).length

  const resetTime = rate ? new Date(rate.reset * 1000).toLocaleTimeString() : ''

  if (!token) {
    return (
      <div className="gate">
        <div className="gate-box">
          <h1>Repo Overview</h1>
          <p>
            A compact dashboard of every repo you can access on GitHub — your
            own account plus every organization you belong to. Repos load lazily,
            one owner at a time, to stay well under GitHub's API rate limits.
          </p>
          <p className="muted">
            Enter a GitHub{' '}
            <a
              href="https://github.com/settings/tokens/new?scopes=repo,read:org&description=Repo%20Overview"
              target="_blank"
              rel="noreferrer"
            >
              classic personal access token
            </a>{' '}
            with the <code>repo</code> and <code>read:org</code> scopes.{' '}
            <strong>read:org is required</strong> to list the organizations you
            belong to (otherwise only orgs with public membership appear). It is
            stored only in this browser's localStorage and sent only to
            api.github.com.
          </p>
          <p className="muted small">
            Avoid <em>fine-grained</em> tokens here — each one is scoped to a
            single account or organization, so it can't show multiple orgs.
          </p>
          <div className="gate-input">
            <input
              type="password"
              placeholder="ghp_… or github_pat_…"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && saveToken()}
              autoFocus
            />
            <button onClick={saveToken} disabled={!tokenInput.trim()}>
              Save token
            </button>
          </div>
          <p className="muted small">
            Without a token, GitHub's API allows only 60 requests/hour and cannot
            see private or org repos. An authenticated token gives 5,000
            requests/hour.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          {user && <img className="avatar" src={user.avatar_url} alt="" width={22} height={22} />}
          <strong>Repo Overview</strong>
          {user && <span className="muted">@{user.login}</span>}
        </div>

        <input
          className="search"
          type="search"
          placeholder="Filter loaded repos by name, description, language…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)}>
          <option value="">All owners ({owners.length})</option>
          {owners.map((o) => (
            <option key={o.login} value={o.login}>
              {o.login}
              {reposByOwner[o.login] ? ` (${reposByOwner[o.login].length})` : ''}
            </option>
          ))}
        </select>

        <select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)}>
          <option value="pushed">Recently pushed</option>
          <option value="name">Name</option>
          <option value="stars">Stars</option>
        </select>

        <label className="chk" title="Show forks">
          <input type="checkbox" checked={showForks} onChange={(e) => setShowForks(e.target.checked)} /> forks
        </label>
        <label className="chk" title="Show archived">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> archived
        </label>
        <label className="chk" title="Show private">
          <input type="checkbox" checked={showPrivate} onChange={(e) => setShowPrivate(e.target.checked)} /> private
        </label>
        <label className="chk mine-chk" title="In orgs, show only repos you belong to (write access or higher)">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> mine only
        </label>

        <button className="ghost" onClick={signOut} title="Remove token and cached data">
          Sign out
        </button>
      </header>

      <div className="statusbar">
        <span>
          {owners.length} owner{owners.length === 1 ? '' : 's'}
        </span>
        <span className="muted">
          · {loadedRepoCount} repos loaded from {loadedOwnerCount}
        </span>
        {owners.length > 0 && (
          <button className="linkbtn" onClick={toggleAll}>
            {allExpanded ? 'collapse all' : 'expand all'}
          </button>
        )}
        {ownersFetchedAt && (
          <span className="muted">· owners updated {timeAgo(new Date(ownersFetchedAt).toISOString())} ago</span>
        )}
        {rate && (
          <span className={'muted rate' + (rate.remaining < 100 ? ' low' : '')} title={`Resets at ${resetTime}`}>
            · API {rate.remaining}/{rate.limit}
          </span>
        )}
        {status && <span className="muted">· {status}</span>}
        {error && <span className="err">· {error}</span>}
      </div>

      {loadingOwners && owners.length === 0 && (
        <div className="empty">
          <p>Loading your account and organizations…</p>
        </div>
      )}
      {!loadingOwners && owners.length === 0 && (
        <div className="empty">
          <p>No owners found.{error ? '' : ' Check your token in the status bar above.'}</p>
        </div>
      )}

      {ownersFetchedAt && owners.length === 1 && owners[0]?.isSelf && (
        <div className="hint">
          Only your own account showed up — no organizations were returned. This
          usually means the token lacks the <code>read:org</code> scope, or it's
          a <em>fine-grained</em> token (which is limited to a single owner). Use
          a{' '}
          <a
            href="https://github.com/settings/tokens/new?scopes=repo,read:org&description=Repo%20Overview"
            target="_blank"
            rel="noreferrer"
          >
            classic token with <code>repo</code> + <code>read:org</code>
          </a>{' '}
          and sign in again. If your org uses SSO, also authorize the token for
          that org.
        </div>
      )}

      <main className="groups">
        {visibleOwners.map((o) => {
          const isOpen = expanded.has(o.login)
          const isLoading = ownerLoading.has(o.login)
          const err = ownerError[o.login]
          const loaded = reposByOwner[o.login]
          const visible = loaded ? filterSort(loaded, o.isSelf) : []
          const mineCount = !o.isSelf && loaded ? loaded.filter((r) => ownRole(r)).length : 0
          return (
            <section key={o.login} className="group">
              <div className="group-head" onClick={() => toggleExpand(o)}>
                <span className={'caret' + (isOpen ? ' open' : '')}>▸</span>
                <img className="avatar sq" src={o.avatar_url} alt="" width={20} height={20} />
                <a
                  className="group-name"
                  href={`https://github.com/${o.login}`}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                >
                  {o.login}
                </a>
                <span className="group-kind">{o.isSelf ? 'you' : o.type === 'Organization' ? 'org' : 'user'}</span>
                <span className="group-right">
                  {mineCount > 0 && (
                    <span className="group-mine" title="Repos you belong to (write access or higher)">
                      {mineCount} yours
                    </span>
                  )}
                  {isLoading && <span className="group-note">loading…</span>}
                  {err && <span className="group-note err">error</span>}
                  {loaded && !isLoading && (
                    <button
                      className="linkbtn refresh"
                      title="Reload this owner's repos"
                      onClick={(e) => {
                        e.stopPropagation()
                        loadOwnerRepos(o, true)
                      }}
                    >
                      ↻
                    </button>
                  )}
                  <span
                    className="group-count"
                    title={
                      ownerFetchedAt[o.login]
                        ? `Loaded ${timeAgo(new Date(ownerFetchedAt[o.login]).toISOString())} ago`
                        : 'Not loaded yet'
                    }
                  >
                    {loaded ? loaded.length : '—'}
                  </span>
                </span>
              </div>

              {isOpen && (
                <>
                  {isLoading && <div className="grid-msg">Loading repos…</div>}
                  {err && (
                    <div className="grid-msg err">
                      {err}{' '}
                      <button
                        className="linkbtn"
                        onClick={() => loadOwnerRepos(o, true)}
                      >
                        retry
                      </button>
                    </div>
                  )}
                  {loaded && !isLoading && visible.length === 0 && (
                    <div className="grid-msg muted">
                      {loaded.length === 0 ? 'No repos.' : 'No repos match the current filters.'}
                    </div>
                  )}
                  {loaded && visible.length > 0 && (
                    <div className="grid">
                      {visible.map((r) => {
                        const role = o.isSelf ? null : ownRole(r)
                        const dim = !o.isSelf && !role
                        return (
                        <a
                          key={r.id}
                          className={'card' + (dim ? ' dim' : '')}
                          href={r.html_url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <div className="card-top">
                            <span className="name">{r.name}</span>
                            <span className="badges">
                              {role && (
                                <span className="badge mine" title={`You have ${role} access`}>
                                  {role}
                                </span>
                              )}
                              {r.private && <span className="badge priv">private</span>}
                              {r.fork && <span className="badge">fork</span>}
                              {r.archived && <span className="badge arch">archived</span>}
                            </span>
                          </div>
                          {r.description && <div className="desc">{r.description}</div>}
                          <div className="card-meta">
                            {r.language && (
                              <span className="lang">
                                <span className="dot" style={{ background: langColor(r.language) }} />
                                {r.language}
                              </span>
                            )}
                            {r.stargazers_count > 0 && <span title="Stars">★ {r.stargazers_count}</span>}
                            {r.forks_count > 0 && <span title="Forks">⑂ {r.forks_count}</span>}
                            {r.open_issues_count > 0 && <span title="Open issues">◍ {r.open_issues_count}</span>}
                            <span className="pushed" title={new Date(r.pushed_at).toLocaleString()}>
                              {timeAgo(r.pushed_at)}
                            </span>
                          </div>
                        </a>
                        )
                      })}
                    </div>
                  )}
                </>
              )}
            </section>
          )
        })}
      </main>
    </div>
  )
}
