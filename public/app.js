// GitRadar — client controller

const API_BASE = '/api';

// State
let analyzedProfiles = [];
let activeProfile = null;
let activeDetail = null;              // full payload of the active profile
let selectedForComparison = [];
let languageChartInstance = null;
let compareRadarInstance = null;
let activeSynergyUsers = [];
let myUsername = null;
let myAvatar = null;
let profileCache = {};                // username -> { data, timestamp }
let ossCache = {};                    // cacheKey -> data

const DEFAULT_OSS_PARAMS = {
  mergedOnly: true,
  excludeSelf: true,
  requireLicense: false,
  minStars: 10,
  minPrs: 1,
  days: 0
};
let ossParams = loadOssParams();

// Leaderboard state
let lbSort = 'developer_score';
let lbSortDir = 'desc';
let lbFilter = 'all';

// Palette (kept in sync with style.css)
const PALETTE = {
  amber: '#FFB85C', peri: '#7CA0FF', magenta: '#E86AA6', teal: '#43C59E',
  text: '#ECEAF6', text2: '#A9A4C7', text3: '#6D6895', line: '#2A2748', bg2: '#0E0D20'
};
const LANG_COLORS = ['#FFB85C', '#7CA0FF', '#43C59E', '#E86AA6', '#5FD3E0', '#A78BFA', '#F4A4C0', '#6EA8FF'];

// DOM
const searchForm = document.getElementById('search-form');
const usernameInput = document.getElementById('username-input');
const loadingSpinner = document.getElementById('loading');
const errorBanner = document.getElementById('error-message');
const errorText = document.getElementById('error-text');

const profilesGrid = document.getElementById('profiles-grid');
const compareBtn = document.getElementById('compare-btn');
const compareCountSpan = document.getElementById('compare-count');

const detailPlaceholder = document.getElementById('detail-placeholder');
const detailContent = document.getElementById('detail-content');
const detailAvatar = document.getElementById('detail-avatar');
const detailFullname = document.getElementById('detail-fullname');
const detailUsername = document.getElementById('detail-username');
const detailBio = document.getElementById('detail-bio');
const detailGrade = document.getElementById('detail-grade');
const scoreRing = document.getElementById('score-ring');

const statRepos = document.getElementById('stat-repos');
const statFollowers = document.getElementById('stat-followers');
const statFollowing = document.getElementById('stat-following');
const statScore = document.getElementById('stat-score');
const statGradeBand = document.getElementById('stat-grade-band');

const languagesLegend = document.getElementById('languages-legend');
const reposContainer = document.getElementById('repos-container');

const scorecardTitle = document.getElementById('scorecard-title');
const scorecardDescription = document.getElementById('scorecard-description');
const scoreFollowers = document.getElementById('score-followers');
const scoreStars = document.getElementById('score-stars');
const scoreForks = document.getElementById('score-forks');
const scoreCompleteness = document.getElementById('score-completeness');

const comparisonModal = document.getElementById('comparison-modal');
const closeModalBtn = document.getElementById('close-modal');
const compareCol1 = document.getElementById('compare-col-1');
const compareCol2 = document.getElementById('compare-col-2');
const compareLegend = document.getElementById('compare-legend');
const compareVerdict = document.getElementById('compare-verdict');

// ---------------------------------------------------------------- utilities
function fmt(n) {
  if (n == null || isNaN(n)) return '0';
  if (n >= 1000) return Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  return String(n);
}
function gradeClass(g) { return 'tag-' + String(g).toLowerCase().replace('+', 'p'); }
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function loadOssParams() {
  try {
    const raw = localStorage.getItem('gitradar_oss_params');
    return raw ? Object.assign({}, DEFAULT_OSS_PARAMS, JSON.parse(raw)) : Object.assign({}, DEFAULT_OSS_PARAMS);
  } catch { return Object.assign({}, DEFAULT_OSS_PARAMS); }
}
function saveOssParams() {
  try { localStorage.setItem('gitradar_oss_params', JSON.stringify(ossParams)); } catch {}
}
function completenessPoints(p) {
  return (p.location ? 10 : 0) + (p.bio ? 10 : 0) + (p.company ? 20 : 0) + (p.blog ? 10 : 0);
}

