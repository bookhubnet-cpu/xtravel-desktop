/* Tauri bridge: same window.xt surface the renderer already uses. */
(function () {
  const invoke = (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke)
    ? window.__TAURI__.core.invoke
    : async () => { throw new Error('tauri bridge missing'); };
  window.xt = {
    api: (req) => invoke('api_call', { req: {
      params: req && req.params ? String(req.params) : '',
      method: (req && req.method) || 'GET',
      body: req && req.body ? req.body : null,
      token: req && req.token ? req.token : null
    } }),
    media: (url, token) => invoke('media_get', { req: { url: String(url || ''), token: token || null } }),
    session: {
      get: () => invoke('session_get'),
      set: (d) => invoke('session_set', { data: d }),
      clear: () => invoke('session_clear')
    },
    info: () => invoke('app_info'),
    openExternal: (u) => invoke('open_external', { url: String(u || '') }),
    update: {
      check: async () => ({ ok: false, reason: 'disabled_in_light_build' }),
      download: async () => ({ ok: false, reason: 'disabled_in_light_build' })
    }
  };
})();
