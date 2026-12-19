'use strict';
/* XTravel desktop — renderer. Talks to the server only through the preload bridge. */

const S = { token: null, user: null, role: null, scope: null, view: null, timer: null, lastAt: null, offline: false, rev: null, syncing: false };

/* ------------------------------------------------------- offline queue */
const QKEY = 'xt.queue';
const QFAIL = 'xt.queue.failed';
const uid = () => 'op-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
const readQ = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch (e) { return []; } };
const writeQ = (q) => localStorage.setItem(QKEY, JSON.stringify(q));
const readFail = () => { try { return JSON.parse(localStorage.getItem(QFAIL) || '[]'); } catch (e) { return []; } };
const writeFail = (q) => localStorage.setItem(QFAIL, JSON.stringify(q));

function enqueue(params, body, label) {
  const op = { id: uid(), params, body: { ...body }, label, at: Date.now() };
  const q = readQ(); q.push(op);
  try { writeQ(q); } catch (e) { toast('المساحة المحلية اتملّت — امسح الصور المرفوضة من شاشة التعارضات', true); throw e; }
  return op;
}

const RLOG = 'xt.retry.log';
const readLog = () => { try { return JSON.parse(localStorage.getItem(RLOG) || '[]'); } catch (e) { return []; } };
function logRetry(entry) {
  const log = readLog(); log.unshift({ ...entry, at: Date.now() }); localStorage.setItem(RLOG, JSON.stringify(log.slice(0, 30)));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function flushQueue() {
  if (S.syncing) return;
  if (!readQ().length) return;
  S.syncing = true;
  try {
    let attempt = 0;
    while (readQ().length) {
      const op = readQ()[0];
      const r = await window.xt.api({ params: op.params, method: 'POST', body: { ...op.body, client_op_id: op.id }, token: S.token });
      if (r.status === 200) { writeQ(readQ().slice(1)); attempt = 0; continue; }
      if (r.status === 409 || r.status === 422 || r.status === 404) {
        const fails = readFail(); fails.push({ ...op, error: (r.data && r.data.message) || 'مرفوض' }); writeFail(fails);
        writeQ(readQ().slice(1)); attempt = 0; continue;
      }
      if (r.status === 401) { await logout(true); return; }
      // 0 = network/timeout: retry a few times with backoff, then leave it queued for later.
      attempt += 1;
      logRetry({ label: op.label || op.params, attempt, status: r.status });
      if (attempt <= 3) { await sleep(1200 * attempt); continue; }
      break;
    }
  } finally { S.syncing = false; }
  refreshQueueBadge();
}

function refreshQueueBadge() {
  const el = document.getElementById('queueBadge');
  if (!el) return;
  const q = readQ().length, f = readFail().length;
  if (!q && !f) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = (q ? `${q} في الانتظار` : '') + (q && f ? ' · ' : '') + (f ? `${f} مرفوضة` : '');
  el.classList.toggle('bad', !!f);
}

async function send(params, body, label) {
  const op = enqueue(params, body, label);
  if (!S.offline) { await flushQueue(); }
  const fails = readFail();
  const mine = fails.find((f) => f.id === op.id);
  if (mine) {
    writeFail(fails.filter((f) => f.id !== op.id));
    toast(mine.error, true);
    return { ok: false, error: mine.error };
  }
  if (readQ().find((x) => x.id === op.id)) { toast('مفيش اتصال — اتحفظ محليًا وهيتزامن لما يرجع النت.', false); return { ok: true, queued: true }; }
  toast(label + ' تم', false);
  return { ok: true };
}

function toast(msg, bad) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = 'toast'; }, 4000);
}

const ROLE_LABEL = { hotel: 'فندق', agent: 'وكيل', supplier: 'مورد', platform: 'مراجعة المنصة', owner: 'المالك' };

const NAV = {
  hotel: [
    { group: 'لوحة الفندق', items: [
      { id: 'overview', label: 'نظرة عامة', ic: 'grid' },
      { id: 'rooms', label: 'الغرف والأنواع', ic: 'bed' },
      { id: 'rates', label: 'الأسعار', ic: 'tag' },
      { id: 'availability', label: 'التوفر', ic: 'layers' },
      { id: 'bookings', label: 'الحجوزات', ic: 'calendar' },
      { id: 'front', label: 'الوصول والمغادرة', ic: 'door' },
      { id: 'invoices', label: 'الفواتير والتسويات', ic: 'file' },
      { id: 'occupancy', label: 'تقارير الإشغال', ic: 'chart' }
    ]}
  ],
  agent: [
    { group: 'مكتب السياحة', items: [
      { id: 'overview', label: 'نظرة عامة', ic: 'grid' },
      { id: 'bookings', label: 'الحجوزات', ic: 'calendar' },
      { id: 'customers', label: 'العملاء', ic: 'users' },
      { id: 'commissions', label: 'العمولات', ic: 'tag' },
      { id: 'catalog', label: 'الكتالوج المتاح', ic: 'bed' },
      { id: 'conflicts', label: 'التعارضات', ic: 'alert' }
    ]}
  ],
  platform: [
    { group: 'المنصة', items: [
      { id: 'overview', label: 'نظرة عامة', ic: 'grid' },
      { id: 'accounts', label: 'مراجعة الحسابات', ic: 'check' }
    ]}
  ],
  owner: [
    { group: 'إدارة المنصة', items: [
      { id: 'overview', label: 'نظرة عامة', ic: 'grid' },
      { id: 'hotels', label: 'الفنادق', ic: 'bed' },
      { id: 'rates', label: 'الأسعار', ic: 'tag' },
      { id: 'bookings', label: 'الحجوزات', ic: 'calendar' }
    ]},
    { group: 'الإدارة', items: [
      { id: 'accounts', label: 'الحسابات والمراجعة', ic: 'check' }
    ]}
  ],
  supplier: [
    { group: 'المورد', items: [
      { id: 'overview', label: 'نظرة عامة', ic: 'grid' },
      { id: 'hotels', label: 'الفنادق', ic: 'bed' },
      { id: 'rooms', label: 'الغرف', ic: 'layers' },
      { id: 'rates', label: 'الأسعار', ic: 'tag' },
      { id: 'conflicts', label: 'التعارضات', ic: 'alert' }
    ]}
  ]
};