// ---------------------------------------------------------------- init
document.addEventListener('DOMContentLoaded', () => {
  initAuth().then(fetchProfiles);
  setupTabs();
  setupOssControls();

  searchForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const u = usernameInput.value.trim();
    if (u) await analyzeProfile(u);
  });

  document.getElementById('sample-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip) { usernameInput.value = chip.dataset.user; analyzeProfile(chip.dataset.user); }
  });

  // Leaderboard filter chips
  document.getElementById('lb-filters').addEventListener('click', (e) => {
    const chip = e.target.closest('.lb-chip');
    if (!chip) return;
    document.querySelectorAll('.lb-chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    lbFilter = chip.dataset.grade;
    renderLeaderboard();
  });

  // Leaderboard sortable headers
  document.querySelectorAll('.lb-sortable').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (lbSort === key) lbSortDir = lbSortDir === 'desc' ? 'asc' : 'desc';
      else { lbSort = key; lbSortDir = 'desc'; }
      renderLeaderboard();
    });
  });

  closeModalBtn.addEventListener('click', () => comparisonModal.classList.add('hidden'));
  comparisonModal.addEventListener('click', (e) => { if (e.target === comparisonModal) comparisonModal.classList.add('hidden'); });
  compareBtn.addEventListener('click', showComparisonModal);

  const compareMeBtn = document.getElementById('compare-me-btn');
  compareMeBtn.addEventListener('click', async () => {
    if (activeProfile && myUsername) {
      if (!analyzedProfiles.find(p => p.username === myUsername)) {
        const lt = document.querySelector('.loading-text');
        const orig = lt ? lt.textContent : '';
        if (lt) lt.textContent = 'Analyzing your profile to compute synergies…';
        try { await analyzeProfile(myUsername); } finally { if (lt) lt.textContent = orig; }
      }
      selectedForComparison = [myUsername, activeProfile.username];
      showComparisonModal();
    }
  });

  const authModal = document.getElementById('auth-modal');
  document.getElementById('login-btn').addEventListener('click', () => authModal.classList.remove('hidden'));
  document.getElementById('close-auth-modal').addEventListener('click', () => authModal.classList.add('hidden'));
  authModal.addEventListener('click', (e) => { if (e.target === authModal) authModal.classList.add('hidden'); });
  document.getElementById('logout-btn').addEventListener('click', () => { localStorage.removeItem('gitradar_github_token'); window.location.reload(); });
  document.getElementById('oauth-login-btn').addEventListener('click', () => {
    const clientId = 'Ov23liMMOsUbI0gCM4pO';
    window.location.href = `https://github.com/login/oauth/authorize?client_id=${clientId}&scope=read:user`;
  });
  document.getElementById('pat-login-btn').addEventListener('click', () => {
    const token = document.getElementById('pat-input').value.trim();
    if (token) { localStorage.setItem('gitradar_github_token', token); window.location.reload(); }
  });
});

function setupTabs() {
  document.querySelectorAll('.tab-btn').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      const paneId = tab.getAttribute('data-tab');
      document.getElementById(paneId).classList.add('active');
      if (paneId === 'social-tab' && activeProfile) {
        setTimeout(() => renderSocialGraph(activeProfile.username, activeSynergyUsers), 50);
      }
      if (paneId === 'oss-tab' && activeProfile) {
        checkOssContributions(activeProfile.username);
      }
    });
  });
}

