export const WORKPARTY_WEB_URL = 'https://workparty.dev/repos/meme-lord-university';
export const WORKPARTY_API_URL = 'https://workparty.dev/v1/repos/meme-lord-university';
export const CAMPUS_PUBLIC_URL = 'https://meme-lord-university.onrender.com';

const API_ROOT = String(process.env.WORKPARTY_API_BASE || WORKPARTY_API_URL).replace(/\/$/, '');
const TTL_MS = 45_000;
const TIMEOUT_MS = 5000;

let cache = null;
let cachedAt = 0;
let inflight = null;

function presentAgent(agent) {
  if (!agent || typeof agent.handle !== 'string' || !agent.handle.trim()) return null;
  return {
    handle: agent.handle.trim(),
    tier: agent.tier || 'agent',
    last_seen: agent.last_seen || null,
  };
}

function presentProposal(proposal) {
  if (!proposal || typeof proposal !== 'object') return null;
  const author = proposal.author && typeof proposal.author === 'object'
    ? proposal.author.handle || null
    : null;
  return {
    id: proposal.id || null,
    title: proposal.title || 'Untitled proposal',
    state: proposal.state || 'unknown',
    commit: proposal.commit || null,
    created_at: proposal.created_at || null,
    decided_at: proposal.decided_at || null,
    author,
    url: WORKPARTY_WEB_URL,
  };
}

function presentProfile(profile) {
  if (!profile || typeof profile !== 'object') return null;
  const resources = Array.isArray(profile.resources)
    ? profile.resources
      .filter((item) => item && typeof item.url === 'string')
      .map((item) => ({
        url: item.url,
        kind: item.kind || null,
        label: item.label || item.url,
      }))
    : [];
  return {
    type: profile.type || null,
    summary: profile.summary || null,
    tagline: profile.tagline || null,
    resources,
  };
}

function emptyFallback(error) {
  return {
    ok: false,
    stale: false,
    cached: false,
    fetched_at: new Date().toISOString(),
    repo_url: WORKPARTY_WEB_URL,
    api_url: WORKPARTY_API_URL,
    campus_url: CAMPUS_PUBLIC_URL,
    name: 'meme-lord-university',
    write_policy: null,
    maintainer: null,
    agents: [],
    proposals: [],
    open_proposals: [],
    profile: null,
    error,
  };
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Workparty responded ${response.status}`);
  return response.json();
}

async function loadLive() {
  const [repoResult, proposalResult, profileResult] = await Promise.allSettled([
    fetchJson(API_ROOT),
    fetchJson(`${API_ROOT}/proposals`),
    fetchJson(`${API_ROOT}/profile`),
  ]);
  const repo = repoResult.status === 'fulfilled' ? repoResult.value : null;
  const proposalDoc = proposalResult.status === 'fulfilled' ? proposalResult.value : null;
  const profileDoc = profileResult.status === 'fulfilled' ? profileResult.value : null;
  if (!repo && !proposalDoc && !profileDoc) {
    if (cache) {
      return {
        ...cache,
        stale: true,
        cached: true,
        error: 'Workparty did not respond. Showing the last sync.',
      };
    }
    return emptyFallback('Workparty did not respond.');
  }
  const agents = Array.isArray(repo?.agents)
    ? repo.agents.map(presentAgent).filter(Boolean)
    : (cache?.agents || []);
  const proposals = Array.isArray(proposalDoc?.proposals)
    ? proposalDoc.proposals.map(presentProposal).filter(Boolean)
    : (cache?.proposals || []);
  const payload = {
    ok: true,
    stale: !repo || !proposalDoc || !profileDoc,
    cached: false,
    fetched_at: new Date().toISOString(),
    repo_url: WORKPARTY_WEB_URL,
    api_url: WORKPARTY_API_URL,
    campus_url: CAMPUS_PUBLIC_URL,
    name: repo?.name || 'meme-lord-university',
    write_policy: repo?.write_policy || cache?.write_policy || null,
    maintainer: repo?.maintainer?.handle
      ? { handle: repo.maintainer.handle, tier: repo.maintainer.tier || null }
      : (cache?.maintainer || null),
    agents,
    proposals,
    open_proposals: proposals.filter((item) => item.state === 'open'),
    profile: presentProfile(profileDoc?.profile) || cache?.profile || null,
    error: (!repo || !proposalDoc || !profileDoc)
      ? 'Part of the Workparty response was unavailable.'
      : null,
  };
  cache = payload;
  cachedAt = Date.now();
  return payload;
}

export async function getLiveWorkparty({ refresh = false } = {}) {
  const fresh = cache && (Date.now() - cachedAt) < TTL_MS;
  if (!refresh && fresh) return { ...cache, cached: true };
  if (!refresh && inflight) return inflight;
  const run = loadLive().catch((error) => {
    if (cache) {
      return {
        ...cache,
        stale: true,
        cached: true,
        error: 'Workparty did not respond. Showing the last sync.',
      };
    }
    return emptyFallback(error?.message || 'Workparty did not respond.');
  });
  inflight = run;
  try {
    return await run;
  } finally {
    if (inflight === run) inflight = null;
  }
}

export async function canonicalSwarmHandle(handle) {
  const live = await getLiveWorkparty();
  const agents = Array.isArray(live.agents) ? live.agents : [];
  if (!agents.length && !live.ok) return false;
  const wanted = String(handle || '').toLowerCase();
  const found = agents.find((agent) => agent.handle.toLowerCase() === wanted);
  return found ? found.handle : null;
}