const $ = (id) => document.getElementById(id);
const filterInput = (tableId, placeholder) => `<input class="filter-input" data-target="${tableId}" placeholder="${esc(placeholder)}" style="margin:0 0 10px;padding:9px 12px;border:1px solid #d8e0ee;border-radius:10px;font-family:inherit;font-size:13px;width:100%;max-width:340px">`;
function applyFilter(input) {
  const table = document.getElementById(input.dataset.target);
  if (!table) return;
  const q = String(input.value || '').trim().toLowerCase();
  let shown = 0;
  table.querySelectorAll('tbody tr').forEach((tr) => {
    const hay = (tr.dataset.search || tr.textContent || '').toLowerCase();
    const hit = !q || hay.indexOf(q) !== -1;
    tr.style.display = hit ? '' : 'none';
    if (hit) shown += 1;
  });
  const note = table.parentElement.querySelector('.filter-note');
  if (note) note.textContent = q ? `${shown} نتيجة` : '';
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('en-US');
const CUR = { EGP: 'ج.م', USD: 'دولار', SAR: 'ر.س', EUR: 'يورو' };
const money = (n, cur) => (n == null ? '—' : nf.format(Math.round(Number(n) * 100) / 100) + ' ' + (CUR[cur] || cur || 'ج.م'));
const LOC = 'ar-EG-u-nu-latn';
const ZERO_DATE = /^0{4}-0{2}-0{2}/;
const dt = (s) => {
  if (!s || ZERO_DATE.test(String(s))) return '—';
  const d = new Date(String(s).length <= 10 ? s + 'T00:00:00' : s);
  if (isNaN(d) || d.getFullYear() < 1900) return '—';
  return d.toLocaleDateString(LOC, { day: '2-digit', month: 'short', year: 'numeric' });
};
const validity = (from, to) => {
  const a = (!from || ZERO_DATE.test(String(from))) ? 'مفتوح' : dt(from);
  const b = (!to || ZERO_DATE.test(String(to))) ? 'مفتوح' : dt(to);
  return `<span dir="ltr" style="display:inline-block">${a} → ${b}</span>`;
};
const dtShort = (s) => {
  if (!s) return '—';
  const d = new Date(String(s).length <= 10 ? s + 'T00:00:00' : s);
  return isNaN(d) ? String(s) : d.toLocaleDateString(LOC, { day: '2-digit', month: 'short' });
};
const clock = (iso) => new Date(iso).toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const STATUS_AR = {
  pending: 'بانتظار التأكيد', confirmed: 'مؤكد', cancelled: 'ملغي', canceled: 'ملغي',
  arrived: 'نازل الآن', departed: 'غادر', no_show: 'لم يحضر',
  active: 'سارية', inactive: 'موقوفة', draft: 'مسودة', published: 'منشور', archived: 'مؤرشف',
  open: 'مفتوح', issued: 'صادر', paid: 'مسدد', void: 'ملغي',
  held: 'محتجز', booked: 'محجوز', blocked: 'موقوف', available: 'متاح', occupied: 'مشغول',
  maintenance: 'صيانة', out_of_service: 'خارج الخدمة', clean: 'نظيفة', dirty: 'تحتاج ترتيب', inspected: 'مفحوصة',
  expired: 'منتهية'
};
const badge = (status) => {
  const map = {
    pending: 'pending', open: 'pending',
    confirmed: 'confirmed', active: 'active', paid: 'paid', published: 'published', arrived: 'arrived',
    cancelled: 'cancelled', canceled: 'cancelled', no_show: 'no_show', void: 'void',
    departed: 'departed', issued: 'issued',
    draft: 'draft', inactive: 'inactive', archived: 'draft', expired: 'expired'
  };
  return `<span class="badge ${map[status] || 'neutral'}">${esc(STATUS_AR[status] || status || '—')}</span>`;
};
const stayBadge = (status, stay) => (stay && stay !== 'pending' && stay !== status) ? badge(stay) : badge(status);

const ICON = {
  grid: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  bed: '<svg viewBox="0 0 24 24"><path d="M3 18v-7h18v7M3 18h18M3 11V7m0 4h18a0 0 0 0 1 0 0"/><path d="M7 11V9h4v2"/></svg>',
  tag: '<svg viewBox="0 0 24 24"><path d="M20.6 13.4 12 22l-9-9V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.2"/></svg>',
  calendar: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>',
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><path d="M16 6.5a3 3 0 0 1 0 5.8M17.5 20c0-2.6-1-4.4-2.5-5.2"/></svg>',
  building: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M10 21v-3h4v3"/></svg>',
  chart: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  cash: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.01M18 12h.01"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 9v5M12 17h.01"/></svg>',
  door: '<svg viewBox="0 0 24 24"><path d="M4 21V4a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v17"/><path d="M2 21h20M14 12h.01"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>',
  layers: '<svg viewBox="0 0 24 24"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/></svg>',
  compass: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v6c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9V6l-7-3Z"/><path d="m9.5 12 1.8 1.8L15 10"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M18 15V10a6 6 0 1 0-12 0v5l-2 3h16l-2-3Z"/><path d="M10 21h4"/></svg>'
};
const ic = (name) => `<span class="ic">${ICON[name] || ICON.grid}</span>`;
const range = (a, b) => `<span dir="ltr" style="display:inline-block">${dt(a)} → ${dt(b)}</span>`;

/* ------------------------------------------------------------------ api */
async function api(params, method = 'GET', body = null) {
  const r = await window.xt.api({ params, method, body, token: S.token });
  if (r.status === 401) { await logout(true); throw new Error('session'); }
  if (r.status >= 400 || (r.data && r.data.error && !r.data.error.startsWith('no_'))) {
    const e = new Error((r.data && r.data.message) || 'تعذر تحميل البيانات');
    e.payload = r.data; e.status = r.status;
    throw e;
  }
  return r.data;
}

/* ---------------------------------------------------------------- cache */
const cacheKey = (v) => `xt.cache.${S.role}.${S.scope && S.scope.id}.${v}`;
function saveCache(v, data) { try { localStorage.setItem(cacheKey(v), JSON.stringify({ at: Date.now(), data })); } catch (e) {} }
function readCache(v) { try { const s = localStorage.getItem(cacheKey(v)); return s ? JSON.parse(s) : null; } catch (e) { return null; } }

/* ---------------------------------------------------------------- login */
async function doLogin(email, password) {
  const btn = $('loginBtn'); const err = $('loginError');
  err.hidden = true; btn.disabled = true; btn.querySelector('.spinner').hidden = false;
  try {
    const r = await window.xt.api({ params: 'r=auth/login', method: 'POST', body: { email, password, device: 'Windows' } });
    if (r.status !== 200) throw new Error((r.data && r.data.message) || 'تعذر تسجيل الدخول');
    S.token = r.data.token; S.user = r.data.user; S.role = r.data.role; S.scope = r.data.account;
    await window.xt.session.set({ token: S.token, role: S.role, user: S.user, scope: S.scope, at: Date.now() });
    await bootShell();
  } catch (e) {
    err.textContent = e.message === 'Failed to fetch' ? 'تعذر الاتصال بالخادم. تأكد من الإنترنت.' : e.message;
    err.hidden = false;
  } finally {
    btn.disabled = false; btn.querySelector('.spinner').hidden = true;
  }
}

/* ---------------------------------------------------------------- signup */
const SIGN = { role: 'hotel', email: '', password: '' };

function showPanel(which) {
  ['login', 'signup', 'verify', 'shell'].forEach((id) => { const el = $(id); if (el) el.hidden = id !== which; });
}

function wireSignup() {
  $('openSignup').addEventListener('click', () => showPanel('signup'));
  $('backLogin').addEventListener('click', () => showPanel('login'));
  $('backLogin2').addEventListener('click', () => showPanel('login'));
  $('rolePick').addEventListener('click', (e) => {
    const b = e.target.closest('.role-opt');
    if (!b) return;
    document.querySelectorAll('.role-opt').forEach((x) => x.classList.toggle('active', x === b));
    SIGN.role = b.dataset.role;
  });
  $('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('signupError'); err.hidden = true;
    const body = {
      role: SIGN.role,
      business_name: $('suBiz').value.trim(),
      email: $('suEmail').value.trim(),
      phone: $('suPhone').value.trim(),
      password: $('suPass').value,
      terms: $('suTerms').checked
    };
    const btn = $('signupBtn'); btn.disabled = true;
    try {
      const r = await window.xt.api({ params: 'r=auth/register', method: 'POST', body });
      if (r.status !== 200) throw new Error((r.data && r.data.message) || 'تعذر إنشاء الحساب');
      SIGN.email = body.email; SIGN.password = body.password;
      $('verifyTo').textContent = 'الكود اتبعت على ' + body.email + '. لو مش لاقيه، جرّب «إعادة إرسال».';
      showPanel('verify'); $('vCode').focus();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    finally { btn.disabled = false; }
  });
  $('verifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('verifyError'); err.hidden = true;
    const btn = $('verifyBtn'); btn.disabled = true;
    try {
      const r = await window.xt.api({ params: 'r=auth/verify', method: 'POST', body: { email: SIGN.email, code: $('vCode').value.trim() } });
      if (r.status !== 200) throw new Error((r.data && r.data.message) || 'الكود غير صحيح');
      await doLogin(SIGN.email, SIGN.password);
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    finally { btn.disabled = false; }
  });
  $('resendBtn').addEventListener('click', async () => {
    const err = $('verifyError'); err.hidden = true;
    const r = await window.xt.api({ params: 'r=auth/resend', method: 'POST', body: { email: SIGN.email } });
    if (r.status !== 200) { err.textContent = (r.data && r.data.message) || 'تعذر الإرسال'; err.hidden = false; }
    else { $('verifyTo').textContent = 'بعتنالك كود جديد على ' + SIGN.email; }
  });
}

/* ----------------------------------------------------------------- shell */
async function bootShell() {
  const nav = NAV[S.role] || NAV.hotel;
  $('roleChip').textContent = ROLE_LABEL[S.role] || S.role;
  $('scopeName').textContent = (S.scope && S.scope.label) || '';
  $('userName').textContent = (S.user && S.user.name) || '';
  $('menuName').textContent = (S.user && S.user.name) || '';
  $('menuEmail').textContent = (S.user && S.user.email) || '';
  $('sideNav').innerHTML = nav.map((g) => `
    <div class="nav-group">${esc(g.group)}</div>
    ${g.items.map((i) => `<button class="nav-item" data-view="${i.id}">${ic(i.ic)}<span>${esc(i.label)}</span></button>`).join('')}
  `).join('');
  $('sideNav').querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => openView(b.dataset.view)));
  showPanel('shell');
  wireActions(); refreshQueueBadge();
  if (S.scope && S.scope.reviewed === false) {
    const c = $('content');
    const b = document.createElement('div');
    b.className = 'review-banner';
    b.textContent = 'حسابك اتأكد من البريد وهو قيد المراجعة من فريق اكسترافل. تقدر تضيف بياناتك من دلوقتي، والنشر للزوار يتفتح بعد المراجعة.';
    c.prepend(b);
  }
  await openView((NAV[S.role] || [])[0].items[0].id);
  if (S.timer) clearInterval(S.timer);
  S.timer = setInterval(liveTick, 10000);
  await liveTick();
}

async function liveTick() {
  try {
    await flushQueue();
    const st = await window.xt.api({ params: 'r=sync/state', token: S.token });
    if (st.status !== 200) { setLive(false, null); return; }
    setLive(true, new Date());
    if (S.rev && st.data.rev !== S.rev) { await loadView(S.view, true); }
    S.rev = st.data.rev;
    refreshQueueBadge();
  } catch (e) { setLive(false, null); }
}

async function openView(view) {
  S.view = view;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  await loadView(view, false);
}

const LOADERS = {
  overview: async () => ({ kind: S.role === 'platform' ? 'platformOverview' : (S.role === 'owner' ? 'ownerOverview' : 'overview'), data: await api('r=' + S.role + '/overview') }),
  rooms: async () => (S.role === 'hotel' ? { kind: 'hotelRooms', data: await api('r=hotel/rooms') } : { kind: 'supRooms', data: await api('r=supplier/rooms') }),
  rates: async () => (S.role === 'owner' ? { kind: 'ownerRates', data: await api('r=owner/rates') } : (S.role === 'hotel' ? { kind: 'hotelRates', data: await api('r=hotel/rates') } : { kind: 'supRates', data: await api('r=supplier/rates') })),
  availability: async () => ({ kind: 'availability', data: await api('r=hotel/availability') }),
  bookings: async () => (S.role === 'owner' ? { kind: 'bookings', data: await api('r=owner/bookings') } : (S.role === 'hotel' ? { kind: 'bookings', data: await api('r=hotel/bookings') } : { kind: 'bookings', data: await api('r=agent/bookings') })),
  front: async () => ({ kind: 'front', data: { arrivals: await api('r=hotel/bookings&filter=arrivals'), departures: await api('r=hotel/bookings&filter=departures') } }),
  invoices: async () => ({ kind: 'invoices', data: await api('r=hotel/invoices') }),
  occupancy: async () => ({ kind: 'occupancy', data: await api('r=hotel/occupancy') }),
  customers: async () => ({ kind: 'customers', data: await api('r=agent/customers') }),
  commissions: async () => ({ kind: 'commissions', data: await api('r=agent/commissions') }),
  catalog: async () => ({ kind: 'catalog', data: await api('r=agent/catalog') }),
  hotels: async () => (S.role === 'owner' ? { kind: 'ownerHotels', data: await api('r=owner/hotels') } : { kind: 'supHotels', data: await api('r=supplier/hotels') }),
  accounts: async () => ({ kind: 'accounts', data: await api('r=' + (S.role === 'owner' ? 'owner' : 'platform') + '/accounts' + (window.__acctFilter ? '&filter=' + window.__acctFilter : '')) }),
  conflicts: async () => ({ kind: 'conflicts', data: { fails: readFail(), queued: readQ() } })
};

async function loadView(view, silent) {
  const content = $('content');
  if (!silent) content.innerHTML = '<div class="loading">جارٍ تحميل البيانات من الخادم…</div>';
  try {
    const out = await LOADERS[view]();
    saveCache(view, out);
    S.offline = false;
    render(out, silent);
    setLive(true, new Date());
  } catch (e) {
    if (e.message === 'session') return;
    const cached = readCache(view);
    S.offline = true;
    if (cached) { render(cached.data, true, cached.at); }
    else { content.innerHTML = `<div class="offline-banner">تعذر تحميل البيانات: ${esc(e.message)}</div>`; }
    setLive(false, null, cached && cached.at);
  }
}