// ---------------------------------------------------------------- API
async function fetchProfiles() {
  try {
    const res = await fetch(`${API_BASE}/profiles`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error('Failed to fetch profiles');
    analyzedProfiles = await res.json();
    renderProfilesGrid();
    renderLeaderboard();
  } catch (err) { console.error('Error fetching profiles:', err); }
}

async function analyzeProfile(username) {
  hideError(); showLoading();
  const key = username.toLowerCase();
  delete profileCache[key];
  try {
    const res = await fetch(`${API_BASE}/analyze/${username}`, { method: 'POST', headers: getAuthHeaders() });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to analyze profile');
    usernameInput.value = '';
    profileCache[key] = { data, timestamp: Date.now() };
    await fetchProfiles();
    displayDetails(data);
  } catch (err) { showError(err.message); }
  finally { hideLoading(); }
}

async function selectProfile(username) {
  const key = username.toLowerCase();
  const cached = profileCache[key];
  if (cached && (Date.now() - cached.timestamp < 900000)) {
    displayDetails(cached.data); highlightActiveCard(username); return;
  }
  const card = document.getElementById('detail-card');
  card.classList.add('loading-fade');
  try {
    const res = await fetch(`${API_BASE}/profiles/${username}`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error('Profile details fetch failed');
    const data = await res.json();
    profileCache[key] = { data, timestamp: Date.now() };
    displayDetails(data); highlightActiveCard(username);
  } catch (err) { console.error('Error selecting profile:', err); }
  finally { card.classList.remove('loading-fade'); }
}

function highlightActiveCard(username) {
  document.querySelectorAll('.profile-item-card').forEach(c => {
    c.classList.toggle('active', c.dataset.username === username);
  });
  document.querySelectorAll('.lb-table tbody tr').forEach(r => {
    r.classList.toggle('active', r.dataset.username === username);
  });
}

async function deleteProfile(username, e) {
  e.stopPropagation();
  if (!confirm(`Remove the stored analysis for "${username}"?`)) return;
  delete profileCache[username.toLowerCase()];
  try {
    const res = await fetch(`${API_BASE}/profiles/${username}`, { method: 'DELETE', headers: getAuthHeaders() });
    if (!res.ok) throw new Error('Deletion failed');
    selectedForComparison = selectedForComparison.filter(u => u !== username);
    updateCompareButton();
    await fetchProfiles();
    if (activeProfile && activeProfile.username === username) {
      activeProfile = null; activeDetail = null;
      detailContent.classList.add('hidden');
      detailPlaceholder.classList.remove('hidden');
    }
  } catch (err) { alert(err.message); }
}

// ---------------------------------------------------------------- render list
function renderProfilesGrid() {
  if (analyzedProfiles.length === 0) {
    profilesGrid.innerHTML = `<div class="no-data"><i class="fa-solid fa-satellite-dish"></i><p>No profiles tracked yet. Analyze a developer to begin.</p></div>`;
    return;
  }
  profilesGrid.innerHTML = '';
  analyzedProfiles.forEach(p => {
    const checked = selectedForComparison.includes(p.username);
    const card = document.createElement('div');
    card.className = 'profile-item-card' + (activeProfile && activeProfile.username === p.username ? ' active' : '');
    card.dataset.username = p.username;
    card.addEventListener('click', () => selectProfile(p.username));
    card.innerHTML = `
      <input type="checkbox" class="compare-checkbox" ${checked ? 'checked' : ''} aria-label="Select ${p.username} to compare">
      <img src="${p.avatar_url}" alt="" class="profile-avatar-mini">
      <div class="profile-info-mini">
        <h4>${p.name || p.username}</h4>
        <p>@${p.username}</p>
      </div>
      <div class="profile-meta-right">
        <span class="grade-tag ${gradeClass(p.developer_grade)}">${p.developer_grade}</span>
        <button class="delete-profile-btn" title="Remove" aria-label="Remove ${p.username}"><i class="fa-solid fa-xmark"></i></button>
      </div>`;
    const cb = card.querySelector('.compare-checkbox');
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', (e) => toggleForComparison(p.username, e.target.checked));
    card.querySelector('.delete-profile-btn').addEventListener('click', (e) => deleteProfile(p.username, e));
    profilesGrid.appendChild(card);
  });
}

function toggleForComparison(username, checked) {
  if (checked) {
    if (selectedForComparison.length >= 2) { alert('Pick up to two profiles to compare.'); renderProfilesGrid(); return; }
    selectedForComparison.push(username);
  } else {
    selectedForComparison = selectedForComparison.filter(u => u !== username);
  }
  updateCompareButton();
}

function updateCompareButton() {
  compareCountSpan.textContent = selectedForComparison.length;
  compareBtn.classList.toggle('hidden', selectedForComparison.length === 0);
}

// ---------------------------------------------------------------- leaderboard
function renderLeaderboard() {
  const section = document.getElementById('leaderboard-section');
  const body = document.getElementById('leaderboard-body');
  if (!section || !body) return;

  if (analyzedProfiles.length === 0) { section.classList.add('hidden'); return; }
  section.classList.remove('hidden');

  // Reflect sort state on headers
  document.querySelectorAll('.lb-sortable').forEach(th => {
    const active = th.dataset.sort === lbSort;
    th.classList.toggle('sorted', active);
    const icon = th.querySelector('i');
    if (icon) icon.className = 'fa-solid ' + (active ? (lbSortDir === 'desc' ? 'fa-sort-down' : 'fa-sort-up') : 'fa-sort');
  });

  let rows = analyzedProfiles.slice();
  if (lbFilter !== 'all') rows = rows.filter(p => p.developer_grade === lbFilter);
  rows.sort((a, b) => {
    const d = (b[lbSort] || 0) - (a[lbSort] || 0);
    return lbSortDir === 'desc' ? d : -d;
  });

  const maxScore = Math.max(1, ...analyzedProfiles.map(p => p.developer_score || 0));

  body.innerHTML = '';
  if (rows.length === 0) {
    body.innerHTML = `<tr><td colspan="6" class="no-data" style="padding:1.5rem;">No profiles with grade ${lbFilter}.</td></tr>`;
    return;
  }

  rows.forEach((p, i) => {
    const rank = i + 1;
    const pct = Math.round(((p.developer_score || 0) / maxScore) * 100);
    const tr = document.createElement('tr');
    tr.dataset.username = p.username;
    if (activeProfile && activeProfile.username === p.username) tr.classList.add('active');
    tr.addEventListener('click', () => {
      selectProfile(p.username);
      document.getElementById('detail-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    tr.innerHTML = `
      <td class="lb-rank"><span class="lb-rank-badge ${rank <= 3 ? 'top' + rank : ''}">${rank}</span></td>
      <td>
        <div class="lb-dev-cell">
          <img src="${p.avatar_url}" alt="">
          <div><div class="lb-dev-name">${p.name || p.username}</div><div class="lb-dev-user">@${p.username}</div></div>
        </div>
      </td>
      <td><span class="grade-tag ${gradeClass(p.developer_grade)}">${p.developer_grade}</span></td>
      <td>
        <div class="lb-score-cell">
          <span class="lb-score-bar"><span style="width:${pct}%"></span></span>
          <span class="lb-score-val">${fmt(p.developer_score)}</span>
        </div>
      </td>
      <td class="lb-secondary lb-num">${fmt(p.followers)}</td>
      <td class="lb-secondary lb-num">${fmt(p.public_repos)}</td>`;
    body.appendChild(tr);
  });
}

// ---------------------------------------------------------------- detail
function displayDetails(data) {
  const p = data.profile;
  if (activeProfile && activeProfile.username === p.username && activeDetail) return;
  activeProfile = p;
  activeDetail = data;

  detailPlaceholder.classList.add('hidden');
  detailContent.classList.remove('hidden');

  const compareMeBtn = document.getElementById('compare-me-btn');
  compareMeBtn.classList.toggle('hidden', !(myUsername && myUsername !== p.username));

  detailAvatar.src = p.avatar_url;
  detailFullname.textContent = p.name || p.username;
  detailUsername.textContent = `@${p.username}`;
  detailBio.textContent = p.bio || 'No bio available.';

  detailGrade.textContent = p.developer_grade;
  detailGrade.className = 'grade-badge ' + gradeClass(p.developer_grade);
  statGradeBand.textContent = p.developer_grade;
  statGradeBand.className = 'stat-num ' + gradeClass(p.developer_grade);

  statRepos.textContent = fmt(p.public_repos);
  statFollowers.textContent = fmt(p.followers);
  statFollowing.textContent = fmt(p.following);
  statScore.textContent = fmt(p.developer_score);

  const pct = Math.min(100, Math.round((p.developer_score / 1000) * 100));
  scoreRing.style.setProperty('--pct', pct);

  renderHeatmap(p);
  renderLanguages(data.languages);
  renderRepositories(data.top_repositories);
  renderScorecardDetails(p, data.top_repositories);

  activeSynergyUsers = data.synergy_users || [];
  renderSynergyUsersList(activeSynergyUsers);
  highlightActiveCard(p.username);

  const activeTab = document.querySelector('.tab-btn.active');
  if (activeTab && activeTab.getAttribute('data-tab') === 'social-tab') {
    setTimeout(() => renderSocialGraph(p.username, activeSynergyUsers), 50);
  }
  const ossBadge = document.getElementById('oss-tab-badge');
  if (ossBadge) { ossBadge.classList.add('hidden'); ossBadge.textContent = ''; }
  if (activeTab && activeTab.getAttribute('data-tab') === 'oss-tab') {
    checkOssContributions(p.username);
  } else {
    const banner = document.getElementById('oss-status-banner');
    const list = document.getElementById('oss-contributions-list');
    if (banner) { banner.className = 'oss-status-banner'; banner.innerHTML = '<span class="oss-status-text">Open this tab to scan external open-source pull requests.</span>'; }
    if (list) list.innerHTML = '';
  }
}

function renderHeatmap(p) {
  const c = document.getElementById('contribution-heatmap');
  if (!c) return;
  c.innerHTML = `<img src="https://ghchart.rshah.org/ffb85c/${encodeURIComponent(p.username)}" alt="${p.username} contribution activity"
    onerror="this.parentElement.innerHTML='<p class=&quot;heatmap-fallback&quot;>Contribution activity unavailable right now.</p>'">`;
}

function renderLanguages(languages) {
  languagesLegend.innerHTML = '';
  if (!languages || languages.length === 0) {
    languagesLegend.innerHTML = '<p class="no-data">No language data available.</p>';
    if (languageChartInstance) { languageChartInstance.destroy(); languageChartInstance = null; }
    return;
  }
  const labels = [], values = [], colors = [];
  languages.forEach((l, i) => {
    const color = LANG_COLORS[i % LANG_COLORS.length];
    labels.push(l.language); values.push(l.percentage); colors.push(color);
    const item = document.createElement('div');
    item.className = 'lang-item-row';
    item.innerHTML = `<div class="lang-name-box"><span class="lang-color-indicator" style="background:${color}"></span><span>${l.language}</span></div><span class="lang-percent">${l.percentage}%</span>`;
    languagesLegend.appendChild(item);
  });
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('languageChart').getContext('2d');
  if (languageChartInstance) languageChartInstance.destroy();
  languageChartInstance = new Chart(ctx, {
    type: 'doughnut',
    data: { labels, datasets: [{ data: values, backgroundColor: colors, borderColor: PALETTE.bg2, borderWidth: 2 }] },
    options: { plugins: { legend: { display: false } }, cutout: '68%', responsive: true, maintainAspectRatio: false }
  });
}

function renderRepositories(repos) {
  reposContainer.innerHTML = '';
  if (!repos || repos.length === 0) { reposContainer.innerHTML = '<p class="no-data">No repository data available.</p>'; return; }
  repos.forEach(r => {
    const row = document.createElement('div');
    row.className = 'repo-item-row';
    row.innerHTML = `
      <a href="${r.html_url}" target="_blank" rel="noopener" class="repo-name-link"><i class="fa-solid fa-book-bookmark"></i><span>${r.repo_name || r.name}</span></a>
      <div class="repo-tags">
        <span class="repo-lang-bubble">${r.language || 'Unknown'}</span>
        <span><i class="fa-solid fa-star"></i> ${fmt(r.stars)}</span>
        <span><i class="fa-solid fa-code-branch"></i> ${fmt(r.forks)}</span>
      </div>`;
    reposContainer.appendChild(row);
  });
}

function renderScorecardDetails(p, repos) {
  const sumStars = repos.reduce((a, b) => a + (b.stars || 0), 0);
  const sumForks = repos.reduce((a, b) => a + (b.forks || 0), 0);
  scoreFollowers.textContent = fmt(p.followers * 3);
  scoreStars.textContent = fmt(sumStars * 5);
  scoreForks.textContent = fmt(sumForks * 3);
  scoreCompleteness.textContent = completenessPoints(p);

  let title = 'Rising coding star';
  let desc = 'A growing profile with curated projects and steady community engagement.';
  if (p.developer_grade === 'S') {
    title = 'Open-source titan';
    desc = 'An elite footprint — broad reach, strong star power, and a wide spread across public projects.';
  } else if (p.developer_grade === 'A+' || p.developer_grade === 'A') {
    title = 'Expert portfolio architect';
    desc = 'Polished public work with notable stars and consistent contributions.';
  } else if (p.developer_grade === 'B+' || p.developer_grade === 'B') {
    title = 'Versatile systems builder';
    desc = 'A solid, active profile with reliable engagement and regular updates.';
  }
  scorecardTitle.textContent = title;
  scorecardDescription.textContent = desc;
}

// ---------------------------------------------------------------- Radar Compare
function axisVector(data) {
  const p = data.profile;
  const repos = data.top_repositories || [];
  return {
    Reach: p.followers || 0,
    'Star power': repos.reduce((a, b) => a + (b.stars || 0), 0),
    Forks: repos.reduce((a, b) => a + (b.forks || 0), 0),
    Volume: p.public_repos || 0,
    'Lang. diversity': (data.languages || []).length,
    Completeness: completenessPoints(p)
  };
}

function buildVerdict(u1, u2, v1, v2, axes) {
  const wins1 = [], wins2 = [];
  axes.forEach(ax => {
    if (v1[ax] > v2[ax]) wins1.push(ax);
    else if (v2[ax] > v1[ax]) wins2.push(ax);
  });
  const lead = (name, wins) => wins.length
    ? `<b>@${name}</b> leads on ${wins.slice(0, 3).join(', ').toLowerCase()}`
    : '';
  if (!wins1.length && !wins2.length) return 'These two developers register an even signal across every axis.';
  if (!wins1.length) return `${lead(u2, wins2)} — @${u1} does not lead on any axis here.`;
  if (!wins2.length) return `${lead(u1, wins1)} — @${u2} does not lead on any axis here.`;
  return `${lead(u1, wins1)}; ${lead(u2, wins2)}.`;
}

async function showComparisonModal() {
  if (selectedForComparison.length < 2) { alert('Pick exactly two profiles to compare.'); return; }
  comparisonModal.classList.remove('hidden');
  compareCol1.innerHTML = compareCol2.innerHTML = `<div class="comp-loader"><div class="spinner"></div><p>Loading radar…</p></div>`;
  compareLegend.innerHTML = ''; compareVerdict.innerHTML = '';
  try {
    const [d1, d2] = await Promise.all([
      fetchProfileDataForComparison(selectedForComparison[0]),
      fetchProfileDataForComparison(selectedForComparison[1])
    ]);
    renderComparisonColumn(compareCol1, d1);
    renderComparisonColumn(compareCol2, d2);
    renderCompareRadar(d1, d2);
  } catch (err) {
    comparisonModal.classList.add('hidden');
    alert('Could not load the comparison: ' + err.message);
  }
}

function renderCompareRadar(d1, d2) {
  const u1 = d1.profile.username, u2 = d2.profile.username;
  const v1 = axisVector(d1), v2 = axisVector(d2);
  const axes = Object.keys(v1);

  // Normalize each axis to the max of the compared pair (relative strengths)
  const norm = (v) => axes.map(ax => {
    const max = Math.max(v1[ax], v2[ax]);
    return max > 0 ? Math.round((v[ax] / max) * 100) : 0;
  });

  compareLegend.innerHTML = `
    <span><i style="background:${PALETTE.amber}"></i>@${u1}</span>
    <span><i style="background:${PALETTE.peri}"></i>@${u2}</span>`;
  compareVerdict.innerHTML = buildVerdict(u1, u2, v1, v2, axes);

  if (typeof Chart === 'undefined') { drawRadarFallback(axes, norm(v1), norm(v2)); return; }
  const ctx = document.getElementById('compareRadar').getContext('2d');
  if (compareRadarInstance) compareRadarInstance.destroy();
  compareRadarInstance = new Chart(ctx, {
    type: 'radar',
    data: {
      labels: axes,
      datasets: [
        { label: `@${u1}`, data: norm(v1), borderColor: PALETTE.amber, backgroundColor: 'rgba(255,184,92,.18)', borderWidth: 2, pointBackgroundColor: PALETTE.amber, pointRadius: 3 },
        { label: `@${u2}`, data: norm(v2), borderColor: PALETTE.peri, backgroundColor: 'rgba(124,160,255,.16)', borderWidth: 2, pointBackgroundColor: PALETTE.peri, pointRadius: 3 }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => {
          const ax = axes[c.dataIndex];
          const raw = (c.datasetIndex === 0 ? v1 : v2)[ax];
          return `${c.dataset.label}: ${raw.toLocaleString()} (${c.formattedValue}%)`;
        } } }
      },
      scales: { r: {
        min: 0, max: 100, ticks: { display: false },
        angleLines: { color: 'rgba(124,160,255,.16)' },
        grid: { color: 'rgba(124,160,255,.13)' },
        pointLabels: { color: PALETTE.text2, font: { family: 'Inter Tight', size: 12 } }
      } }
    }
  });
}

// Canvas fallback if Chart.js is unavailable
function drawRadarFallback(axes, d1, d2) {
  const c = document.getElementById('compareRadar');
  const wrap = c.parentElement;
  const dpr = window.devicePixelRatio || 1;
  const W = wrap.clientWidth, H = wrap.clientHeight || 320;
  c.width = W * dpr; c.height = H * dpr; c.style.width = W + 'px'; c.style.height = H + 'px';
  const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 56, n = axes.length;
  const ang = i => -Math.PI / 2 + i * 2 * Math.PI / n;
  x.clearRect(0, 0, W, H);
  x.strokeStyle = 'rgba(124,160,255,.15)'; x.lineWidth = 1;
  for (let r = 1; r <= 4; r++) { x.beginPath(); for (let i = 0; i <= n; i++) { const a = ang(i % n), rr = R * r / 4; const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr; i ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke(); }
  for (let i = 0; i < n; i++) { const a = ang(i); x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); x.stroke(); }
  const poly = (d, stroke, fill) => {
    x.beginPath(); for (let i = 0; i < n; i++) { const a = ang(i), rr = R * d[i] / 100; const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr; i ? x.lineTo(px, py) : x.moveTo(px, py); } x.closePath();
    x.fillStyle = fill; x.fill(); x.strokeStyle = stroke; x.lineWidth = 2; x.stroke();
  };
  poly(d1, PALETTE.amber, 'rgba(255,184,92,.18)');
  poly(d2, PALETTE.peri, 'rgba(124,160,255,.16)');
  x.fillStyle = PALETTE.text2; x.font = '12px "Inter Tight",sans-serif'; x.textAlign = 'center';
  for (let i = 0; i < n; i++) { const a = ang(i); x.fillText(axes[i], cx + Math.cos(a) * (R + 26), cy + Math.sin(a) * (R + 18) + 4); }
}

async function fetchProfileDataForComparison(username) {
  const key = username.toLowerCase();
  const cached = profileCache[key];
  if (cached && (Date.now() - cached.timestamp < 900000)) return cached.data;
  const res = await fetch(`${API_BASE}/profiles/${username}`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error(`Profile details fetch failed for ${username}`);
  const data = await res.json();
  profileCache[key] = { data, timestamp: Date.now() };
  return data;
}

function renderComparisonColumn(container, data) {
  const p = data.profile;
  const topRepo = data.top_repositories[0] ? (data.top_repositories[0].repo_name || data.top_repositories[0].name) : 'N/A';
  const mainLang = data.languages[0] ? data.languages[0].language : 'N/A';
  container.innerHTML = `
    <img src="${p.avatar_url}" alt="" class="comp-avatar">
    <h4>${p.name || p.username}</h4>
    <span class="comp-username">@${p.username}</span>
    <div class="comp-stats-list">
      <div class="comp-stat-row"><span class="comp-stat-label">Grade</span><span class="comp-stat-val grade-tag ${gradeClass(p.developer_grade)}">${p.developer_grade}</span></div>
      <div class="comp-stat-row"><span class="comp-stat-label">Radar score</span><span class="comp-stat-val">${fmt(p.developer_score)}</span></div>
      <div class="comp-stat-row"><span class="comp-stat-label">Followers</span><span class="comp-stat-val">${fmt(p.followers)}</span></div>
      <div class="comp-stat-row"><span class="comp-stat-label">Public repos</span><span class="comp-stat-val">${fmt(p.public_repos)}</span></div>
      <div class="comp-stat-row"><span class="comp-stat-label">Dominant lang</span><span class="comp-stat-val">${mainLang}</span></div>
      <div class="comp-stat-row"><span class="comp-stat-label">Top project</span><span class="comp-stat-val">${topRepo}</span></div>
      <div class="comp-stat-row"><span class="comp-stat-label">Location</span><span class="comp-stat-val">${p.location || 'Unknown'}</span></div>
    </div>`;
}

// ---------------------------------------------------------------- helpers
function showLoading() { loadingSpinner.classList.remove('hidden'); }
function hideLoading() { loadingSpinner.classList.add('hidden'); }
function showError(msg) { errorText.textContent = msg; errorBanner.classList.remove('hidden'); }
function hideError() { errorBanner.classList.add('hidden'); }

// ---------------------------------------------------------------- social graph
let socialGraphAnimId = null;
let socialHandlers = null;

function renderSocialGraph(username, synergyUsers) {
  const canvas = document.getElementById('socialGraphCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const cssW = (rect.width > 0 ? rect.width : canvas.width) || 500;
  const cssH = (rect.height > 0 ? rect.height : canvas.height) || 400;
  const bufW = Math.round(cssW * dpr), bufH = Math.round(cssH * dpr);
  if (canvas.width !== bufW || canvas.height !== bufH) { canvas.width = bufW; canvas.height = bufH; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const W = cssW, H = cssH, cx = W / 2, cy = H / 2;
  if (socialGraphAnimId) cancelAnimationFrame(socialGraphAnimId);

  const nodes = [];
  const count = synergyUsers.length;
  const maxRadius = Math.max(Math.min(cx, cy) - 64, 50);
  for (let i = 0; i < count; i++) {
    const angle = (i * 2 * Math.PI) / Math.max(count, 3);
    const distance = count > 1 ? 70 + (i / (count - 1)) * (maxRadius - 70) : Math.min(110, maxRadius);
    nodes.push({
      x: cx + Math.cos(angle) * distance, y: cy + Math.sin(angle) * distance,
      username: synergyUsers[i].username, grade: synergyUsers[i].developer_grade, hover: false
    });
  }

  // Interaction: rebind pointer handlers to this node set
  if (socialHandlers) {
    canvas.removeEventListener('mousemove', socialHandlers.move);
    canvas.removeEventListener('click', socialHandlers.click);
    canvas.removeEventListener('mouseleave', socialHandlers.leave);
  }
  const pick = (ev) => {
    const r = canvas.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    let hit = null;
    nodes.forEach(nd => { if (Math.hypot(nd.x - mx, nd.y - my) < 16) hit = nd; });
    return hit;
  };
  socialHandlers = {
    move: (ev) => { const hit = pick(ev); nodes.forEach(nd => nd.hover = (nd === hit)); canvas.style.cursor = hit ? 'pointer' : 'default'; },
    click: (ev) => { const hit = pick(ev); if (hit) selectProfile(hit.username); },
    leave: () => { nodes.forEach(nd => nd.hover = false); canvas.style.cursor = 'default'; }
  };
  canvas.addEventListener('mousemove', socialHandlers.move);
  canvas.addEventListener('click', socialHandlers.click);
  canvas.addEventListener('mouseleave', socialHandlers.leave);

  let scanAngle = 0;
  function draw() {
    ctx.fillStyle = 'rgba(14, 13, 32, 0.22)';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(124,160,255,.12)'; ctx.lineWidth = 1;
    [70, 115, 160].forEach(r => { ctx.beginPath(); ctx.arc(cx, cy, Math.min(r, maxRadius + 24), 0, 2 * Math.PI); ctx.stroke(); });

    ctx.strokeStyle = 'rgba(255,184,92,.14)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(scanAngle) * (maxRadius + 40), cy + Math.sin(scanAngle) * (maxRadius + 40)); ctx.stroke();
    scanAngle += 0.014;

    nodes.forEach(nd => {
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(nd.x, nd.y);
      ctx.strokeStyle = nd.hover ? 'rgba(255,184,92,.75)' : 'rgba(124,160,255,.4)';
      ctx.lineWidth = nd.hover ? 2 : 1.2; ctx.stroke();

      ctx.beginPath(); ctx.arc(nd.x, nd.y, nd.hover ? 7 : 5, 0, 2 * Math.PI);
      ctx.fillStyle = nd.hover ? PALETTE.amber : PALETTE.peri; ctx.fill();

      ctx.fillStyle = PALETTE.text; ctx.font = 'bold 12px "Inter Tight", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`@${nd.username} (${nd.grade})`, nd.x, nd.y - 13);
    });

    ctx.beginPath(); ctx.arc(cx, cy, 7, 0, 2 * Math.PI); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = PALETTE.amber; ctx.stroke();
    ctx.fillStyle = PALETTE.amber; ctx.font = 'bold 13px "Inter Tight", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`@${username}`, cx, cy - 16);

    if (nodes.length === 0) {
      ctx.fillStyle = 'rgba(255,184,92,.7)'; ctx.font = '600 12px "Inter Tight", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('Single-node scan', cx, cy + 54);
      ctx.fillStyle = PALETTE.text3; ctx.font = '11px "Inter Tight", sans-serif';
      ctx.fillText('Analyze more developers to map the cluster.', cx, cy + 72);
    }
    socialGraphAnimId = requestAnimationFrame(draw);
  }
  draw();
}

function renderSynergyUsersList(users) {
  const container = document.getElementById('synergy-users-list');
  if (!container) return;
  container.innerHTML = '';
  if (!users || users.length === 0) {
    container.innerHTML = `<div class="no-data"><i class="fa-solid fa-users-slash"></i><p>No synergy nodes yet — analyze more developers to form connections.</p></div>`;
    return;
  }
  users.forEach(u => {
    const item = document.createElement('div');
    item.className = 'repo-item-row';
    item.style.cssText = 'cursor:pointer;flex-direction:column;align-items:flex-start;gap:.5rem;';
    item.addEventListener('click', () => selectProfile(u.username));
    item.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;width:100%;">
        <div style="display:flex;align-items:center;gap:.7rem;">
          <img src="${u.avatar_url}" alt="" style="width:28px;height:28px;border:1px solid var(--line-2);border-radius:8px;">
          <div><span style="font-size:.85rem;font-weight:600;">@${u.username}</span>
          <span class="grade-tag ${gradeClass(u.developer_grade)}" style="margin-left:.5rem;font-size:.65rem;">${u.developer_grade}</span></div>
        </div>
        <div style="font-size:.76rem;color:var(--amber);font-weight:600;">Score ${fmt(u.developer_score)}</div>
      </div>
      <div style="font-size:.76rem;color:var(--text-2);line-height:1.45;border-top:1px solid var(--line);padding-top:.4rem;width:100%;">
        <i class="fa-solid fa-link" style="margin-right:.3rem;color:var(--peri);"></i>${u.details || 'Database node connection.'}</div>`;
    container.appendChild(item);
  });
}

// ---------------------------------------------------------------- auth
async function initAuth() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (code) {
    window.history.replaceState({}, document.title, window.location.pathname);
    try {
      const res = await fetch(API_BASE + '/auth/github', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code })
      });
      const data = await res.json();
      if (data.access_token) localStorage.setItem('gitradar_github_token', data.access_token);
    } catch (err) { console.error('OAuth exchange failed', err); }
  }
  const token = localStorage.getItem('gitradar_github_token');
  if (token) {
    try {
      const res = await fetch('https://api.github.com/user', { headers: { Authorization: 'token ' + token } });
      if (res.ok) {
        const user = await res.json();
        myUsername = user.login.toLowerCase(); myAvatar = user.avatar_url;
        document.getElementById('login-btn').classList.add('hidden');
        document.getElementById('user-profile-badge').classList.remove('hidden');
        document.getElementById('logged-in-username').textContent = user.login;
        document.getElementById('logged-in-avatar').src = user.avatar_url;
      } else { localStorage.removeItem('gitradar_github_token'); }
    } catch (err) { console.error('Failed to fetch logged-in user', err); }
  }
}

function getAuthHeaders(headers = {}) {
  const token = localStorage.getItem('gitradar_github_token');
  if (token) headers['Authorization'] = 'Bearer ' + token;
  return headers;
}

// ---------------------------------------------------------------- open source checker
function syncOssFormFromState() {
  const m = document.getElementById('oss-merged-only');
  const e = document.getElementById('oss-exclude-self');
  const l = document.getElementById('oss-require-license');
  const s = document.getElementById('oss-min-stars');
  const p = document.getElementById('oss-min-prs');
  const d = document.getElementById('oss-days');
  if (!m) return;
  m.checked = Boolean(ossParams.mergedOnly);
  e.checked = Boolean(ossParams.excludeSelf);
  l.checked = Boolean(ossParams.requireLicense);
  s.value = ossParams.minStars;
  p.value = ossParams.minPrs;
  d.value = String(ossParams.days);
}

function setupOssControls() {
  syncOssFormFromState();
  const form = document.getElementById('oss-params-form');
  const resetBtn = document.getElementById('oss-reset-btn');
  if (form) {
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      ossParams = {
        mergedOnly: document.getElementById('oss-merged-only').checked,
        excludeSelf: document.getElementById('oss-exclude-self').checked,
        requireLicense: document.getElementById('oss-require-license').checked,
        minStars: Math.max(0, parseInt(document.getElementById('oss-min-stars').value || '0', 10) || 0),
        minPrs: Math.max(1, parseInt(document.getElementById('oss-min-prs').value || '1', 10) || 1),
        days: Math.max(0, parseInt(document.getElementById('oss-days').value || '0', 10) || 0)
      };
      saveOssParams();
      if (activeProfile) checkOssContributions(activeProfile.username, true);
    });
  }
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      ossParams = Object.assign({}, DEFAULT_OSS_PARAMS);
      saveOssParams();
      syncOssFormFromState();
      if (activeProfile) checkOssContributions(activeProfile.username, true);
    });
  }
}

