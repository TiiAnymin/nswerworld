(() => {
  'use strict';

  const CONFIG = window.NSWER_CLOUDBASE_CONFIG || {};
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const AVATARS = Array.from({ length: 6 }, (_, i) => `avatar-${String(i + 1).padStart(2, '0')}`);
  const PHOTO_FAVORITES_KEY = 'nswerworld-photo-favorites-v1';
  const VIDEO_FAVORITES_KEY = 'nswerworld-video-favorites-v1';

  let app = null;
  let auth = null;
  let db = null;
  let currentUser = null;
  let currentSession = null;
  let profile = null;
  let pendingSignupVerify = null;
  let pendingResetVerify = null;
  let pendingPage = 'personal';
  let selectedAvatar = 'avatar-01';
  let notificationRows = [];
  let favoriteKind = 'photo';
  let favoriteRows = { photo: new Set(), video: new Set() };
  let codeCountdown = null;

  const modal = $('#auth-modal');
  const configWarning = $('#auth-config-warning');

  function toast(message) {
    const el = $('.toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function setMessage(id, message, type = '') {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('is-error', type === 'error');
    el.classList.toggle('is-success', type === 'success');
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function isConfigured() {
    return Boolean(window.cloudbase && CONFIG.envId && CONFIG.publishableKey);
  }

  function requireConfigured() {
    if (!isConfigured() || !auth || !db) {
      if (configWarning) configWarning.hidden = false;
      toast('账号服务尚未完成 CloudBase 配置');
      return false;
    }
    if (configWarning) configWarning.hidden = true;
    return true;
  }

  function passwordIsValid(password) {
    if (password.length < 8 || password.length > 32) return false;
    const groups = [/[A-Z]/.test(password), /[a-z]/.test(password), /\d/.test(password), /[^A-Za-z0-9]/.test(password)];
    return groups.filter(Boolean).length >= 3;
  }

  function nicknameIsValid(nickname) {
    const clean = nickname.trim();
    return clean.length >= 2 && clean.length <= 16 && !/[\u0000-\u001f]/.test(clean);
  }

  function avatarUrl(key = 'avatar-01') {
    return `assets/avatars/${AVATARS.includes(key) ? key : 'avatar-01'}.webp`;
  }

  function setAuthenticatedUi() {
    const button = $('[data-action="personal"]');
    if (button) {
      button.classList.toggle('is-authenticated', Boolean(currentUser));
      button.title = currentUser && profile?.nickname ? `个人中心 · ${profile.nickname}` : '个人中心';
      button.setAttribute('aria-label', button.title);
    }
    window.NSWERUploads.setSession(currentUser && currentSession ? currentUser.id : null, app, db);
    const info = $('[data-action="information"]');
    if (info) info.classList.toggle('has-notifications', Boolean(notificationRows.length));
  }

  function initCloudBase() {
    if (!isConfigured()) return false;
    try {
      app = window.cloudbase.init({
        env: CONFIG.envId,
        region: CONFIG.region || 'ap-shanghai',
        accessKey: CONFIG.publishableKey,
        auth: { detectSessionInUrl: false }
      });
      auth = app.auth;
      db = app.rdb();
      if (auth?.onAuthStateChange) {
        auth.onAuthStateChange((event, session) => {
          if (event === 'SIGNED_OUT') {
            currentUser = null;
            currentSession = null;
            profile = null;
            notificationRows = [];
            setAuthenticatedUi();
            if (location.hash !== '#home') window.setPage?.('home');
          } else if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED' || event === 'SIGNED_IN') {
            if (session?.user && !session.user.is_anonymous) {
              currentSession = session;
              currentUser = session.user;
              setAuthenticatedUi();
            }
          }
        });
      }
      return true;
    } catch (error) {
      console.error('[NSWERworld] CloudBase initialization failed:', error);
      return false;
    }
  }

  function openAuth(view = 'login', nextPage = 'personal') {
    pendingPage = nextPage || 'personal';
    if (!modal) return;
    if (currentUser) {
      window.setPage?.(pendingPage);
      return;
    }
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('auth-open');
    showAuthView(view);
    if (!isConfigured() && configWarning) configWarning.hidden = false;
    const focusTarget = view === 'register' ? $('#register-email') : $('#login-email');
    setTimeout(() => focusTarget?.focus(), 80);
  }

  function closeAuth() {
    modal?.classList.remove('is-open');
    modal?.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('auth-open');
    pendingSignupVerify = null;
    pendingResetVerify = null;
    if (!currentUser && pendingPage !== 'home') {
      pendingPage = 'home';
      window.setPage?.('home');
    }
  }

  function showAuthView(view) {
    $$('.auth-switch').forEach(button => button.classList.toggle('active', button.dataset.authView === view));
    $$('[data-auth-panel]').forEach(panel => { panel.hidden = panel.dataset.authPanel !== view; });
    const titles = { login: 'WELCOME BACK', register: 'JOIN NSWERWORLD', forgot: 'RESET PASSWORD' };
    const title = $('#auth-title');
    if (title) title.innerHTML = `${escapeHtml(titles[view] || titles.login).replace(' ', ' <span>')} </span>`;
    if (configWarning) configWarning.hidden = isConfigured();
  }

  async function readSession() {
    if (!requireConfigured()) return null;
    const { data, error } = await auth.getSession();
    if (error) throw error;
    currentSession = data?.session || null;
    const user = currentSession?.user || null;
    currentUser = user && !user.is_anonymous ? user : null;
    setAuthenticatedUi();
    return currentSession;
  }

  async function getProfileRow() {
    if (!currentUser || !db) return null;
    const { data, error } = await db.from('profiles').select('*').eq('owner_id', currentUser.id).limit(1);
    if (error) throw error;
    return Array.isArray(data) ? (data[0] || null) : data;
  }

  function fallbackNickname() {
    return `NSWER_${String(currentUser?.id || "").replace(/[^a-z0-9]/gi, "").slice(-10)}`;
  }

  async function ensureProfile() {
    if (!currentUser || !db) return null;
    try {
      profile = await getProfileRow();
      if (profile) return profile;
      const nickname = fallbackNickname();
      const values = { nickname, signature: 'A PLACE FOR EVERY NSWER', avatar_key: 'avatar-01' };
      const { error } = await db.from('profiles').insert(values);
      if (error) throw error;
      profile = await getProfileRow();
      return profile;
    } catch (error) {
      console.warn('[NSWERworld] Profile table is not ready:', error);
      profile = {
        nickname: currentUser?.user_metadata?.nickname || fallbackNickname(),
        signature: '', avatar_key: 'avatar-01'
      };
      return profile;
    }
  }

  async function createNotification(title, body, kind = 'system') {
    if (!currentUser || !db) return;
    try {
      const { error } = await db.from('notifications').insert({ kind, title, body });
      if (error) throw error;
    } catch (error) {
      console.warn('[NSWERworld] Notification insert skipped:', error.message);
    }
  }

  async function loadFavorites() {
    if (!currentUser || !db) return;
    const { data, error } = await db.from('favorites').select('item_type,item_id,created_at').order('created_at', { ascending: false });
    if (error) throw error;
    favoriteRows = { photo: new Set(), video: new Set() };
    (data || []).forEach(row => {
      if (row.item_type === 'photo') favoriteRows.photo.add(String(row.item_id));
      if (row.item_type === 'video') favoriteRows.video.add(String(row.item_id));
    });
    // Migrate this browser's pre-account local PHOTO favourites once, without replacing server data.
    const migratedKey = `nswerworld-favorites-migrated-${currentUser.id}`;
    if (!localStorage.getItem(migratedKey)) {
      const legacyPhotos = window.NSWERMedia?.getLocalPhotoFavorites?.() || [];
      const legacyVideos = window.NSWERMedia?.getLocalVideoFavorites?.() || [];
      const rows = [
        ...legacyPhotos.filter(id => !favoriteRows.photo.has(String(id))).map(item_id => ({ item_type: 'photo', item_id: String(item_id) })),
        ...legacyVideos.filter(id => !favoriteRows.video.has(String(id))).map(item_id => ({ item_type: 'video', item_id: String(item_id) }))
      ];
      if (rows.length) {
        const { error: migrationError } = await db.from('favorites').insert(rows);
        if (!migrationError) {
          rows.forEach(row => favoriteRows[row.item_type].add(row.item_id));
        }
      }
      localStorage.setItem(migratedKey, '1');
    }
    favoriteRows.photo.forEach(id => window.NSWERMedia?.setFavorite('photo', id, true));
    favoriteRows.video.forEach(id => window.NSWERMedia?.setFavorite('video', id, true));
    // Clear local-only items that are no longer present in the server collection.
    (window.NSWERMedia?.getLocalPhotoFavorites?.() || []).forEach(id => {
      if (!favoriteRows.photo.has(String(id))) window.NSWERMedia?.setFavorite('photo', id, false);
    });
    (window.NSWERMedia?.getLocalVideoFavorites?.() || []).forEach(id => {
      if (!favoriteRows.video.has(String(id))) window.NSWERMedia?.setFavorite('video', id, false);
    });
    renderFavoriteCounts();
  }

  async function loadNotifications() {
    if (!currentUser || !db) return;
    try {
      await db.from('notifications').delete().eq('owner_id', currentUser.id).lte('expires_at', new Date().toISOString());
      const { data, error } = await db.from('notifications').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      notificationRows = data || [];
      renderNotifications();
    } catch (error) {
      console.warn('[NSWERworld] Notifications unavailable:', error);
      notificationRows = [];
      renderNotifications('消息服务尚未初始化，请先完成数据库配置。');
    }
  }

  async function afterSignIn(user, session, message = '登录成功，欢迎回来。') {
    currentUser = user || session?.user || currentUser;
    currentSession = session || currentSession;
    if (!currentUser || currentUser.is_anonymous) {
      toast('未能取得有效登录会话，请重试');
      return;
    }
    setAuthenticatedUi();
    await ensureProfile();
    try { await loadFavorites(); } catch (error) { console.warn(error); }
    try { await loadNotifications(); } catch (_) {}
    closeAuth();
    toast(message);
    const destination = pendingPage || 'personal';
    pendingPage = 'personal';
    window.setPage?.(destination);
    renderPersonal();
  }

  function renderAvatarLibrary() {
    const container = $('#avatar-library');
    if (!container) return;
    container.innerHTML = AVATARS.map(key => `
      <button class="avatar-option ${selectedAvatar === key ? 'selected' : ''}" type="button" data-avatar-key="${key}" aria-label="选择头像 ${key}">
        <img src="${avatarUrl(key)}" alt="">
        <span>✓</span>
      </button>`).join('');
  }

  function renderPersonal() {
    if (!currentUser) return;
    const row = profile || {};
    const nickname = row.nickname || currentUser.user_metadata?.nickname || fallbackNickname();
    const signature = row.signature || '';
    selectedAvatar = AVATARS.includes(row.avatar_key) ? row.avatar_key : 'avatar-01';
    const avatar = $('#account-avatar-preview');
    if (avatar) avatar.src = avatarUrl(selectedAvatar);
    $('#account-sidebar-nickname') && ($('#account-sidebar-nickname').textContent = nickname);
    $('#account-sidebar-signature') && ($('#account-sidebar-signature').textContent = signature || 'A PLACE FOR EVERY NSWER');
    $('#account-sidebar-email') && ($('#account-sidebar-email').textContent = currentUser.email || '—');
    $('#profile-nickname') && ($('#profile-nickname').value = nickname);
    $('#profile-signature') && ($('#profile-signature').value = signature);
    $('#security-email') && ($('#security-email').textContent = currentUser.email || '—');
    $('#security-created') && ($('#security-created').textContent = currentUser.created_at ? new Date(currentUser.created_at).toLocaleDateString() : '—');
    renderAvatarLibrary();
    renderFavoriteCounts();
  }

  function renderFavoriteCounts() {
    const photoCount = favoriteRows.photo.size;
    const videoCount = favoriteRows.video.size;
    $('#favorite-photo-count') && ($('#favorite-photo-count').textContent = photoCount);
    $('#favorite-video-count') && ($('#favorite-video-count').textContent = videoCount);
    $('#favorite-total') && ($('#favorite-total').textContent = `${photoCount + videoCount} ITEMS`);
    if (!$('#account-favorite-grid')) return;
    renderFavoritePanel();
  }

  let cachedCoverMap = null;
  async function getCoverMap() {
    if (cachedCoverMap) return cachedCoverMap;
    try {
      const response = await fetch('assets/video/covers.json', { cache: 'force-cache' });
      cachedCoverMap = response.ok ? await response.json() : {};
    } catch (_) { cachedCoverMap = {}; }
    return cachedCoverMap;
  }

  async function renderFavoritePanel() {
    const grid = $('#account-favorite-grid');
    if (!grid) return;
    const ids = favoriteRows[favoriteKind];
    if (!ids.size) {
      grid.innerHTML = `<div class="account-empty-state">${favoriteKind === 'photo' ? '还没有收藏照片。' : '还没有收藏视频。'}<span>在 PHOTO / VIDEO 页面点击 ☆ 即可收藏。</span></div>`;
      return;
    }
    if (favoriteKind === 'photo') {
      const photos = (window.NSWERMedia?.getPhotos?.() || []).filter(item => ids.has(String(item.id)));
      grid.innerHTML = photos.map(photo => `
        <article class="account-favorite-item">
          <a href="${escapeHtml(photo.localSrc || photo.src || '#')}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(photo.localSrc || photo.src || '')}" alt="${escapeHtml(photo.era)} ${escapeHtml(photo.member)}" loading="lazy"></a>
          <div><span>${escapeHtml(photo.era || '')}</span><strong>${escapeHtml(photo.member || 'NMIXX')}</strong><button type="button" data-remove-favorite="photo" data-item-id="${escapeHtml(photo.id)}">取消收藏</button></div>
        </article>`).join('') || '<div class="account-empty-state">暂时找不到这些照片，可能已从图库移除。</div>';
      return;
    }
    const videos = (window.NSWERMedia?.getVideos?.() || []).filter(video => ids.has(String(video.youtubeId || video.bvid || '')));
    const covers = await getCoverMap();
    grid.innerHTML = videos.map(video => {
      const key = String(video.youtubeId || video.bvid || '');
      const cover = covers[key] || (video.youtubeId ? `https://i.ytimg.com/vi/${video.youtubeId}/hqdefault.jpg` : (video.coverYoutubeId ? `https://i.ytimg.com/vi/${video.coverYoutubeId}/hqdefault.jpg` : ''));
      const href = video.youtubeId ? `https://www.youtube.com/watch?v=${video.youtubeId}` : `https://www.bilibili.com/video/${video.bvid}/`;
      return `<article class="account-favorite-item video-favorite-item"><a href="${href}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(cover)}" alt="${escapeHtml(video.title)}" loading="lazy"></a><div><span>${escapeHtml(video.era)} · ${escapeHtml(video.kind)}</span><strong>${escapeHtml(video.title)}</strong><button type="button" data-remove-favorite="video" data-item-id="${escapeHtml(key)}">取消收藏</button></div></article>`;
    }).join('') || '<div class="account-empty-state">暂时找不到这些视频，可能已从列表移除。</div>';
  }

  function renderNotifications(message = '') {
    const list = $('#notification-list');
    if (!list) return;
    $('#notification-count') && ($('#notification-count').textContent = `${notificationRows.length} 条消息`);
    const infoButton = $('[data-action="information"]');
    infoButton?.classList.toggle('has-notifications', notificationRows.length > 0);
    if (message) {
      list.innerHTML = `<div class="account-empty-state">${escapeHtml(message)}</div>`;
      return;
    }
    if (!notificationRows.length) {
      list.innerHTML = '<div class="account-empty-state">目前还没有系统通知<span>账号安全、资料变更等系统提醒会显示在这里。</span></div>';
      return;
    }
    list.innerHTML = notificationRows.map(row => `
      <article class="notification-item"><span class="notification-kind">${escapeHtml((row.kind || 'SYSTEM').toUpperCase())}</span><div><h3>${escapeHtml(row.title)}</h3><p>${escapeHtml(row.body)}</p><time>${row.created_at ? new Date(row.created_at).toLocaleString() : ''}</time></div></article>`).join('');
  }

  async function toggleFavorite(type, id) {
    if (!currentUser || !db) { toast('请先登录并完成数据库配置'); return; }
    const itemId = String(id);
    const set = favoriteRows[type];
    if (!set) return;
    const exists = set.has(itemId);
    try {
      if (exists) {
        const { error } = await db.from('favorites').delete().eq('item_type', type).eq('item_id', itemId);
        if (error) throw error;
        set.delete(itemId);
      } else {
        const { error } = await db.from('favorites').insert({ item_type: type, item_id: itemId });
        if (error) throw error;
        set.add(itemId);
      }
      window.NSWERMedia?.setFavorite(type, itemId, !exists);
      renderFavoriteCounts();
      toast(exists ? '已取消收藏' : '已加入收藏');
    } catch (error) {
      console.error('[NSWERworld] Favorite operation failed:', error);
      toast(error.message?.includes('duplicate') ? '已经收藏过了' : '收藏同步失败，请稍后重试');
    }
  }

  async function handleLogin(event) {
    event.preventDefault();
    setMessage('login-message', '');
    if (!requireConfigured()) return;
    const email = $('#login-email').value.trim().toLowerCase();
    const password = $('#login-password').value;
    const button = $('#auth-login-form .auth-submit');
    button.disabled = true;
    button.classList.add('loading');
    try {
      const { data, error } = await auth.signInWithPassword({ email, password });
      if (error) throw error;
      await afterSignIn(data?.user, data?.session, '登录成功，欢迎回来。');
    } catch (error) {
      setMessage('login-message', friendlyAuthError(error), 'error');
    } finally {
      button.disabled = false;
      button.classList.remove('loading');
    }
  }

  async function sendRegistrationCode() {
    setMessage('register-message', '');
    if (!requireConfigured()) return;
    const email = $('#register-email').value.trim().toLowerCase();
    const nickname = $('#register-nickname').value.trim();
    const password = $('#register-password').value;
    const confirm = $('#register-confirm').value;
    if (!$('#register-email').reportValidity()) return;
    if (!email) return setMessage('register-message', '请填写有效邮箱。', 'error');
    if (!nicknameIsValid(nickname)) return setMessage('register-message', '昵称长度须为2–16个字符。', 'error');
    if (!passwordIsValid(password)) return setMessage('register-message', '密码须为8–32位，并包含四类字符中的至少三类。', 'error');
    if (password !== confirm) return setMessage('register-message', '两次输入的密码不一致。', 'error');
    const button = $('#register-send-code');
    button.disabled = true;
    button.textContent = '正在发送…';
    try {
      const { data, error } = await auth.signUp({ email, password });
      if (error) throw error;
      if (typeof data?.verifyOtp !== 'function') throw new Error('CloudBase 未返回验证码校验流程，请检查身份认证配置。');
      pendingSignupVerify = data.verifyOtp;
      $('#register-code').disabled = false;
      $('#register-submit').disabled = false;
      $('#register-code').focus();
      startCodeCountdown(button, '重新发送验证码');
      setMessage('register-message', '验证码已发送，请检查邮箱（也可查看垃圾邮件）。', 'success');
    } catch (error) {
      button.disabled = false;
      button.textContent = '重新发送验证码';
      setMessage('register-message', friendlyAuthError(error), 'error');
    }
  }

  async function handleRegister(event) {
    event.preventDefault();
    setMessage('register-message', '');
    if (!requireConfigured()) return;
    if (!pendingSignupVerify) return setMessage('register-message', '请先发送邮箱验证码。', 'error');
    const code = $('#register-code').value.trim();
    if (!/^\d{6,8}$/.test(code)) return setMessage('register-message', '请输入邮箱收到的验证码。', 'error');
    const button = $('#register-submit');
    button.disabled = true;
    try {
      const { data, error } = await pendingSignupVerify({ token: code });
      if (error) throw error;
      const user = data?.user || data?.session?.user;
      if (!user) throw new Error('验证完成，但未取得用户会话。请尝试使用注册邮箱登录。');
      currentUser = user;
      currentSession = data?.session || null;
      const nickname = $('#register-nickname').value.trim();
      try {
        const { error: profileError } = await db.from('profiles').insert({ nickname, signature: '', avatar_key: 'avatar-01' });
        if (profileError) throw profileError;
        profile = await getProfileRow();
      } catch (profileError) {
        console.warn('[NSWERworld] Initial profile creation failed:', profileError);
        profile = { nickname, signature: '', avatar_key: 'avatar-01' };
        toast('账号已创建；个人资料表尚未完成初始化，请先完成后台 SQL 配置。');
      }
      await createNotification('欢迎加入 NSWERworld', '你的账号已经创建成功。欢迎来到 NSWERworld！', 'account');
      pendingSignupVerify = null;
      await afterSignIn(user, data?.session, '注册成功，欢迎加入 NSWERworld。');
    } catch (error) {
      setMessage('register-message', friendlyAuthError(error), 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function sendResetCode() {
    setMessage('forgot-message', '');
    if (!requireConfigured()) return;
    const email = $('#forgot-email').value.trim().toLowerCase();
    if (!email) return setMessage('forgot-message', '请填写注册邮箱。', 'error');
    const button = $('#forgot-send-code');
    button.disabled = true;
    button.textContent = '正在发送…';
    try {
      const { data, error } = await auth.resetPasswordForEmail(email);
      if (error) throw error;
      if (typeof data?.updateUser !== 'function') throw new Error('未取得密码重置校验流程，请检查邮箱认证配置。');
      pendingResetVerify = data.updateUser;
      $('#forgot-code').disabled = false;
      $('#forgot-password').disabled = false;
      $('#forgot-confirm').disabled = false;
      $('#forgot-submit').disabled = false;
      startCodeCountdown(button, '重新发送重置验证码');
      setMessage('forgot-message', '重置验证码已发送，请检查邮箱。', 'success');
    } catch (error) {
      button.disabled = false;
      button.textContent = '重新发送重置验证码';
      setMessage('forgot-message', friendlyAuthError(error), 'error');
    }
  }

  async function handleForgotPassword(event) {
    event.preventDefault();
    setMessage('forgot-message', '');
    if (!pendingResetVerify) return setMessage('forgot-message', '请先发送重置验证码。', 'error');
    const code = $('#forgot-code').value.trim();
    const password = $('#forgot-password').value;
    const confirm = $('#forgot-confirm').value;
    if (!/^\d{6,8}$/.test(code)) return setMessage('forgot-message', '请输入有效验证码。', 'error');
    if (!passwordIsValid(password)) return setMessage('forgot-message', '新密码须为8–32位，并包含四类字符中的至少三类。', 'error');
    if (password !== confirm) return setMessage('forgot-message', '两次输入的新密码不一致。', 'error');
    const button = $('#forgot-submit');
    button.disabled = true;
    try {
      const { data, error } = await pendingResetVerify({ nonce: code, password });
      if (error) throw error;
      pendingResetVerify = null;
      await afterSignIn(data?.user, data?.session, '密码重置成功，已自动登录。');
    } catch (error) {
      setMessage('forgot-message', friendlyAuthError(error), 'error');
    } finally {
      button.disabled = false;
    }
  }

  function startCodeCountdown(button, label) {
    clearInterval(codeCountdown);
    let seconds = 60;
    button.disabled = true;
    button.textContent = `${seconds}秒后可重发`;
    codeCountdown = setInterval(() => {
      seconds -= 1;
      if (seconds <= 0) {
        clearInterval(codeCountdown);
        button.disabled = false;
        button.textContent = label;
      } else {
        button.textContent = `${seconds}秒后可重发`;
      }
    }, 1000);
  }

  function friendlyAuthError(error) {
    const code = error?.code || error?.error || '';
    const message = String(error?.message || error?.error_description || '未知错误');
    if (/already.*registered|already.*exists|email.*registered|user_already_exists|failed_precondition/i.test(`${code} ${message}`)) return '该邮箱已被使用，请检查后重试。';
    if (/invalid.*password|password.*invalid/i.test(`${code} ${message}`)) return '邮箱或密码不正确。';
    if (/weak.*password|password.*weak|password_too_weak/i.test(`${code} ${message}`)) return 'CloudBase 判定密码强度不足；请使用8–32位，并尝试同时包含大小写字母、数字和特殊字符。';
    if (/rate|exhausted|too many|频率/i.test(message)) return '操作过于频繁，请稍后再试。';
    if (/invalid.*otp|otp.*invalid|token.*expired|验证码/i.test(`${code} ${message}`)) return '验证码错误或已过期，请重新获取。';
    if (/network|fetch|unreachable/i.test(`${code} ${message}`)) return '网络连接失败，请检查网络后重试。';
    return message.length > 120 ? '操作失败，请检查输入或稍后重试。' : message;
  }

  async function saveProfile(event) {
    event.preventDefault();
    setMessage('profile-message', '');
    if (!currentUser || !db) return setMessage('profile-message', '请先登录并完成数据库配置。', 'error');
    const nickname = $('#profile-nickname').value.trim();
    const signature = $('#profile-signature').value.trim();
    if (!nicknameIsValid(nickname)) return setMessage('profile-message', '昵称长度须为2–16个字符。', 'error');
    if (signature.length > 80) return setMessage('profile-message', '签名不能超过80个字符。', 'error');
    const values = { nickname, signature, avatar_key: selectedAvatar, updated_at: new Date().toISOString() };
    const button = $('#profile-form .account-primary-button');
    button.disabled = true;
    try {
      const existing = await getProfileRow();
      const result = existing
        ? await db.from('profiles').update(values).eq('owner_id', currentUser.id)
        : await db.from('profiles').insert(values);
      if (result.error) throw result.error;
      profile = await getProfileRow();
      renderPersonal();
      await createNotification('个人资料已更新', '你的昵称、签名或头像信息已更新。', 'account');
      setMessage('profile-message', '资料已保存。', 'success');
      toast('个人资料已更新');
    } catch (error) {
      const duplicate = /duplicate|unique|profiles_nickname/i.test(error.message || '');
      setMessage('profile-message', duplicate ? '这个昵称已经被其他用户使用，请换一个。' : '保存失败，请确认 CloudBase 数据表和权限已配置。', 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function savePassword(event) {
    event.preventDefault();
    setMessage('password-message', '');
    if (!currentUser || !auth) return;
    const oldPassword = $('#password-old').value;
    const newPassword = $('#password-new').value;
    const confirm = $('#password-confirm').value;
    if (!passwordIsValid(newPassword)) return setMessage('password-message', '新密码须为8–32位，并包含四类字符中的至少三类。', 'error');
    if (newPassword !== confirm) return setMessage('password-message', '两次输入的新密码不一致。', 'error');
    const button = $('#password-form .account-primary-button');
    button.disabled = true;
    try {
      const { error } = await auth.resetPasswordForOld({ old_password: oldPassword, new_password: newPassword });
      if (error) throw error;
      $('#password-form').reset();
      await createNotification('账号密码已修改', '你的账号密码已成功更新。', 'security');
      setMessage('password-message', '密码修改成功。', 'success');
      toast('密码修改成功');
    } catch (error) {
      setMessage('password-message', friendlyAuthError(error), 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function openInformation() {
    if (!currentUser) return openAuth('login', 'information');
    await loadNotifications();
    window.setPage?.('information');
  }

  async function clearNotifications() {
    if (!currentUser || !db) return;
    const button = $('#clear-notifications');
    button.disabled = true;
    try {
      const { error } = await db.from('notifications').delete().eq('owner_id', currentUser.id);
      if (error) throw error;
      notificationRows = [];
      renderNotifications();
      toast('通知已清空');
    } catch (error) {
      toast('清空失败，请检查数据库权限');
    } finally {
      button.disabled = false;
    }
  }

  async function logout() {
    if (!auth) return;
    try {
      const { error } = await auth.signOut();
      if (error) throw error;
      currentUser = null;
      currentSession = null;
      profile = null;
      favoriteRows = { photo: new Set(), video: new Set() };
      setAuthenticatedUi();
      window.setPage?.('home');
      toast('已安全退出登录');
    } catch (error) {
      toast('退出登录失败，请稍后重试');
    }
  }

  function switchAccountTab(name) {
    $$('.account-tab').forEach(button => {
      const active = button.dataset.accountTab === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
    $$('[data-account-panel]').forEach(panel => {
      const active = panel.dataset.accountPanel === name;
      panel.hidden = !active;
      panel.classList.toggle('active', active);
    });
    if (name === 'favorites') renderFavoritePanel();
  }

  function switchFavoriteKind(kind) {
    favoriteKind = kind;
    $$('[data-favorite-kind]').forEach(button => button.classList.toggle('active', button.dataset.favoriteKind === kind));
    renderFavoritePanel();
  }

  function bindEvents() {
    $$('.auth-switch, [data-auth-view]').forEach(button => button.addEventListener('click', () => showAuthView(button.dataset.authView)));
    $$('[data-auth-close]').forEach(button => button.addEventListener('click', closeAuth));
    $('#auth-login-form')?.addEventListener('submit', handleLogin);
    $('#register-send-code')?.addEventListener('click', sendRegistrationCode);
    $('#auth-register-form')?.addEventListener('submit', handleRegister);
    $('#forgot-send-code')?.addEventListener('click', sendResetCode);
    $('#auth-forgot-form')?.addEventListener('submit', handleForgotPassword);
    $('#profile-form')?.addEventListener('submit', saveProfile);
    $('#password-form')?.addEventListener('submit', savePassword);
    $('#account-logout')?.addEventListener('click', logout);
    $('#clear-notifications')?.addEventListener('click', clearNotifications);
    $$('.account-tab').forEach(button => button.addEventListener('click', () => switchAccountTab(button.dataset.accountTab)));
    $$('[data-favorite-kind]').forEach(button => button.addEventListener('click', () => switchFavoriteKind(button.dataset.favoriteKind)));
    $('#avatar-library')?.addEventListener('click', event => {
      const button = event.target.closest('[data-avatar-key]');
      if (!button) return;
      selectedAvatar = button.dataset.avatarKey;
      renderAvatarLibrary();
    });
    $('#account-favorite-grid')?.addEventListener('click', event => {
      const button = event.target.closest('[data-remove-favorite]');
      if (!button) return;
      toggleFavorite(button.dataset.removeFavorite, button.dataset.itemId);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && modal?.classList.contains('is-open')) closeAuth();
    });
  }

  async function boot() {
    document.addEventListener('nswer:photos', () => { if (currentUser && favoriteKind === 'photo') renderFavoritePanel(); });
    bindEvents();
    renderAvatarLibrary();
    if (!initCloudBase()) {
      if (configWarning) configWarning.hidden = false;
      setAuthenticatedUi();
      return;
    }
    try {
      const session = await readSession();
      if (session?.user && currentUser) {
        await ensureProfile();
        try { await loadFavorites(); } catch (error) { console.warn(error); }
        try { await loadNotifications(); } catch (error) { console.warn(error); }
        renderPersonal();
      }
    } catch (error) {
      console.warn('[NSWERworld] Initial auth check failed:', error);
    }
  }

  window.NSWERAccount = {
    isAuthenticated: () => Boolean(currentUser && currentSession),
    openAuth,
    open(action) {
      if (action === 'personal') {
        if (currentUser) { renderPersonal(); window.setPage?.('personal'); }
        else openAuth('login', 'personal');
      } else if (action === 'information') {
        if (currentUser) openInformation();
        else openAuth('login', 'information');
      }
    },
    toggleFavorite,
    getCurrentUser: () => currentUser
  };

  boot();
})();