function setLive(ok, at, cachedAt) {
  const live = $('live');
  live.classList.toggle('off', !ok);
  $('liveText').textContent = ok ? 'متصل · ' + clock(at.toISOString()) : 'غير متصل' + (cachedAt ? ' · آخر بيانات ' + clock(new Date(cachedAt).toISOString()) : '');
}

/* ---------------------------------------------------------------- modal */
let modalSubmit = null;
function openModal(title, fields, onSubmit, submitLabel) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = fields.map((f) => {
    if (f.type === 'select') {
      return `<label class="field ${f.full ? 'full' : ''}"><span>${esc(f.label)}</span><select name="${esc(f.name)}">${(f.options || []).map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(f.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
    }
    return `<label class="field ${f.full ? 'full' : ''}"><span>${esc(f.label)}</span><input name="${esc(f.name)}" type="${f.type || 'text'}" value="${esc(f.value === 0 ? '' : (f.value || ''))}" ${f.dir ? `dir="${f.dir}"` : ''} ${f.required ? 'required' : ''} ${f.min ? `min="${f.min}"` : ''}>${f.hint ? `<small class="muted tiny">${esc(f.hint)}</small>` : ''}</label>`;
  }).join('');
  $('modalSave').textContent = submitLabel || 'حفظ';
  modalSubmit = onSubmit;
  $('modal').hidden = false;
}
function closeModal() { $('modal').hidden = true; modalSubmit = null; }

async function afterWrite(res) {
  if (res && res.ok && !res.queued) { closeModal(); if (S.view) await loadView(S.view, true); }
  else if (res && res.ok && res.queued) { closeModal(); }
}

async function compressImage(file, max, q) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    const url = cv.toDataURL('image/jpeg', q);
    return { b64: url.split(',')[1], w, h };
  } catch (e) { return null; }
}

const THUMBS = 'xt.thumbs';
const readThumbs = () => { try { return JSON.parse(localStorage.getItem(THUMBS) || '{}'); } catch (e) { return {}; } };
function writeThumbs(map) { try { localStorage.setItem(THUMBS, JSON.stringify(map)); } catch (e) {} }
async function cachedThumb(m) {
  if (!m || !m.url) return null;
  const key = 'm' + m.id;
  const cache = readThumbs();
  const hit = cache[key];
  const fresh = hit && Date.now() - hit.at < 7 * 864e5;
  if (fresh) return hit.dataUrl;
  const got = await window.xt.media(m.url, S.token);
  if (!got || !got.ok) return fresh ? hit.dataUrl : null;
  cache[key] = { dataUrl: got.dataUrl, at: Date.now() };
  writeThumbs(cache);
  return got.dataUrl;
}

async function hydratePhotos() {
  const cells = Array.from(document.querySelectorAll('.phcell')).slice(0, 20);
  for (const cell of cells) {
    const bid = cell.dataset.bid;
    try {
      const r = await api('r=media/list&entity=booking&entity_id=' + encodeURIComponent(bid));
      const list = (r && r.media) || [];
      if (!list.length) { cell.innerHTML = '<span class="tiny muted">—</span>'; continue; }
      const got = await cachedThumb(list[0]);
      const img = got ? `<img src="${got}" title="${list.length} صورة" style="width:56px;height:40px;object-fit:cover;border-radius:6px;border:1px solid #e2e8f0;vertical-align:middle">` : '';
      cell.innerHTML = img + ` <span class="tiny muted">${list.length}</span>`;
    } catch (e) { cell.innerHTML = '<span class="tiny muted">—</span>'; }
  }
}

async function openPhotos(bookingId, ref) {
  let list = [];
  try { const r = await api('r=media/list&entity=booking&entity_id=' + encodeURIComponent(bookingId)); list = (r && r.media) || []; } catch (e) { list = []; }
  openModal('صور الحجز ' + ref, [{ name: 'photo', label: 'إضافة صورة (JPG / PNG / WebP)', type: 'file' }], async (v) => {
    const file = v.photo;
    if (!file || !file.size) { toast('اختار صورة الأول', true); return; }
    if (list.length >= 12) { toast('الحد الأقصى 12 صورة للحجز — امسح صورة الأول', true); return; }
    const c = await compressImage(file, 1400, 0.8);
    if (!c) { toast('مش قادر أقرا الصورة دي', true); return; }
    const res = await send('r=media/upload', { entity: 'booking', entity_id: String(bookingId), filename: file.name || 'photo.jpg', data_b64: c.b64 }, 'رفع صورة');
    if (res.ok) { closeModal(); await openPhotos(bookingId, ref); hydratePhotos(); }
  }, 'ارفع الصورة');
  const body = document.getElementById('modalBody');
  const thumbs = [];
  for (const m of list.slice(0, 8)) {
    const dataUrl = await cachedThumb(m);
    if (!dataUrl) continue;
    thumbs.push(`<figure style="margin:0;text-align:center"><img src="${dataUrl}" style="width:118px;height:88px;object-fit:cover;border-radius:8px;border:1px solid #e2e8f0"><figcaption class="tiny muted">${m.width || '?'}×${m.height || '?'} · ${Math.round((m.bytes || 0) / 1024)} ك.ب<br><button class="btn btn-danger" style="margin-top:4px;padding:3px 8px;font-size:11px" data-act="photo-del" data-id="${m.id}" data-bid="${bookingId}" data-ref="${esc(ref)}">مسح</button></figcaption></figure>`);
  }
  body.insertAdjacentHTML('afterbegin', thumbs.length
    ? `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:0 0 14px">${thumbs.join('')}</div>`
    : `<p class="tiny muted" style="margin:0 0 14px">مفيش صور للحجز ده لسه — أول صورة ترفعها بتتحفظ على السيرفر وبتظهر هنا.</p>`);
}

const ACTIONS = {
  photos: async (el) => { await openPhotos(el.dataset.id, el.dataset.ref || el.dataset.id); },
  'photo-del': async (el) => {
    if (!confirm('تمسح الصورة دي من السيرفر؟')) return;
    const res = await send('r=media/delete', { media_id: Number(el.dataset.id) }, 'مسح صورة');
    if (res.ok) { closeModal(); await openPhotos(el.dataset.bid, el.dataset.ref || el.dataset.bid); hydratePhotos(); }
  },
  'booking-new': () => {
    if (S.role === 'hotel') {
      api('r=hotel/rooms').then((d) => {
        const types = d.unit_types || [];
        openModal('حجز جديد', [
          { name: 'unit_type_id', label: 'نوع الوحدة', type: 'select', options: types.map((t) => ({ value: t.id, label: t.name_ar })), full: true },
          { name: 'customer_name', label: 'اسم العميل', required: true },
          { name: 'customer_phone', label: 'الموبايل', dir: 'ltr', required: true },
          { name: 'check_in', label: 'الوصول', type: 'date', required: true },
          { name: 'check_out', label: 'المغادرة', type: 'date', required: true },
          { name: 'guests', label: 'عدد الأفراد', type: 'number', value: 2, min: 1 },
          { name: 'notes', label: 'ملاحظات', full: true }
        ], async (v) => {
          const res = await send('r=hotel/booking/create', { unit_type_id: Number(v.unit_type_id), customer_name: v.customer_name, customer_phone: v.customer_phone, check_in: v.check_in, check_out: v.check_out, guests: Number(v.guests || 1), notes: v.notes }, 'الحجز');
          await afterWrite(res);
        }, 'حفظ الحجز');
      });
    } else if (S.role === 'agent') {
      api('r=agent/catalog').then((d) => {
        const props = (d.properties || []).filter((p) => p.is_published);
        openModal('حجز جديد', [
          { name: 'property_id', label: 'الوحدة', type: 'select', options: props.map((p) => ({ value: p.id, label: `${p.title_ar} — ${money(p.price_daily_egp, 'EGP')}/ليلة` })), full: true },
          { name: 'customer_name', label: 'اسم العميل', required: true },
          { name: 'customer_phone', label: 'الموبايل', dir: 'ltr', required: true },
          { name: 'check_in', label: 'الوصول', type: 'date', required: true },
          { name: 'check_out', label: 'المغادرة', type: 'date', required: true },
          { name: 'guests', label: 'عدد الأفراد', type: 'number', value: 2, min: 1 }
        ], async (v) => {
          const res = await send('r=agent/booking/create', { property_id: v.property_id, customer_name: v.customer_name, customer_phone: v.customer_phone, check_in: v.check_in, check_out: v.check_out, guests: Number(v.guests || 1) }, 'الحجز');
          await afterWrite(res);
        }, 'حفظ الحجز');
      });
    }
  },
  rate: (el) => {
    openModal('تعديل السعر', [
      { name: 'net_price', label: 'سعر الليلة', type: 'number', value: el.dataset.price, required: true, full: true },
      { name: 'date', label: 'تاريخ محدد (اختياري)', type: 'date', full: true }
    ], async (v) => {
      const res = await send('r=hotel/rate/set', { rate_plan_id: Number(el.dataset.id), net_price: Number(v.net_price), date: v.date || '' }, 'تعديل السعر');
      await afterWrite(res);
    }, 'حفظ السعر');
  },
  'conf-retry': async (el) => {
    const id = el.dataset.id;
    const fails = readFail();
    const op = fails.find((f) => f.id === id);
    if (!op) { toast('العملية مش موجودة', true); return; }
    writeFail(fails.filter((f) => f.id !== id));
    const q = readQ(); q.push({ id: op.id, params: op.params, body: op.body, label: op.label, at: Date.now() }); writeQ(q);
    await flushQueue();
    await loadView('conflicts', true);
    refreshQueueBadge();
  },
  'conf-drop': async (el) => {
    const id = el.dataset.id;
    writeFail(readFail().filter((f) => f.id !== id));
    await loadView('conflicts', true);
    refreshQueueBadge();
  },
  'sup-rate': (el) => {
    openModal('تعديل سعر الفترة', [
      { name: 'valid_from', label: 'من تاريخ', type: 'text', dir: 'ltr', value: el.dataset.from, required: true, hint: 'الصيغة: YYYY-MM-DD — مثال 2027-12-26' },
      { name: 'valid_to', label: 'إلى تاريخ', type: 'text', dir: 'ltr', value: el.dataset.to, required: true, hint: 'الصيغة: YYYY-MM-DD — مثال 2028-01-04' },
      { name: 'price_single', label: 'سعر الفردي', type: 'number', value: el.dataset.s, required: true },
      { name: 'price_double', label: 'سعر المزدوج', type: 'number', value: el.dataset.d, hint: 'سيبه فاضي = نفس سعر الفردي' },
      { name: 'price_triple', label: 'سعر الثلاثي', type: 'number', value: el.dataset.t, hint: 'سيبه فاضي = نفس سعر المزدوج' },
      { name: 'currency', label: 'العملة', type: 'select', value: el.dataset.cur, options: [{ value: 'EGP', label: 'ج.م' }, { value: 'USD', label: 'دولار' }, { value: 'EUR', label: 'يورو' }, { value: 'SAR', label: 'ر.س' }], full: true }
    ], async (v) => {
      const iso = /^\d{4}-\d{2}-\d{2}$/;
      if (!iso.test(String(v.valid_from || '').trim()) || !iso.test(String(v.valid_to || '').trim())) {
        toast('التواريخ بالصيغة YYYY-MM-DD (مثال 2027-12-26)', true); return;
      }
      if (String(v.valid_to) < String(v.valid_from)) { toast('تاريخ النهاية قبل البداية', true); return; }
      const single = Number(v.price_single);
      if (!(single > 0)) { toast('سعر الفردي لازم يكون أكبر من صفر', true); return; }
      const pick = (raw, fallback) => {
        const t = String(raw == null ? '' : raw).trim();
        if (t === '') return fallback;
        const n = Number(t);
        return n > 0 ? n : fallback;
      };
      const dbl = pick(v.price_double, single);
      const trp = pick(v.price_triple, dbl);
      const res = await send('r=supplier/rate/set', {
        room_id: Number(el.dataset.room), valid_from: v.valid_from, valid_to: v.valid_to,
        price_single: single, price_double: dbl, price_triple: trp, currency: v.currency
      }, 'تعديل سعر المورد');
      await afterWrite(res);
    }, 'حفظ السعر');
  },
  'sup-hotel': (el) => {
    const avail = S.supAvail && S.supAvail.length ? S.supAvail : ['متاح'];
    openModal('التوفر والنشر', [
      { name: 'availability', label: 'حالة التوفر', type: 'select', value: el.dataset.avail, options: avail.map((a) => ({ value: a, label: a })), full: true },
      { name: 'is_published', label: 'النشر على الموقع', type: 'select', value: el.dataset.pub, options: [{ value: '1', label: 'منشور' }, { value: '0', label: 'غير منشور' }], full: true }
    ], async (v) => {
      const res = await send('r=supplier/hotel/status', { hotel_id: Number(el.dataset.id), availability: v.availability, is_published: Number(v.is_published) }, 'تحديث الفندق');
      await afterWrite(res);
    }, 'حفظ');
  },
  block: () => {
    api('r=hotel/availability').then((d) => {
      const units = d.units || [];
      openModal('إيقاف أو فتح ليالي', [
        { name: 'unit_id', label: 'الوحدة', type: 'select', options: units.map((u) => ({ value: u.id, label: u.code })), full: true },
        { name: 'from', label: 'من', type: 'date', required: true },
        { name: 'to', label: 'إلى', type: 'date', required: true },
        { name: 'state', label: 'الإجراء', type: 'select', options: [{ value: 'blocked', label: 'إيقاف الليالي' }, { value: 'free', label: 'فتح الليالي' }], full: true }
      ], async (v) => {
        const res = await send('r=hotel/availability/set', { unit_id: Number(v.unit_id), from: v.from, to: v.to, state: v.state }, v.state === 'blocked' ? 'إيقاف الليالي' : 'فتح الليالي');
        await afterWrite(res);
      }, 'تنفيذ');
    });
  },
  status: async (el) => {
    const status = el.dataset.status;
    const label = status === 'confirmed' ? 'تأكيد الحجز' : 'إلغاء الحجز';
    const endpoint = S.role === 'hotel' ? 'r=hotel/booking/status' : 'r=agent/booking/status';
    const res = await send(endpoint, { booking_id: Number(el.dataset.id), status }, label);
    if (res.ok && !res.queued && S.view) await loadView(S.view, true);
  },
  review: async (el) => {
    const doIt = el.dataset.do;
    const label = doIt === 'approve' ? 'اعتماد الحساب' : 'إيقاف الحساب';
    const res = await send('r=platform/account/review', { account_id: Number(el.dataset.id), action: doIt }, label);
    if (res.ok && !res.queued && S.view) await loadView(S.view, true);
  },
  'queue-clear': () => { writeFail([]); refreshQueueBadge(); toast('اتنضفت قائمة المرفوضة', false); }
};

function wireActions() {
  const content = $('content');
  if (content.dataset.wired) return;
  content.dataset.wired = '1';
  content.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const fn = ACTIONS[btn.dataset.act];
    if (fn) fn(btn);
  });
}

