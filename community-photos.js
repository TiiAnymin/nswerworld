(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const form = byId('photo-upload-form');
  const toggle = byId('upload-toggle');
  const feedback = byId('upload-feedback');
  const submit = byId('upload-submit');
  const eras = new Map();
  const members = new Set();
  let session = null;
  let retryPath = null;

  for (const button of document.querySelectorAll('#era-options [data-era]')) {
    const era = button.dataset.era;
    if (era === 'ALL') continue;
    const slug = era.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    eras.set(slug, era);
    byId('upload-era').add(new Option(era, slug));
  }
  for (const button of document.querySelectorAll('#member-options [data-member]')) {
    const member = button.dataset.member;
    if (member === 'ALL' || member === 'GROUP') continue;
    members.add(member);
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'member';
    input.value = member;
    label.append(input, document.createTextNode(member));
    byId('upload-members').append(label);
  }
  function openForm(open) {
    form.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) byId('upload-file').focus();
  }
  toggle.addEventListener('click', () => {
    if (!session) return window.NSWERAccount.openAuth('login', 'photo');
    openForm(form.hidden);
  });
  const bucket = active => active.app.storage.from('nswer-member-photos');

  async function catalog(active) {
    const result = [];
    let cursor = null;
    while (active === session) {
      let query = active.db.from('nswer_member_photos').select('id,object_path,author,created_at')
        .order('id', { ascending: true }).limit(100);
      if (cursor) query = query.gt('id', cursor);
      const { data: rows, error } = await query;
      if (error) throw error;
      if (!rows.length) break;
      const fresh = rows.filter(r => (active.urls.get(r.object_path)?.until || 0) < Date.now());
      if (fresh.length) {
        const signed = await bucket(active).createSignedUrls(fresh.map(r => r.object_path), 3600);
        if (signed.error) throw signed.error;
        for (const item of signed.data) {
          if (!item.fullSignedURL || item.error) continue;
          const url = new URL(item.fullSignedURL);
          if (url.protocol === 'https:') active.urls.set(item.path, { url: url.href, until: Date.now() + 3000000 });
        }
      }
      for (const row of rows) {
        const [, slug, selected] = row.object_path.split('/');
        const names = selected?.split('+') || [];
        const link = active.urls.get(row.object_path);
        if (!link || !eras.has(slug) || !names.length || !names.every(name => members.has(name))) continue;
        result.push({ id: 'upload-' + row.id, community: true, localSrc: link.url,
          author: row.author, era: eras.get(slug), members: names,
          member: names.length > 1 ? 'GROUP' : names[0], created: row.created_at });
      }
      if (rows.length < 100) break;
      cursor = rows[rows.length - 1].id;
    }
    if (active === session) window.NSWERMedia.setMemberPhotos(result.sort((a,b) => b.created.localeCompare(a.created) || b.id.localeCompare(a.id)));
  }
  function refresh() {
    const active = session;
    if (!active) return Promise.resolve(false);
    if (!active.reading) active.reading = catalog(active).then(() => {
      if (session === active && feedback.dataset.error === 'catalog') {
        feedback.textContent = ''; delete feedback.dataset.error;
      }
      return true;
    }).catch(error => {
      if (active === session) {
        console.warn('[NSWERworld] Photo catalog', error);
        feedback.dataset.error = 'catalog';
        feedback.textContent = '暂时无法读取成员照片，请稍后重新进入 PHOTO。';
      }
      return false;
    }).finally(() => { active.reading = null; });
    return active.reading;
  }
  function setSession(uid, app, db) {
    if ((session?.uid || null) === uid) return;
    session = uid ? { uid, app, db, urls: new Map() } : null;
    form.reset(); openForm(false); retryPath = null; submit.disabled = false;
    feedback.textContent = ''; delete feedback.dataset.error;
    byId('photo-lightbox')?.remove();
    window.NSWERMedia.setMemberPhotos([]);
    if (session) refresh();
  }
  // Refresh temporary image addresses when a long-lived or suspended tab comes back.
  window.setInterval(() => { if (!document.hidden && session) refresh(); }, 50 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && session) refresh(); });

  async function encodePhoto(file) {
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
      throw new Error('请选择 8 MB 以内的 JPG、PNG 或 WebP 图片。');
    const image = new Image();
    image.src = URL.createObjectURL(file);
    try {
      try { await image.decode(); } catch { throw new Error('图片无法读取，请选择有效的图片。'); }
      const canvas = document.createElement('canvas');
      const scale = Math.min(1,1600 / Math.max(image.naturalWidth,image.naturalHeight));
      canvas.width = Math.max(1,Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1,Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      for (const quality of [0.85,0.7,0.5]) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',quality));
        if (blob?.size && blob.size <= 1048576) return blob;
      }
      throw new Error('压缩后仍大于 1 MB，请缩小图片后再试。');
    } finally { URL.revokeObjectURL(image.src); }
  }
  form.addEventListener('change', () => { retryPath = null; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const active = session;
    if (!active || submit.disabled) return;
    const file = byId('upload-file').files[0];
    const era = byId('upload-era').value;
    const names = new FormData(form).getAll('member');
    if (!file || !eras.has(era) || !names.length) {
      feedback.textContent = '请选择照片、时期和至少一名成员。'; return;
    }
    const path = retryPath || [active.uid,era,names.join('+'),crypto.randomUUID()+'.jpg'].join('/');
    retryPath = path; submit.disabled = true;
    delete feedback.dataset.error;
    feedback.textContent = '正在处理并发布照片…';
    try {
      const blob = await encodePhoto(file);
      if (session !== active) return;
      const { error } = await bucket(active).upload(path,blob,{contentType:'image/jpeg',upsert:false});
      if (error) {
        const existing = await active.db.from('nswer_member_photos').select('id').eq('object_path',path).limit(1);
        if (!existing.data?.length) throw new Error('发布未确认。请检查网络、已保存的昵称及上传额度，再重试。');
      }
      if (session !== active) return;
      form.reset(); openForm(false); retryPath = null;
      if (active.reading) await active.reading;
      if (session !== active) return;
      const shown = await refresh();
      if (session === active) feedback.textContent = shown ? '已发布，可按所选时期和成员查看。' : '已发布，请重新进入 PHOTO 刷新列表。';
    } catch (e) {
      if (session === active) feedback.textContent = e.message || '上传失败，请稍后重试。';
    } finally { if (session === active) submit.disabled = false; }
  });
  window.NSWERUploads = {setSession,refresh};
})();