async function checkOssContributions(username, force = false) {
  const banner = document.getElementById('oss-status-banner');
  const list = document.getElementById('oss-contributions-list');
  const badge = document.getElementById('oss-tab-badge');
  if (!banner || !list) return;

  const qs = new URLSearchParams({
    mergedOnly: String(ossParams.mergedOnly),
    excludeSelf: String(ossParams.excludeSelf),
    requireLicense: String(ossParams.requireLicense),
    minStars: String(ossParams.minStars),
    minPrs: String(ossParams.minPrs),
    days: String(ossParams.days)
  }).toString();
  const cacheKey = `${username.toLowerCase()}::${qs}`;

  if (!force && ossCache[cacheKey]) {
    renderOssResult(ossCache[cacheKey]);
    return;
  }

  banner.className = 'oss-status-banner';
  banner.innerHTML = '<div class="spinner" style="width:16px;height:16px;border-width:2px;"></div><span>Checking open-source pull requests…</span>';
  list.innerHTML = '';
  if (badge) badge.classList.add('hidden');

  try {
    const res = await fetch(`${API_BASE}/oss/${encodeURIComponent(username)}?${qs}`, { headers: getAuthHeaders() });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to check open-source contributions');
    ossCache[cacheKey] = data;
    if (activeProfile && activeProfile.username === username.toLowerCase()) {
      renderOssResult(data);
    }
  } catch (err) {
    banner.className = 'oss-status-banner oss-warn';
    banner.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i><span>${escapeHtml(err.message)}</span>`;
  }
}

function renderOssResult(data) {
  const banner = document.getElementById('oss-status-banner');
  const list = document.getElementById('oss-contributions-list');
  const badge = document.getElementById('oss-tab-badge');
  if (!banner || !list) return;

  const qualifies = Boolean(data.qualifies);
  if (badge) {
    badge.textContent = qualifies ? '✓' : '0';
    badge.className = 'oss-tab-pill ' + (qualifies ? 'ok' : 'none');
  }

  banner.className = 'oss-status-banner ' + (qualifies ? 'oss-ok' : 'oss-none');
  const scopeLabel = data.params.mergedOnly ? 'merged PRs' : 'PRs';
  const repoLabel = data.params.excludeSelf ? 'external repos' : 'public repos';
  banner.innerHTML = `
    <div class="oss-status-main">
      <i class="fa-solid ${qualifies ? 'fa-circle-check' : 'fa-circle-minus'}"></i>
      <div>
        <strong>${qualifies ? 'Open-source contributor' : 'No qualifying open-source contributions'}</strong>
        <p>${data.total_qualifying_prs} qualifying ${scopeLabel} across ${data.unique_repos_count} ${repoLabel} (min ${data.params.minPrs} PRs, ${data.params.minStars}+ stars${data.params.requireLicense ? ', licensed' : ''}).</p>
      </div>
    </div>`;

  list.innerHTML = '';
  if (!data.contributions || data.contributions.length === 0) {
    list.innerHTML = `<div class="no-data"><i class="fa-solid fa-code-pull-request"></i><p>No pull requests matched the active open-source criteria.</p></div>`;
    return;
  }

  data.contributions.forEach(c => {
    const row = document.createElement('div');
    row.className = 'repo-item-row oss-pr-row';
    const dt = c.created_at ? new Date(c.created_at).toLocaleDateString() : '';
    const stateTag = c.merged ? '<span class="oss-badge merged">Merged</span>' : `<span class="oss-badge">${escapeHtml(c.state)}</span>`;
    const licenseTag = c.repo_license ? `<span class="oss-badge license">${escapeHtml(c.repo_license)}</span>` : '';
    row.innerHTML = `
      <div class="oss-pr-left">
        <a href="${escapeHtml(c.html_url)}" target="_blank" rel="noopener" class="repo-name-link">
          <i class="fa-solid fa-code-pull-request"></i>
          <span>${escapeHtml(c.title)}</span>
        </a>
        <div class="oss-pr-meta">
          <a href="${escapeHtml(c.repo_url)}" target="_blank" rel="noopener">${escapeHtml(c.repo_full_name)}</a>
          <span><i class="fa-solid fa-star"></i> ${fmt(c.repo_stars)}</span>
          <span>${escapeHtml(c.repo_language)}</span>
          ${licenseTag}
          ${stateTag}
          ${dt ? `<span>${escapeHtml(dt)}</span>` : ''}
        </div>
      </div>`;
    list.appendChild(row);
  });
}