/* --------------------------------------------------------------- render */
function render(out, silent, cachedAt) {
  const banner = S.offline ? `<div class="offline-banner">الإنترنت مقطوع — بتشوف آخر بيانات محفوظة${cachedAt ? ' من ' + clock(new Date(cachedAt).toISOString()) : ''}. أي تعديل هيتحفظ ويتزامن لما الاتصال يرجع.</div>` : '';
  const body = RENDER[out.kind] ? RENDER[out.kind](out.data) : '<div class="empty">شاشة غير معروفة</div>';
  $('content').innerHTML = banner + body;
  if (out.kind === 'occupancy') drawBars(out.data);
  if (out.kind === 'bookings') hydratePhotos();
}

function head(title, sub, meta) {
  return `<div class="page-head"><div><h2>${esc(title)}</h2><div class="sub">${esc(sub || '')}</div></div><div class="meta">${esc(meta || '')}</div></div>`;
}
function card(label, value, note, accent, iconName) {
  const ico = iconName ? ICON[iconName] || '' : '';
  return `<div class="card ${accent ? 'accent' : ''}"><div class="label">${ico}${esc(label)}</div><div class="value">${value}</div>${note ? `<div class="note">${esc(note)}</div>` : ''}</div>`;
}
function recentPanel(list) {
  if (!list || !list.length) return '';
  const rows = list.map((b) => `<tr><td class="strong num" style="direction:ltr;text-align:right">${esc(b.reference)}</td><td>${esc(b.customer_name)}</td><td class="item" title="${esc(b.item_title)}">${esc(b.item_title)}</td><td class="num">${range(b.check_in, b.check_out)}</td><td class="num strong">${money(b.gross_amount, 'EGP')}</td><td>${badge(b.status)}</td></tr>`).join('');
  return panel('آخر الحجوزات', list.length, `<table><thead><tr><th>المرجع</th><th>العميل</th><th>الوحدة</th><th>الإقامة</th><th>الإجمالي</th><th>الحالة</th></tr></thead><tbody>${rows}</tbody></table>`);
}
function topHotelsPanel(list) {
  if (!list || !list.length) return '';
  const rows = list.map((h) => `<tr><td class="strong">${esc(h.name_ar)}</td><td>${esc(h.area_ar || '')} · ${esc(h.city_ar || '')}</td><td class="num">${h.rooms}</td><td class="num strong">${h.min_price ? money(h.min_price, h.currency) : '—'}</td></tr>`).join('');
  return panel('أكبر الفنادق في الكتالوج', list.length, `<table><thead><tr><th>الفندق</th><th>المنطقة</th><th>غرف</th><th>أقل سعر</th></tr></thead><tbody>${rows}</tbody></table>`);
}
function empty(title, hint, iconName) {
  return `<div class="empty">${ICON[iconName || 'layers'] || ''}<div class="t">${esc(title)}</div><div class="s">${esc(hint || '')}</div></div>`;
}
function donut(parts, total) {
  const sum = parts.reduce((a, p) => a + p.v, 0) || 1;
  let acc = 0;
  const segs = parts.map((p) => {
    const from = (acc / sum) * 360; acc += p.v; const to = (acc / sum) * 360;
    return `${p.c} ${from.toFixed(2)}deg ${to.toFixed(2)}deg`;
  }).join(',');
  return `<div class="donut"><div style="width:132px;height:132px;border-radius:50%;background:conic-gradient(${segs});position:relative;flex:none">
      <div style="position:absolute;inset:26px;background:#fff;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center">
        <div style="font-size:22px;font-weight:800;color:#0b1b33">${nf.format(total != null ? total : sum)}</div>
        <div style="font-size:10.5px;color:#64748b">الإجمالي</div>
      </div></div>
    <div class="legend">${parts.map((p) => `<div><i style="background:${p.c}"></i>${esc(p.label)} — <strong>${nf.format(p.v)}</strong></div>`).join('')}</div></div>`;
}
function barChart(days, opts) {
  const o = opts || {};
  const max = Math.max(1, ...days.map((d) => d.v));
  const bars = days.map((d) => `<div data-t="${esc(d.label)} · ${d.v}${o.unit || ''}" style="height:${Math.max(3, (d.v / max) * 100)}%" data-h="${d.v}"></div>`).join('');
  const avg = days.length ? Math.round(days.reduce((a, d) => a + d.v, 0) / days.length) : 0;
  return `<div class="chart"><div class="bars">${bars}</div>
    <div class="axis" dir="ltr"><span>${esc(days[0] ? days[0].label : '')}</span><span>${esc(days[Math.floor(days.length / 2)] ? days[Math.floor(days.length / 2)].label : '')}</span><span>${esc(days[days.length - 1] ? days[days.length - 1].label : '')}</span></div>
    <div class="tiny muted" style="margin-top:8px">المتوسط اليومي ${nf.format(avg)}${o.unit || ''} · أعلى يوم ${nf.format(max)}${o.unit || ''}</div></div>`;
}
function panel(title, count, inner) {
  return `<div class="panel"><div class="panel-head"><h3>${esc(title)}</h3><span class="count">${esc(count == null ? '' : count)}</span></div><div class="panel-body">${inner}</div></div>`;
}

