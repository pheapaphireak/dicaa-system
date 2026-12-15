(function () {
  if (typeof window.google !== 'undefined' && window.google.script) return;

  // ដាក់ Web App URL (/exec) របស់អ្នកនៅត្រង់នេះ (fallback សម្រាប់ប្រើ local ពេលមិនមាន /api/config)៖
  const DEFAULT_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbxol-3cAnDFOFvZdkk99X7qcRaxRGsOlfQgC_3C0qj3eyE6kMPl77in1cjjT6-0am1Iyg/exec';
  const URL_CACHE_KEY = 'moeys_gas_url_v1';
  let resolvedWebAppUrl = '';
  let configPromise = null;

  try {
    resolvedWebAppUrl = sessionStorage.getItem(URL_CACHE_KEY) || '';
  } catch (_) {}

  function getWebAppUrl() {
    if (resolvedWebAppUrl) return Promise.resolve(resolvedWebAppUrl);

    // If a valid default URL is configured, use it immediately without blocking on /api/config,
    // and refresh /api/config in the background in case Vercel overrides WEB_BASE_URL.
    if (DEFAULT_WEB_APP_URL && !DEFAULT_WEB_APP_URL.includes('YOUR_WEB_APP_URL_HERE')) {
      resolvedWebAppUrl = DEFAULT_WEB_APP_URL;
      if (!configPromise) {
        configPromise = fetch('/api/config', { cache: 'no-store' })
          .then(res => (res.ok ? res.json() : null))
          .then(cfg => {
            if (cfg && cfg.webAppUrl) {
              resolvedWebAppUrl = cfg.webAppUrl;
              try { sessionStorage.setItem(URL_CACHE_KEY, resolvedWebAppUrl); } catch (_) {}
            }
          })
          .catch(() => {});
      }
      return Promise.resolve(resolvedWebAppUrl);
    }

    if (configPromise) return configPromise;

    configPromise = (async () => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 1200) : null;
      try {
        const res = await fetch('/api/config', {
          cache: 'no-store',
          signal: controller ? controller.signal : undefined
        });
        if (res.ok) {
          const cfg = await res.json();
          if (cfg && cfg.webAppUrl) {
            resolvedWebAppUrl = cfg.webAppUrl;
          }
        }
      } catch (_) {
      } finally {
        if (timer) clearTimeout(timer);
      }

      if (!resolvedWebAppUrl) resolvedWebAppUrl = DEFAULT_WEB_APP_URL;
      try {
        sessionStorage.setItem(URL_CACHE_KEY, resolvedWebAppUrl);
      } catch (_) {}
      return resolvedWebAppUrl;
    })();

    return configPromise;
  }

  // Pre-warm config immediately while the rest of the page parses
  getWebAppUrl();

  let state = {
    offices: [],
    meetingTypes: [],
    records: [],
    adminUsers: []
  };

  const TOKEN_CACHE_KEY = 'moeys_ic_token_v1';

  function getSessionToken() {
    try { return localStorage.getItem(TOKEN_CACHE_KEY) || ''; } catch (_) { return ''; }
  }

  function setSessionToken(token) {
    try {
      if (token) localStorage.setItem(TOKEN_CACHE_KEY, token);
      else localStorage.removeItem(TOKEN_CACHE_KEY);
    } catch (_) {}
  }

  async function requestGet(paramsObj) {
    const webAppUrl = await getWebAppUrl();
    if (!webAppUrl || webAppUrl.includes('YOUR_WEB_APP_URL_HERE')) {
      throw new Error('សូមដាក់ Web App URL (/exec) ពិតរបស់អ្នកក្នុង WEB_APP_URL ជាមុនសិន។');
    }
    const token = getSessionToken();
    const fullParams = token ? { ...paramsObj, token } : paramsObj;
    const qs = new URLSearchParams(fullParams).toString();
    const res = await fetch(`${webAppUrl}?${qs}`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Failed to fetch from Sheet');
    return data;
  }

  async function requestPost(action, payload) {
    const webAppUrl = await getWebAppUrl();
    if (!webAppUrl || webAppUrl.includes('YOUR_WEB_APP_URL_HERE')) {
      throw new Error('សូមដាក់ Web App URL (/exec) ពិតរបស់អ្នកក្នុង WEB_APP_URL ជាមុនសិន។');
    }
    const token = getSessionToken();
    const res = await fetch(webAppUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token, data: payload })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Failed to write to Sheet');
    return data;
  }

  function buildRunner() {
    let onSuccess = null;
    let onFailure = null;

    const runner = {
      withSuccessHandler(cb) { onSuccess = cb; return runner; },
      withFailureHandler(cb) { onFailure = cb; return runner; },

      getPublicConfig() {
        requestGet({ action: 'getPublicConfig' })
          .then(d => {
            state.offices = d.offices || [];
            if (onSuccess) {
              onSuccess({
                offices: state.offices,
                logoDataUrl: d.logoDataUrl || ''
              });
            }
          })
          .catch(err => onFailure && onFailure(err));
      },

      loginUser(username, password) {
        requestPost('loginUser', { username, password })
          .then(res => {
            const token = res.token || (res.user && res.user.sessionToken) || '';
            if (token) setSessionToken(token);
            onSuccess && onSuccess(res.user);
          })
          .catch(err => onFailure && onFailure(err));
      },

      logoutUser() {
        const token = getSessionToken();
        setSessionToken('');
        if (token) {
          requestPost('logoutUser', { token }).catch(() => {});
        }
        onSuccess && onSuccess();
      },

      getFastStartupData(username) {
        requestGet({ action: 'getFastStartupData', username: username || '' })
          .then(d => {
            state.offices = d.offices || state.offices;
            state.meetingTypes = d.meetingTypes || state.meetingTypes;
            state.records = d.records || state.records;
            state.adminUsers = d.adminUsers || state.adminUsers;

            const profile = d.profile || {
              username,
              fullName: username,
              office: state.offices[0] || '',
              role: 'User',
              email: '',
              avatarUrl: ''
            };

            if (onSuccess) {
              onSuccess({
                profile,
                offices: state.offices,
                meetingTypes: state.meetingTypes,
                records: state.records,
                adminUsers: state.adminUsers
              });
            }
          })
          .catch(err => onFailure && onFailure(err));
      },

      getMeetingData(username) {
        requestGet({ action: 'getMeetingData', username: username || '' })
          .then(d => {
            state.records = d.records || [];
            if (onSuccess) {
              onSuccess({
                offices: d.offices || state.offices,
                meetingTypes: d.meetingTypes || state.meetingTypes,
                records: state.records
              });
            }
          })
          .catch(err => onFailure && onFailure(err));
      },

      submitMeetingRecord(payload) {
        requestPost('submitMeetingRecord', payload)
          .then(() => onSuccess && onSuccess())
          .catch(err => onFailure && onFailure(err));
      },

      updateMeetingRecord(payload) {
        requestPost('updateMeetingRecord', payload)
          .then(() => onSuccess && onSuccess())
          .catch(err => onFailure && onFailure(err));
      },

      deleteMeetingRecord(rowIndex, username) {
        requestPost('deleteMeetingRecord', { rowIndex, username })
          .then(() => onSuccess && onSuccess())
          .catch(err => onFailure && onFailure(err));
      },

      getAllUsersForAdmin() {
        onSuccess && onSuccess(state.adminUsers);
      },

      updateOwnProfile(payload) {
        requestPost('updateOwnProfile', payload)
          .then(res => onSuccess && onSuccess(res.user))
          .catch(err => onFailure && onFailure(err));
      },

      changeOwnPassword(username, oldPw, newPw) {
        requestPost('changeOwnPassword', { username, oldPw, newPw })
          .then(() => onSuccess && onSuccess())
          .catch(err => onFailure && onFailure(err));
      },

      registerUser(payload) {
        requestPost('registerUser', payload)
          .then(res => {
            const token = res.token || (res.user && res.user.sessionToken) || '';
            if (token) setSessionToken(token);
            onSuccess && onSuccess(res.user);
          })
          .catch(err => onFailure && onFailure(err));
      },

      sendPasswordResetOtp(email) {
        requestPost('sendPasswordResetOtp', { email })
          .then(res => onSuccess && onSuccess(res))
          .catch(err => onFailure && onFailure(err));
      },

      resetPasswordWithOtp(email, otp, newPassword) {
        requestPost('resetPasswordWithOtp', { email, otp, newPassword })
          .then(() => onSuccess && onSuccess())
          .catch(err => onFailure && onFailure(err));
      },

      adminCreateUser(adminUsername, userData) {
        requestPost('adminCreateUser', { adminUsername, userData })
          .then(() => onSuccess && onSuccess())
          .catch(err => onFailure && onFailure(err));
      },

      updateUserRoleByAdmin(adminUsername, targetUsername, newRole) {
        requestPost('updateUserRoleByAdmin', { adminUsername, targetUsername, newRole })
          .then(() => onSuccess && onSuccess())
          .catch(err => onFailure && onFailure(err));
      },

      adminDeleteUser(adminUsername, targetUsername) {
        requestPost('adminDeleteUser', { adminUsername, targetUsername })
          .then(() => onSuccess && onSuccess())
          .catch(err => onFailure && onFailure(err));
      },

      triggerManualBackup(adminUsername) {
        requestPost('triggerManualBackup', { adminUsername })
          .then(res => onSuccess && onSuccess(res))
          .catch(err => onFailure && onFailure(err));
      },

      setupWeeklyAutoBackupTrigger(adminUsername) {
        requestPost('setupWeeklyAutoBackupTrigger', { adminUsername })
          .then(() => onSuccess && onSuccess())
          .catch(err => onFailure && onFailure(err));
      }
    };

    return runner;
  }

  window.google = {
    script: {
      get run() { return buildRunner(); }
    }
  };
})();