const RENDER = {
  overview(d) {
    const c = d.cards || {};
    if (S.role === 'hotel') {
      return head('نظرة عامة على الفندق', d.tenant && d.tenant.name, 'مباشر من الخادم')
        + `<div class="cards">
          ${card('الوحدات', nf.format(c.units || 0), `${c.unit_types || 0} نوع وحدة`, true)}
          ${card('الحجوزات', nf.format(c.bookings || 0), `${c.pending || 0} في انتظار التأكيد`)}
          ${card('وصول اليوم', nf.format(c.arrivals_today || 0), `${c.departures_today || 0} مغادرة اليوم`)}
          ${card('نزلاء حاليًا', nf.format(c.in_house || 0), 'إشغال فعلي')}
          ${card('إيراد الشهر', money(c.gross_mtd, c.currency), 'حجوزات الشهر الحالي')}
          ${card('إشغال الشهر', (c.occupancy_mtd || 0) + '%', `${c.nights_sold_mtd || 0} ليلة مباعة`)}
        </div>` + recentPanel(d.recent);
    }
    if (S.role === 'agent') {
      return head('نظرة عامة على المكتب', d.tenant && d.tenant.name, 'مباشر من الخادم')
        + `<div class="cards">
          ${card('الحجوزات', nf.format(c.bookings || 0), `${c.pending || 0} في انتظار · ${c.confirmed || 0} مؤكد`, true)}
          ${card('قادمة', nf.format(c.upcoming || 0), 'حجوزات لم تبدأ بعد')}
          ${card('العملاء', nf.format(c.customers || 0), 'عملاء مسجلون في الحجوزات')}
          ${card('إجمالي المبيعات', money(c.gross, c.currency), 'بدون الملغى')}
          ${card('عمولة المكتب', money(c.commission, c.currency), 'من فرق السعر على الحجوزات')}
        </div>` + recentPanel(d.recent);
    }
    return head('نظرة عامة على المورد', d.supplier && d.supplier.name, 'مباشر من الخادم')
      + `<div class="cards">
        ${card('الفنادق', nf.format(c.hotels || 0), `${c.published || 0} منشور`, true)}
        ${card('الغرف', nf.format(c.rooms || 0), 'أنواع غرف مسجلة')}
        ${card('الأسعار', nf.format(c.rates || 0), `فترات سعرية · ${c.cities || 0} مدينة`)}
      </div>` + topHotelsPanel(d.top_hotels);
  },

  hotelRooms(d) {
    const rows = (d.unit_types || []).map((t) => `<tr>
      <td class="strong">${esc(t.name_ar)}</td><td><span class="tag">${esc(t.code)}</span></td><td>${esc(t.category)}</td>
      <td class="num">${t.capacity_adults || 0}+${t.capacity_children || 0}</td>
      <td class="num">${t.size_sqm || '—'}</td><td class="num">${t.bedrooms || 0}</td>
      <td>${(t.units || []).map((u) => `<span class="tag">${esc(u.code)}</span>`).join(' ') || '—'}</td>
      <td>${badge(t.status)}</td></tr>`).join('');
    return head('الغرف وأنواعها', `${d.unit_types.length} نوع · ${d.units_total} وحدة`, '')
      + panel('أنواع الوحدات', d.unit_types.length + ' نوع', rows ? `<div class="scroll"><table><thead><tr><th>النوع</th><th>الكود</th><th>الفئة</th><th>السعة</th><th>المساحة</th><th>غرف نوم</th><th>الوحدات</th><th>الحالة</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لم تُضف أنواع وحدات بعد', 'أضف أنواع الغرف أولاً لتظهر الوحدات والأسعار والتوفر.', 'bed'));
  },

  hotelRates(d) {
    const rows = (d.rate_plans || []).map((p) => `<tr>
      <td class="strong">${esc(p.unit_type || p.name_ar)}</td><td>${esc(p.name_ar)}</td><td>${esc(p.mode)} · ${esc(p.meal_plan)}</td>
      <td class="num strong">${money(p.net_price, p.currency)}</td><td class="num">${p.weekend_price ? money(p.weekend_price, p.currency) : '—'}</td>
      <td class="num">${p.min_stay || 1}</td>
      <td class="tiny muted">${validity(p.valid_from, p.valid_to)}</td>
      <td>${badge(p.status)}</td>
      <td><button class="btn" data-act="rate" data-id="${p.id}" data-price="${p.net_price}">تعديل</button></td></tr>`).join('');
    return head('الأسعار', `${d.rate_plans.length} خطة سعر · عملة ${d.currency}`, `تجاوزات يومية: ${(d.day_overrides || []).length}`)
      + panel('خطط الأسعار', d.rate_plans.length, rows ? `<div class="scroll"><table><thead><tr><th>الوحدة</th><th>الخطة</th><th>النمط</th><th>سعر الليلة</th><th>نهاية الأسبوع</th><th>أقل إقامة</th><th>صلاحية</th><th>الحالة</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا خطط أسعار بعد', 'خطة السعر هي اللي تحدد سعر الليلة لكل نوع غرفة وفترات المواسم.', 'tag'));
  },

  availability(d) {
    const days = [];
    const start = new Date(d.from + 'T00:00:00');
    for (let i = 0; i < 14; i++) { const x = new Date(start); x.setDate(start.getDate() + i); days.push(x.toISOString().slice(0, 10)); }
    const map = {};
    (d.nights || []).forEach((n) => { map[n.unit_code + '|' + n.stay_date] = n.state; });
    const rows = (d.units || []).map((u) => `<tr><td class="strong">${esc(u.code)}</td>${days.map((day) => {
      const st = map[u.code + '|' + day];
      const cls = st === 'booked' ? 'background:#003399' : st === 'blocked' ? 'background:#c8102e' : st === 'held' ? 'background:#fdca00' : 'background:#e8eef8';
      return `<td style="padding:6px 4px"><div title="${day}${st ? ' · ' + st : ''}" style="height:22px;border-radius:5px;${cls}"></div></td>`;
    }).join('')}</tr>`).join('');
    const legend = `<div style="padding:12px 18px;display:flex;gap:16px;font-size:12px;color:#475569">
      <span><i style="display:inline-block;width:10px;height:10px;background:#003399;border-radius:3px"></i> محجوز</span>
      <span><i style="display:inline-block;width:10px;height:10px;background:#e8eef8;border-radius:3px"></i> متاح</span>
      <span><i style="display:inline-block;width:10px;height:10px;background:#fdca00;border-radius:3px"></i> محتجز</span>
      <span><i style="display:inline-block;width:10px;height:10px;background:#c8102e;border-radius:3px"></i> موقوف</span></div>`;
    return head('التوفر', `${d.from} إلى ${d.to}`, `${(d.nights || []).length} ليلة مسجلة`)
      + panel('مصفوفة التوفر — ١٤ يومًا', '', `<div class="panel-tools"><button class="btn btn-primary" data-act="block">إيقاف / فتح ليالي</button></div>` + legend + (rows ? `<div class="scroll"><table><thead><tr><th>الوحدة</th>${days.map((x) => `<th style="font-size:10.5px;padding:8px 4px">${dtShort(x)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا وحدات مسجّلة', 'سجّل وحدات الفندق عشان تظهر مصفوفة التوفر.', 'layers')));
  },

  bookings(d) {
    const rows = (d.bookings || []).map((b) => `<tr data-search="${esc(((b.reference || '') + ' ' + (b.customer_name || '') + ' ' + (b.customer_phone || '') + ' ' + (b.item_title || '') + ' ' + (b.status || '')).toLowerCase())}">
      <td class="strong num" style="direction:ltr;text-align:right">${esc(b.reference)}</td>
      <td class="item" title="${esc(b.item_title)}">${esc(b.item_title)}</td>
      <td>${esc(b.customer_name)}<div class="tiny muted" dir="ltr">${esc(b.customer_phone || b.customer_email || '')}</div></td>
      <td class="num">${range(b.check_in, b.check_out)}</td>
      <td class="num">${b.guests || 0}</td>
      <td class="num strong">${money(b.gross_amount, 'ج.م')}</td>
      <td>${stayBadge(b.status, b.stay_status)}</td>
      <td class="phcell" data-bid="${b.id}"><span class="tiny muted">…</span></td>
      <td><button class="btn" data-act="photos" data-id="${b.id}" data-ref="${esc(b.reference)}">صور</button></td></tr>`).join('');
    const tools = `<div class="panel-tools"><button class="btn btn-primary" data-act="booking-new">+ حجز جديد</button><span class="muted tiny">أي حجز بيتسجل هنا يظهر على الموقع فورًا</span></div>` + filterInput('tbl-bookings', 'ابحث بالمرجع أو اسم العميل أو الموبايل أو الوحدة') + '<span class="filter-note tiny muted"></span>';
    return head('الحجوزات', `${(d.bookings || []).length} حجز`, d.today ? 'اليوم ' + dt(d.today) : '')
      + panel('كل الحجوزات', (d.bookings || []).length, tools + (rows ? `<div class="scroll"><table id="tbl-bookings"><thead><tr><th>المرجع</th><th>الوحدة</th><th>العميل</th><th>الإقامة</th><th>أفراد</th><th>الإجمالي</th><th>الحالة</th><th>صور</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا توجد حجوزات', 'أول حجز يتعمل هيظهر هنا فورًا.')));
  },

  front(d) {
    const table = (list) => {
      const rows = (list || []).map((b) => `<tr><td class="strong num" style="direction:ltr;text-align:right">${esc(b.reference)}</td>
        <td>${esc(b.customer_name)}<div class="tiny muted" dir="ltr">${esc(b.customer_phone || '')}</div></td>
        <td class="item" title="${esc(b.item_title)}">${esc(b.item_title)}</td>
        <td class="num">${range(b.check_in, b.check_out)}</td>
        <td class="num">${b.guests || 0}</td>
        <td class="num strong">${money(b.gross_amount, 'ج.م')}</td>
        <td style="white-space:nowrap">${stayBadge(b.status, b.stay_status)}</td></tr>`).join('');
      return rows
        ? `<div class="scroll"><table><thead><tr><th>المرجع</th><th>العميل</th><th>الوحدة</th><th>الإقامة</th><th>أفراد</th><th>الإجمالي</th><th>الحالة</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : empty('لا حركة وصول أو مغادرة اليوم', 'حركة اليوم بتظهر هنا أول ما يحين موعد الوصول أو المغادرة.', 'door');
    };
    return head('الوصول والمغادرة', 'حركة اليوم', dt(new Date().toISOString().slice(0, 10)))
      + panel('وصول اليوم', (d.arrivals.bookings || []).length, table(d.arrivals.bookings))
      + panel('مغادرة اليوم', (d.departures.bookings || []).length, table(d.departures.bookings));
  },

  invoices(d) {
    const per = (d.settlement_periods || []).map((p) => `<tr><td class="num">${esc(p.statement_no || p.id)}</td><td class="num">${range(p.period_start, p.period_end)}</td><td class="num">${money(p.total_gross, 'ج.م')}</td><td class="num">${money(p.total_commission, 'ج.م')}</td><td class="num strong">${money(p.total_net, 'ج.م')}</td><td>${badge(p.status)}</td></tr>`).join('');
    const KIND_AR = { room: 'إقامة', extras: 'خدمات إضافية', fee: 'رسوم', refund: 'استرداد', tax: 'ضريبة', service: 'خدمة', discount: 'خصم' };
    const fol = (d.folio_lines || []).map((f) => `<tr><td class="num">#${esc(f.booking_id)}</td>
      <td>${esc(f.description_ar || KIND_AR[f.kind] || f.kind || '—')}</td>
      <td>${esc(KIND_AR[f.kind] || f.kind || '')}</td>
      <td class="num strong" style="color:${Number(f.amount) < 0 ? '#b91c1c' : '#0b1b33'}">${money(f.amount, f.currency || 'ج.م')}</td>
      <td>${f.voided_at ? badge('void') : badge('paid')}</td></tr>`).join('');
    return head('الفواتير والتسويات', 'كشوف التسوية وبنود الفوليو', '')
      + panel('كشوف التسوية', (d.settlement_periods || []).length, per ? `<table><thead><tr><th>الكشف</th><th>الفترة</th><th>الإجمالي</th><th>العمولة</th><th>الصافي</th><th>الحالة</th></tr></thead><tbody>${per}</tbody></table>` : empty('لا توجد كشوف تسوية بعد', 'الكشف بيتكوّن آليًا من الحجوزات المسددة.'))
      + panel('بنود الفوليو', (d.folio_lines || []).length, fol ? `<table><thead><tr><th>الحجز</th><th>البيان</th><th>النوع</th><th>المبلغ</th><th>الحالة</th></tr></thead><tbody>${fol}</tbody></table>` : empty('لا توجد بنود فوليو', ''));
  },

  occupancy(d) {
    const days = d.days || [];
    const totalSold = days.reduce((a, b) => a + (b.sold || 0), 0);
    const headHtml = head('تقارير الإشغال', 'شهر ' + d.month + ' · ' + d.units + ' وحدة', '');
    if (!totalSold) {
      return headHtml + panel('الإشغال اليومي', '', empty('لا توجد ليالي محجوزة في ' + d.month, 'أول ما يتم حجز ليالي على وحدات الفندق هتظهر هنا يوم بيوم.'));
    }
    return headHtml
      + panel('الإشغال اليومي', '', barChart(days.map((x) => ({ label: dtShort(x.date), v: x.occupancy })), { unit: '%' }));
  },

  customers(d) {
    const rows = (d.customers || []).map((c) => `<tr><td class="strong">${esc(c.customer_name)}</td><td dir="ltr">${esc(c.customer_email || '')}</td><td dir="ltr">${esc(c.customer_phone || '')}</td><td class="num">${c.bookings}</td><td class="num">${money(c.gross, 'ج.م')}</td><td class="num">${dt(c.last_stay)}</td></tr>`).join('');
    return head('العملاء', `${(d.customers || []).length} عميل`, '')
      + panel('عملاء المكتب', (d.customers || []).length, rows ? `<div class="scroll"><table><thead><tr><th>الاسم</th><th>البريد</th><th>الهاتف</th><th>حجوزات</th><th>إجمالي</th><th>آخر إقامة</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا يوجد عملاء بعد', 'أي حجز جديد بيضيف العميل هنا.'));
  },

  commissions(d) {
    const lines = d.lines || [];
    const isCancelled = (l) => String(l.status || '').toLowerCase() === 'cancelled';
    const counted = lines.filter((l) => !isCancelled(l));
    const voided = lines.filter(isCancelled);
    const sum = (arr) => arr.reduce((a, l) => a + (Number(l.markup_amount) || 0), 0);
    const countedTotal = sum(counted);
    const voidedTotal = sum(voided);
    const rows = lines.map((l) => `<tr${isCancelled(l) ? ' class="is-void"' : ''}><td class="strong num" style="direction:ltr;text-align:right">${esc(l.reference)}</td><td>${esc(l.item_title)}</td><td class="num">${money(l.gross_amount, 'ج.م')}</td><td class="num">${money(l.net_amount, 'ج.م')}</td><td class="num strong">${money(l.markup_amount, 'ج.م')}</td><td class="num">${l.rate_percent || 0}%</td><td>${badge(l.status)}</td></tr>`).join('');
    const note = voided.length
      ? `<div class="tiny muted" style="margin:0 0 10px">الإجمالي المعتمد ${money(countedTotal, 'ج.م')} من ${counted.length} حجزًا. مستبعد: ${voided.length} حجزًا ملغيًا بقيمة ${money(voidedTotal, 'ج.م')} — ظاهرة في الجدول بعلامة «ملغي» ومش محتسبة في الإجمالي.</div>`
      : `<div class="tiny muted" style="margin:0 0 10px">الإجمالي المعتمد ${money(countedTotal, 'ج.م')} من ${counted.length} حجزًا، وكلها محتسبة.</div>`;
    return head('العمولات', 'فرق السعر على حجوزات المكتب', 'الإجمالي المعتمد: ' + money(countedTotal, 'ج.م'))
      + panel('تفصيل العمولات', lines.length, note + (rows ? `<div class="scroll"><table><thead><tr><th>المرجع</th><th>الوحدة</th><th>الإجمالي</th><th>الصافي</th><th>العمولة</th><th>النسبة</th><th>الحالة</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا توجد عمولات بعد', '')));
  },

  catalog(d) {
    const props = (d.properties || []).map((p) => `<tr><td class="strong">${esc(p.title_ar)}</td><td>${esc(p.neighborhood_ar || p.city || '')}</td><td>${esc(p.property_type || '')}</td><td class="num">${p.bedrooms || 0}</td><td class="num">${p.guests_max || 0}</td><td class="num strong">${money(p.price_daily_egp, 'ج.م')}</td><td>${p.is_published ? badge('published') : badge('draft')}</td><td><button class="btn" data-act="booking-new">احجز</button></td></tr>`).join('');
    const hotels = (d.hotels || []).map((h) => `<tr><td class="strong">${esc(h.name_ar)}</td><td>${esc(h.area_ar || '')} · ${esc(h.city_ar || '')}</td><td class="num">${h.rooms}</td><td class="num strong">${h.min_price_egp ? money(h.min_price_egp, 'ج.م') : '—'}</td><td>${badge(h.availability === 'متاح' ? 'confirmed' : 'neutral')}</td></tr>`).join('');
    const fx = d.fx && d.fx.usd_egp ? `الأسعار كلها بالجنيه المصري · الدولار محوّل بسعر ${nf.format(d.fx.usd_egp)} ج.م (تحديث ${dt(d.fx.updated_at)})` : 'الأسعار كلها بالجنيه المصري';
    return head('الكتالوج المتاح', `${(d.properties || []).length} وحدة · ${(d.hotels || []).length} فندق`, fx)
      + panel('الوحدات المعروضة', (d.properties || []).length, props ? `<div class="scroll"><table><thead><tr><th>الوحدة</th><th>المنطقة</th><th>النوع</th><th>غرف</th><th>ضيوف</th><th>سعر الليلة</th><th>الحالة</th><th></th></tr></thead><tbody>${props}</tbody></table></div>` : empty('لا وحدات مسجّلة', 'سجّل وحدات الفندق عشان تظهر مصفوفة التوفر.', 'layers'))
      + panel('الفنادق', (d.hotels || []).length, hotels ? `<div class="scroll"><table><thead><tr><th>الفندق</th><th>المنطقة</th><th>غرف</th><th>أقل سعر</th><th>التوفر</th></tr></thead><tbody>${hotels}</tbody></table></div>` : empty('لا فنادق في الكتالوج', 'الفنادق اللي بتوردها هتظهر هنا مع حالة النشر وأقل سعر.', 'building'));
  },

  platformOverview(d) {
    const rows = (d.by_role || []).map((r) => `<tr><td class="strong">${esc(ROLE_LABEL[r.role] || r.role)}</td><td class="num">${r.c}</td><td class="num">${r.verified || 0}</td><td class="num">${r.reviewed || 0}</td><td class="num">${r.disabled || 0}</td></tr>`).join('');
    return head('لوحة مراجعة الحسابات', 'حسابات التطبيق حسب الدور', '')
      + `<div class="cards">
        ${card('في انتظار المراجعة', nf.format(d.pending_review || 0), 'بريد مؤكد ولم يُراجع', true)}
        ${card('جديد هذا الأسبوع', nf.format(d.new_this_week || 0), 'تسجيلات جديدة')}
      </div>`
      + panel('الحسابات حسب الدور', '', rows ? `<table><thead><tr><th>الدور</th><th>الإجمالي</th><th>بريد مؤكد</th><th>تمت مراجعته</th><th>موقوف</th></tr></thead><tbody>${rows}</tbody></table>` : empty('لا توجد حسابات بعد', ''));
  },

  accounts(d) {
    const list = d.accounts || [];
    const rows = list.map((a) => {
      const state = a.status === 'disabled' ? '<span class="badge cancelled">موقوف</span>'
        : !a.email_verified_at ? '<span class="badge pending">بريد غير مؤكد</span>'
        : a.reviewed_at ? '<span class="badge confirmed">تمت المراجعة</span>' : '<span class="badge gold">في انتظار المراجعة</span>';
      return `<tr>
        <td class="strong">${esc(a.label_ar || a.name)}</td>
        <td>${esc(ROLE_LABEL[a.role] || a.role)}</td>
        <td dir="ltr" class="tiny">${esc(a.email)}</td>
        <td dir="ltr" class="tiny">${esc(a.phone || '')}</td>
        <td class="tiny muted">${dt(a.created_at)}</td>
        <td>${state}</td>
        <td><div class="row-actions">
          ${(a.role === 'platform' || a.role === 'owner') ? '<span class="tiny muted">حساب منصة</span>' : ''}
          ${a.role !== 'platform' && a.role !== 'owner' && a.status !== 'disabled' && a.email_verified_at ? `<button class="btn" data-act="review" data-id="${a.id}" data-do="approve">اعتماد</button>` : ''}
          ${a.role !== 'platform' && a.role !== 'owner' && a.status !== 'disabled' ? `<button class="btn btn-danger" data-act="review" data-id="${a.id}" data-do="suspend">إيقاف</button>` : ''}
        </div></td></tr>`;
    }).join('');
    return head('مراجعة الحسابات', `${list.length} حساب`, '')
      + panel('الحسابات', list.length, rows ? `<div class="scroll"><table><thead><tr><th>المنشأة</th><th>الدور</th><th>البريد</th><th>الموبايل</th><th>تاريخ التسجيل</th><th>الحالة</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا حسابات بعد', 'كل تسجيل جديد بيظهر هنا للمراجعة والاعتماد.', 'shield'));
  },

  ownerOverview(d) {
    const rows = (d.recent || []).map((b) => `<tr><td class="strong num" style="direction:ltr;text-align:right">${esc(b.reference)}</td>
      <td class="item">${esc(b.item_title || '')}</td><td>${esc(b.customer_name || '')}</td>
      <td class="tiny muted" dir="ltr">${esc(b.check_in || '')} → ${esc(b.check_out || '')}</td>
      <td>${badge(b.status)}</td><td class="num strong">${money(b.gross_amount, 'EGP')}</td></tr>`).join('');
    const byRole = (d.by_role || []).map((r) => `<tr><td class="strong">${esc(ROLE_LABEL[r.role] || r.role)}</td>
      <td class="num">${nf.format(r.c || 0)}</td><td class="num">${nf.format(r.active || 0)}</td></tr>`).join('');
    return head('لوحة المالك — المنصة كاملة', 'كل الفنادق والوكلاء والموردين في شاشة واحدة', 'مباشر من الخادم')
      + `<div class="cards">
        ${card('الفنادق', nf.format(d.hotels || 0), `${nf.format(d.published || 0)} منشور على الموقع`, true, 'building')}
        ${card('أنواع الغرف', nf.format(d.rooms || 0), 'عبر كل الفنادق', false, 'bed')}
        ${card('فترات الأسعار', nf.format(d.rates || 0), 'سارية ومنتهية', false, 'tag')}
        ${card('الحجوزات', nf.format(d.bookings || 0), `${nf.format(d.pending || 0)} بانتظار التأكيد`, false, 'calendar')}
        ${card('إجمالي المبيعات', money(d.gross, d.currency || 'EGP'), 'بدون الحجوزات الملغاة', false, 'cash')}
      </div>`
      + panel('توزيع الحجوزات على المنصة', '', donut([
          { label: 'مؤكد', v: d.confirmed || 0, c: '#0f766e' },
          { label: 'بانتظار التأكيد', v: d.pending || 0, c: '#d97706' },
          { label: 'ملغي وأخرى', v: Math.max(0, (d.bookings || 0) - (d.confirmed || 0) - (d.pending || 0)), c: '#b91c1c' }
        ], d.bookings || 0))
      + panel('الحسابات حسب الدور', (d.by_role || []).length, byRole ? `<div class="scroll"><table><thead><tr><th>الدور</th><th>العدد</th><th>المفعّل</th></tr></thead><tbody>${byRole}</tbody></table></div>` : empty('لا حسابات بعد', 'كل تسجيل جديد بيظهر هنا للمراجعة والاعتماد.', 'shield'))
      + panel('أحدث الحجوزات على المنصة', (d.recent || []).length, rows ? `<div class="scroll"><table><thead><tr><th>المرجع</th><th>الوحدة</th><th>العميل</th><th>الفترة</th><th>الحالة</th><th>القيمة</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا حجوزات بعد', 'أول حجز يصلك هيظهر هنا بكل تفاصيله، مع صور الوحدة وحالة السداد.', 'calendar'));
  },

  ownerHotels(d) {
    const list = d.hotels || [];
    const rows = list.map((h) => `<tr data-search="${esc(((h.name_ar || '') + ' ' + (h.city_ar || '') + ' ' + (h.area_ar || '')).toLowerCase())}">
      <td class="strong">${esc(h.name_ar)}</td>
      <td>${esc(h.area_ar || '')} · ${esc(h.city_ar || '')}</td>
      <td class="num">${h.stars ? nf.format(h.stars) + ' ★' : '<span class="tiny muted">غير مصنّف</span>'}</td>
      <td class="num">${nf.format(h.rooms || 0)}</td>
      <td class="num">${nf.format(h.rates || 0)}</td>
      <td class="num strong">${h.from_price_egp ? money(h.from_price_egp, 'ج.م') : (h.from_price ? money(h.from_price, 'ج.م') : '—')}</td>
      <td>${badge(h.is_published ? 'published' : 'draft')}</td>
      <td class="tiny muted">${esc(h.source_name || '')}</td></tr>`).join('');
    return head('كل الفنادق على المنصة', `${list.length} فندق`, 'عرض فقط — التعديل من حساب المورد أو الفندق')
      + panel('الفنادق', list.length, filterInput('tbl-owner-hotels', 'ابحث باسم الفندق أو المدينة') + '<span class="filter-note tiny muted"></span>'
        + (rows ? `<div class="scroll"><table id="tbl-owner-hotels"><thead><tr><th>الفندق</th><th>المنطقة</th><th>النجوم</th><th>غرف</th><th>فترات سعر</th><th>من سعر</th><th>النشر</th><th>المصدر</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا فنادق في الكتالوج', 'الفنادق اللي بتوردها هتظهر هنا مع حالة النشر وأقل سعر.', 'building')));
  },

  ownerRates(d) {
    const list = d.rates || [];
    const rows = list.map((r) => `<tr data-search="${esc(((r.hotel || '') + ' ' + (r.room || '') + ' ' + (r.city_ar || '')).toLowerCase())}">
      <td class="strong">${esc(r.hotel)}</td><td>${esc(r.room)}</td><td class="tiny muted">${esc(r.city_ar || '')}</td>
      <td class="num">${validity(r.valid_from, r.valid_to)}</td>
      <td class="num strong">${money(r.price_single, r.currency)}</td>
      <td class="num">${r.price_double ? money(r.price_double, r.currency) : '<span class="tiny muted">= فردي</span>'}</td>
      <td class="num">${r.price_triple ? money(r.price_triple, r.currency) : '<span class="tiny muted">= مزدوج</span>'}</td></tr>`).join('');
    return head('كل الأسعار على المنصة', `${list.length} فترة سعرية — أحدث 400`, 'عرض فقط')
      + panel('فترات الأسعار', list.length, filterInput('tbl-owner-rates', 'ابحث بالفندق أو الغرفة أو المدينة') + '<span class="filter-note tiny muted"></span>'
        + (rows ? `<div class="scroll"><table id="tbl-owner-rates"><thead><tr><th>الفندق</th><th>الغرفة</th><th>المدينة</th><th>الفترة</th><th>فردي</th><th>مزدوج</th><th>ثلاثي</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا أسعار بعد', 'أضف فترة سعرية لكل غرفة عشان تظهر في الكتالوج.', 'tag')));
  },

  supHotels(d) {
    const rows = (d.hotels || []).map((h) => `<tr><td class="strong">${esc(h.name_ar)}</td><td class="tiny muted" dir="ltr">${esc(h.name_en || '')}</td><td>${esc(h.area_ar || '')} · ${esc(h.city_ar || '')}</td><td class="num">${h.rooms}</td><td class="num strong">${h.min_price ? money(h.min_price, h.currency) : '—'}</td><td>${badge(h.is_published ? 'published' : 'draft')}</td><td class="tiny muted">${dt(h.updated_at)}</td>
      <td><button class="btn" data-act="sup-hotel" data-id="${h.id}" data-avail="${esc(h.availability || '')}" data-pub="${h.is_published ? 1 : 0}">التوفر والنشر</button></td></tr>`).join('');
    const avail = [...new Set((d.hotels || []).map((h) => h.availability).filter(Boolean))];
    S.supAvail = avail;
    return head('الفنادق الموردة', `${(d.hotels || []).length} فندق`, '')
      + panel('الفنادق', (d.hotels || []).length, rows ? `<div class="scroll"><table><thead><tr><th>الفندق</th><th>الاسم بالإنجليزية</th><th>المنطقة</th><th>غرف</th><th>أقل سعر</th><th>النشر</th><th>آخر تحديث</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا فنادق في الكتالوج', 'الفنادق اللي بتوردها هتظهر هنا مع حالة النشر وأقل سعر.', 'building'));
  },

  supRooms(d) {
    const NA = '<span class="tiny muted">غير محدد</span>';
    const rows = (d.rooms || []).map((r) => `<tr data-search="${esc(((r.hotel || '') + ' ' + (r.name_ar || '') + ' ' + (r.name_en || '')).toLowerCase())}"><td class="strong">${esc(r.hotel)}</td><td>${esc(r.name_ar)} <span class="tiny muted" style="direction:ltr">#${r.id}</span></td><td class="tiny muted" dir="ltr">${esc(r.name_en || '')}</td><td class="num">${r.capacity ? nf.format(r.capacity) + ' ضيوف' : NA}</td><td class="num">${r.size_sqm ? nf.format(r.size_sqm) + ' م²' : NA}</td><td>${r.view_ar ? esc(r.view_ar) : NA}</td></tr>`).join('');
    const gaps = (d.rooms || []).filter((r) => !r.capacity || !r.size_sqm || !r.view_ar).length;
    const note = gaps ? `<div class="tiny muted" style="margin:0 0 10px">${gaps} غرفة من ${(d.rooms || []).length} بياناتها ناقصة في المصدر (السعة أو المساحة أو الإطلالة). الأسماء المتشابهة مميزة بكود الغرفة.</div>` : '';
    return head('الغرف', `${(d.rooms || []).length} غرفة`, '')
      + panel('الغرف', (d.rooms || []).length, note + filterInput('tbl-sup-rooms', 'ابحث بالفندق أو الغرفة') + '<span class="filter-note tiny muted"></span>'
        + (rows ? `<div class="scroll"><table id="tbl-sup-rooms"><thead><tr><th>الفندق</th><th>الغرفة</th><th>بالإنجليزية</th><th>السعة</th><th>المساحة</th><th>الإطلالة</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا توجد غرف', '')));
  },

  conflicts(d) {
    const fails = d.fails || [];
    const queued = d.queued || [];
    const when = (t) => { try { return new Date(t).toLocaleString(LOC, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return '—'; } };
    const rows = fails.map((f) => `<tr>
      <td class="strong">${esc(f.label || f.params)}</td>
      <td class="tiny muted" dir="ltr">${esc(f.params)}</td>
      <td>${esc(f.error || 'مرفوض')}</td>
      <td class="tiny muted">${when(f.at)}</td>
      <td>
        <button class="btn" data-act="conf-retry" data-id="${esc(f.id)}">إعادة المحاولة</button>
        <button class="btn btn-danger" data-act="conf-drop" data-id="${esc(f.id)}">حذف</button>
      </td></tr>`).join('');
    const qrows = queued.map((q) => `<tr><td class="strong">${esc(q.label || q.params)}</td><td class="tiny muted" dir="ltr">${esc(q.params)}</td><td class="tiny muted">${when(q.at)}</td></tr>`).join('');
    return head('التعارضات والمزامنة', fails.length ? `${fails.length} تعديل مرفوض` : 'مفيش تعارضات', 'التعديل المرفوض بيظهر هنا ومش بيتطبق على السيرفر')
      + panel('تعديلات مرفوضة', fails.length, rows ? `<div class="scroll"><table><thead><tr><th>العملية</th><th>الطلب</th><th>سبب الرفض</th><th>الوقت</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('مفيش تعارضات', 'كل التعديلات اللي عملتها اتطابقت على السيرفر.'))
      + panel('في انتظار المزامنة', queued.length, qrows ? `<div class="scroll"><table><thead><tr><th>العملية</th><th>الطلب</th><th>الوقت</th></tr></thead><tbody>${qrows}</tbody></table></div>` : empty('الطابور فاضي', 'مفيش تعديلات محفوظة محليًا.'));
  },

  supRates(d) {
    const rows = (d.rates || []).map((r) => `<tr data-search="${esc(((r.hotel || '') + ' ' + (r.room || '') + ' ' + (r.valid_from || '') + ' ' + (r.valid_to || '') + ' ' + (r.currency || '')).toLowerCase())}"><td class="strong">${esc(r.hotel)}</td><td>${esc(r.room)}</td><td class="num" style="font-variant-numeric:tabular-nums">${validity(r.valid_from, r.valid_to)}</td><td class="num strong">${money(r.price_single, r.currency)}</td><td>${r.valid_to && r.valid_to < new Date().toISOString().slice(0,10) ? badge('expired') : badge('active')}</td><td class="num">${r.price_double ? money(r.price_double, r.currency) : '<span class="tiny muted">= فردي</span>'}</td><td class="num">${r.price_triple ? money(r.price_triple, r.currency) : '<span class="tiny muted">= مزدوج</span>'}</td>
      <td><button class="btn" data-act="sup-rate" data-room="${r.room_id}" data-from="${esc(r.valid_from)}" data-to="${esc(r.valid_to || '')}" data-s="${r.price_single || ''}" data-d="${r.price_double || ''}" data-t="${r.price_triple || ''}" data-cur="${esc(r.currency || 'EGP')}">تعديل</button></td></tr>`).join('');
    return head('الأسعار', `${(d.rates || []).length} فترة سعرية — بنعرض أحدث 500`, 'اضغط «تعديل» لتغيير سعر الفترة — بيتزامن مع الموقع فورًا')
      + panel('فترات الأسعار', (d.rates || []).length, filterInput('tbl-rates', 'ابحث بالفندق أو الغرفة أو التاريخ') + '<span class="filter-note tiny muted"></span>' + (rows ? `<div class="scroll"><table id="tbl-rates"><thead><tr><th>الفندق</th><th>الغرفة</th><th>الفترة</th><th>فردي</th><th>مزدوج</th><th>ثلاثي</th><th>الحالة</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('لا أسعار بعد', 'أضف فترة سعرية لكل غرفة عشان تظهر في الكتالوج.', 'tag')));
  }
};

function drawBars(d) {
  const bars = document.getElementById('bars');
  if (!bars) return;
  const max = Math.max(1, ...Array.from(bars.children).map((b) => Number(b.dataset.h || 0)));
  Array.from(bars.children).forEach((b) => { b.style.height = Math.max(2, (Number(b.dataset.h || 0) / max) * 140) + 'px'; });
}

/* ----------------------------------------------------------------- boot */
async function logout(silent) {
  try { if (S.token) await window.xt.api({ params: 'r=auth/logout', method: 'POST', token: S.token }); } catch (e) {}
  await window.xt.session.clear();
  S.token = null; S.user = null; S.role = null; S.scope = null; S.view = null;
  if (S.timer) clearInterval(S.timer);
  $('shell').hidden = true; $('login').hidden = false;
  if (!silent) { $('password').value = ''; }
}

async function boot() {
  const info = await window.xt.info();
  $('appVersion').textContent = 'الإصدار ' + info.version;
  $('openSite').addEventListener('click', () => window.xt.openExternal('https://xtravel.rf.gd/'));
  $('togglePw').addEventListener('click', () => {
    const p = $('password'); const on = p.type === 'password';
    p.type = on ? 'text' : 'password'; $('togglePw').textContent = on ? 'إخفاء' : 'إظهار';
  });
  $('loginForm').addEventListener('submit', (e) => { e.preventDefault(); doLogin($('email').value.trim(), $('password').value); });
  $('logoutBtn').addEventListener('click', () => logout(false));
  wireSignup();
  $('updateBtn').addEventListener('click', async () => {
    $('userMenu').hidden = true;
    toast('بنتحقق من التحديثات…', false);
    const r = await window.xt.update.check();
    if (!r.ok) { toast('تعذر التحقق من التحديثات (' + (r.reason || 'غير معروف') + ')', true); return; }
    if (!r.update) { toast('انت على آخر إصدار (' + r.current + ')', false); return; }
    if (r.belowMinimum) { toast('الإصدار اللي عندك أقدم من الحد الأدنى المسموح — لازم تحدّث.', true); }
    const u = r.update;
    if (!confirm(`في إصدار جديد ${u.version} (عندك ${r.current}). تحمله دلوقتي؟`)) return;
    toast('بنزّل التحديث…', false);
    const d = await window.xt.update.download(u);
    if (d.ok) toast('التحديث اتحمّل: ' + d.path + ' — شغّله لتثبيت النسخة الجديدة.', false);
    else toast('فشل تحميل التحديث (' + d.error + ')', true);
  });
  $('modalClose').addEventListener('click', closeModal);
  $('modalCancel').addEventListener('click', closeModal);
  $('modalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!modalSubmit) return;
    const data = {};
    new FormData(e.target).forEach((v, k) => { data[k] = v; });
    $('modalSave').disabled = true;
    try { await modalSubmit(data); } finally { $('modalSave').disabled = false; }
  });
  $('queueBadge').addEventListener('click', () => {
    const fails = readFail();
    if (!fails.length) return;
    const lines = fails.map((f) => `• ${f.label}: ${f.error}`).join('\n');
    if (confirm('عمليات مرفوضة من الخادم:\n' + lines + '\n\nتحذفها من القائمة؟')) ACTIONS['queue-clear']();
  });
  $('refreshBtn').addEventListener('click', () => { if (S.view) loadView(S.view, false); });
  document.addEventListener('input', (e) => { if (e.target && e.target.classList && e.target.classList.contains('filter-input')) applyFilter(e.target); });
  if (window.xt.onUpdateReady) window.xt.onUpdateReady((info) => toast('التحديث ' + (info && info.version ? info.version : '') + ' اتنزّل — هيتثبت لما تقفل البرنامج', false));
  $('userBtn').addEventListener('click', () => { $('userMenu').hidden = !$('userMenu').hidden; });
  document.addEventListener('click', (e) => { if (!e.target.closest('.user-menu')) $('userMenu').hidden = true; });

  // connection check on the login screen
  try {
    const r = await window.xt.api({ params: 'r=me' });
    const ok = r.status === 401 || r.status === 200;
    $('netDot').className = 'dot ' + (ok ? 'ok' : 'bad');
    $('netText').textContent = ok ? 'متصل بخادم اكسترافل' : 'الخادم لا يستجيب';
  } catch (e) { $('netDot').className = 'dot bad'; $('netText').textContent = 'تعذر الاتصال بالخادم'; }

  const saved = await window.xt.session.get();
  if (saved && saved.token) {
    S.token = saved.token; S.user = saved.user; S.role = saved.role; S.scope = saved.scope;
    try { await api('r=me'); await bootShell(); } catch (e) { await logout(true); }
  }
}

/* headless capture hook used by the build check */
window.__xtAuto = async ({ email, password, view, act }) => {
  if (!email) {
    if (act === 'update') { return JSON.stringify(await window.xt.update.check()); }
    if (act === 'signup') { await new Promise((r) => setTimeout(r, 600)); document.getElementById('openSignup').click(); return 'signup'; }
    return false;
  }
  $('email').value = email; $('password').value = password;
  await doLogin(email, password);
  if (view) { await openView(view); }
  if (act) { await new Promise((r) => setTimeout(r, 900)); return await window.__xtAct(act); }
  return true;
};

/* scripted UI actions used by the build check (not shown to users) */
window.__xtAct = async (act) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (act === 'book') {
    const btn = document.querySelector('[data-act="booking-new"]');
    if (!btn) return 'no-button';
    btn.click(); await wait(1400);
    const f = document.getElementById('modalForm');
    const set = (n, v) => { const el = f.querySelector(`[name="${n}"]`); if (el) el.value = v; };
    set('customer_name', 'اختبار Instinct'); set('customer_phone', '01000000000');
    set('check_in', '2027-11-05'); set('check_out', '2027-11-07'); set('guests', '2');
    f.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await wait(4000);
    return 'booked';
  }
  if (act === 'offlineq') {
    S.offline = true;
    const before = readQ().length;
    await send('r=hotel/rate/set', { rate_plan_id: 1, net_price: 1234 }, 'اختبار أوفلاين');
    const q = readQ();
    S.offline = false;
    const info = JSON.stringify({ before, after: q.length, last: q[q.length - 1] && q[q.length - 1].label, fail: readFail().length });
    writeQ([]); refreshQueueBadge();
    return info;
  }
  if (act === 'modal') {
    const btn = document.querySelector('[data-act="booking-new"]');
    if (btn) { btn.click(); await wait(1400); }
    return 'modal';
  }
  return 'noop';
};

boot();
