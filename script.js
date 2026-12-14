const links = [...document.querySelectorAll('.nav-link')];
const pages = [...document.querySelectorAll('.page-view')];
const toast = document.querySelector('.toast');
let toastTimer;
function showToast(message) { toast.textContent = message; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 2200); }
function setPage(name) {
  if (name !== 'home' && window.NSWERAccount && !window.NSWERAccount.isAuthenticated()) {
    window.NSWERAccount.openAuth('login', name);
    return;
  }
  if (name === 'photo') window.NSWERUploads?.refresh();
  links.forEach(link => { const active = link.dataset.page === name; link.classList.toggle('active', active); active ? link.setAttribute('aria-current','page') : link.removeAttribute('aria-current'); });
  pages.forEach(page => page.classList.toggle('active-page', page.id === name));
  window.scrollTo({top:0,behavior:'smooth'});
}
links.forEach(link => link.addEventListener('click', e => { e.preventDefault(); setPage(link.dataset.page); }));
document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => window.NSWERAccount?.open(button.dataset.action)));

// PHOTO assets are loaded from assets/photo/manifest.json.
const photos = [];
const FAVORITES_KEY = 'nswerworld-photo-favorites-v1';
let savedPhotoIds = new Set();
let savedVideoIds = new Set();
try {
  savedPhotoIds = new Set(JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]').map(String));
  savedVideoIds = new Set(JSON.parse(localStorage.getItem('nswerworld-video-favorites-v1') || '[]').map(String));
} catch (error) {
  savedPhotoIds = new Set();
  savedVideoIds = new Set();
}
let selectedEra = 'ALL';
let selectedMembers = new Set();
const photoGrid = document.getElementById('photo-grid');


let officialPhotos = [];
let memberPhotos = [];
let photoAssets = [];
function combinePhotos() {
  photoAssets = [...memberPhotos, ...officialPhotos];
  renderPhotos();
  document.dispatchEvent(new Event('nswer:photos'));
}

function updatePhotoCount() {
  const visible = photoGrid.querySelectorAll('.photo-card').length;
  document.getElementById('photo-count').textContent = `${visible} 张照片`;
}

function filteredPhotos() {
  return photoAssets.filter(photo =>
    Boolean(photo.localSrc) &&
    (selectedEra === 'ALL' || photo.era === selectedEra) &&
    (selectedMembers.size === 0 ||
      selectedMembers.has(photo.member) ||
      photo.members?.some(member => selectedMembers.has(member)))
  );
}

function photoSourceFor(asset) {
  if (asset.sourceUrl) return asset.sourceUrl;
  const sourceEntry = photos.find(p => p.era === asset.era && p.member === asset.member);
  return sourceEntry?.sourceUrl || asset.src || 'https://nmixx.jype.com/notice';
}

function photoMemberLabel(photo) {
  if (photo.community) return photo.members.join(' / ');
  if (photo.member === 'GROUP') return '多人 / 团体';
  if (photo.member === 'UNASSIGNED') return photo.type === 'single' ? '单人照 · 成员待核对' : '成员待核对';
  return photo.member;
}

function photoProxyUrl(source) {
  if (!source) return '';
  if (!/^https?:\/\//i.test(source)) return source;
  return `/api/photo?url=${encodeURIComponent(source)}`;
}

function photoImageCandidates(photo) {
  if (photo.community) return [photo.localSrc];
  const sources = [photo.localSrc, photo.src, ...(Array.isArray(photo.fallbackSrcs) ? photo.fallbackSrcs : [])].filter(Boolean);
  const candidates = [];
  sources.forEach(source => {
    if (/^https?:\/\//i.test(source)) {
      candidates.push(photoProxyUrl(source));
      candidates.push(source);
    } else {
      candidates.push(source);
    }
  });
  return [...new Set(candidates)];
}

function attachPhotoImageFallback(img, photo) {
  const candidates = photoImageCandidates(photo);
  let index = 0;
  img.addEventListener('error', () => {
    index += 1;
    if (index < candidates.length) {
      img.src = candidates[index];
      return;
    }
    const card = img.closest('.photo-card');
    if (card) {
      card.classList.add('image-error');
    } else {
      const container = img.parentElement;
      if (container && !container.querySelector('.photo-lightbox-error')) {
        const note = document.createElement('p');
        note.className = 'photo-lightbox-error';
        note.textContent = '原图源暂时不可用，可使用下方原图或来源链接打开';
        container.appendChild(note);
      }
    }
    img.alt = '图片源暂时无法加载';
  });
  img.src = candidates[0] || '';
}

function photoCredit(photo, linkLabel) {
  if (photo.community) {
    const credit = document.createElement('span');
    credit.textContent = '来源：' + photo.author;
    return credit.outerHTML;
  }
  return `<a href="${photoSourceFor(photo)}" target="_blank" rel="noopener noreferrer">${linkLabel} ↗</a>`;
}

function openPhotoModal(photo) {
  const old = document.getElementById('photo-lightbox');
  if (old) old.remove();
  const modal = document.createElement('div');
  modal.id = 'photo-lightbox';
  modal.className = 'photo-lightbox';
  modal.setAttribute('role','dialog');
  modal.setAttribute('aria-modal','true');
  modal.innerHTML = `
    <button class="photo-lightbox-close" type="button" aria-label="关闭">×</button>
    <div class="photo-lightbox-content">
      <img data-photo-modal-image alt="NMIXX ${photo.era} ${photoMemberLabel(photo)}">
      <div class="photo-lightbox-caption">
        <span>${photo.era} · ${photoMemberLabel(photo)}</span>
        <a href="${photo.localSrc || photo.src}" target="_blank" rel="noopener noreferrer">打开原图 ↗</a> ${photoCredit(photo, '来源')}
      </div>
    </div>`;
  document.body.appendChild(modal);
  attachPhotoImageFallback(modal.querySelector('[data-photo-modal-image]'), photo);
  const close = () => modal.remove();
  modal.querySelector('.photo-lightbox-close').addEventListener('click',close);
  modal.addEventListener('click',e=>{if(e.target===modal)close();});
  document.addEventListener('keydown',function esc(e){
    if(e.key==='Escape'){close();document.removeEventListener('keydown',esc);}
  },{once:true});
}

function renderPhotos() {
  const list = filteredPhotos();
  if (!list.length) {
    photoGrid.innerHTML = '<div class="empty-state photo-empty-state"><p class="photo-empty-title">当前筛选下暂无已收录图片</p><p>切换时期或成员筛选查看其他照片。</p></div>';
    document.getElementById('photo-count').textContent = '0 张照片';
    return;
  }
  photoGrid.innerHTML = list.map(photo => `
    <article class="photo-card local-photo-card" data-id="${photo.id}">
      <button class="local-photo-open" type="button" data-open-photo="${photo.id}" aria-label="放大查看 ${photo.era} ${photoMemberLabel(photo)}">
        <img data-photo-id="${photo.id}" alt="NMIXX ${photo.era} ${photoMemberLabel(photo)}" loading="lazy" decoding="async">
        <span class="local-photo-zoom">放大查看 ⤢</span>
      </button>
      <div class="photo-overlay">
        <span>${photo.era} · ${photoMemberLabel(photo)}</span>
        <button class="photo-action favorite ${savedPhotoIds.has(String(photo.id)) ? 'saved' : ''}" data-favorite="${photo.id}" aria-label="收藏照片" title="收藏">${savedPhotoIds.has(String(photo.id)) ? '★' : '☆'}</button>
      </div>
      <div class="photo-card-links">
        <a href="${photo.localSrc || photo.src}" target="_blank" rel="noopener noreferrer">打开原图 ↗</a>
        ${photoCredit(photo, '图片来源')}
      </div>
    </article>
  `).join('');
  photoGrid.querySelectorAll('img[data-photo-id]').forEach(img => {
    const photo = photoAssets.find(item => String(item.id) === img.dataset.photoId);
    if (photo) attachPhotoImageFallback(img, photo);
  });
  updatePhotoCount();
}

async function loadPhotoAssets() {
  try {
    const response = await fetch('assets/photo/manifest.json', {cache:'no-store'});
    if (!response.ok) throw new Error('manifest not found');
    const data = await response.json();
    officialPhotos = Array.isArray(data) ? data : (data.photos || []);
  } catch (_) {
    officialPhotos = [];
  }
  combinePhotos();
}

photoGrid.addEventListener('click', event => {
  const openButton = event.target.closest('[data-open-photo]');
  if (openButton) {
    const photo = photoAssets.find(p => String(p.id) === openButton.dataset.openPhoto);
    if (photo) openPhotoModal(photo);
    return;
  }
  const button = event.target.closest('[data-favorite]');
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  const id = button.dataset.favorite;
  if (window.NSWERAccount?.isAuthenticated()) {
    window.NSWERAccount.toggleFavorite('photo', id);
    return;
  }
  showToast('请先登录后使用收藏功能');
});

document.getElementById('era-options').addEventListener('click', event => {
  const button = event.target.closest('[data-era]');
  if (!button) return;
  selectedEra = button.dataset.era;
  document.querySelectorAll('#era-options [data-era]').forEach(item =>
    item.classList.toggle('selected', item === button)
  );
  renderPhotos();
});

document.getElementById('member-options').addEventListener('click', event => {
  const button = event.target.closest('[data-member]');
  if (!button) return;
  const member = button.dataset.member;
  if (member === 'ALL') selectedMembers.clear();
  else if (selectedMembers.has(member)) selectedMembers.delete(member);
  else selectedMembers.add(member);
  document.querySelectorAll('#member-options [data-member]').forEach(item => {
    item.classList.toggle('selected',
      item.dataset.member === 'ALL'
        ? selectedMembers.size === 0
        : selectedMembers.has(item.dataset.member)
    );
  });
  renderPhotos();
});

loadPhotoAssets();


const officialChannel = 'https://space.bilibili.com/2115962425/video';
const videoItems = [{"era":"AD MARE","kind":"MV","title":"NMIXX \"O.O\" M/V","bvid":null,"date":"2022.02.22","keywords":"O.O debut music video","officialSearch":true,"youtubeId":"3GWscde8rM8"},{"era":"AD MARE","kind":"DANCE PRACTICE","title":"NMIXX \"O.O\" Dance Practice","bvid":null,"date":"2022.02.27","keywords":"O.O practice room","officialSearch":true,"youtubeId":"DJYYqCl7emc"},{"era":"ENTWURF","kind":"DANCE PRACTICE","title":"NMIXX \"DICE\" Dance Practice","bvid":"BV1JB4y1J7UZ","date":"2022.09.22","keywords":"DICE dance practice moving","officialSearch":false,"youtubeId":"JNqluYsjzac"},{"era":"ENTWURF","kind":"DANCE PRACTICE","title":"NMIXX \"DICE\" Dance Practice (Moving ver.)","youtubeId":"kL5KKjKWUzY","date":"2022.09.28","keywords":"DICE dance practice moving version"},{"era":"FGC","kind":"MV","title":"NMIXX \"Funky Glitter Christmas\" M/V","bvid":"BV1Kd4y1t7TK","date":"2022.11.23","keywords":"Funky Glitter Christmas Christmas single","officialSearch":false,"coverYoutubeId":"kBwikDvbRbI"},{"era":"EXPERGO","kind":"MV","title":"NMIXX \"Young, Dumb, Stupid\" M/V","bvid":"BV1b24y147Zn","date":"2023.03.13","keywords":"Young Dumb Stupid","officialSearch":false,"coverYoutubeId":"5eh6Vj_vVg4"},{"era":"EXPERGO","kind":"MV","title":"NMIXX \"Love Me Like This\" M/V","bvid":"BV1ST411677Y","date":"2023.03.20","keywords":"Love Me Like This","officialSearch":false,"youtubeId":"EDnwWcFpObo"},{"era":"EXPERGO","kind":"DANCE PRACTICE","title":"NMIXX \"Love Me Like This\" Dance Practice","bvid":"BV18M4y1B7bR","date":"2023.03.23","keywords":"Love Me Like This dance practice","officialSearch":false,"youtubeId":"X28uGaImYNs"},{"era":"EXPERGO","kind":"DANCE PRACTICE","title":"NMIXX \"Young, Dumb, Stupid\" Stage Practice","bvid":"BV1ns4y1E7fs","date":"2023.04.04","keywords":"Young Dumb Stupid practice room","officialSearch":false,"youtubeId":"JiyfmTqDvjg"},{"era":"PARTY O'CLOCK","kind":"MV","title":"NMIXX \"Roller Coaster\" M/V","bvid":"BV1fF41197QQ","date":"2023.07.03","keywords":"Roller Coaster","officialSearch":false,"coverYoutubeId":"fqBAzCH4-9g"},{"era":"PARTY O'CLOCK","kind":"DANCE PRACTICE","title":"NMIXX \"Roller Coaster\" Stage Practice","bvid":"BV1tN411S77b","date":"2023.07.06","keywords":"Roller Coaster practice room","officialSearch":false,"youtubeId":"zysUFs8q7JY"},{"era":"PARTY O'CLOCK","kind":"DANCE PRACTICE","title":"NMIXX \"Party O’Clock\" Stage Practice","bvid":"BV1994y1B7K1","date":"2023.07.14","keywords":"Party O'Clock practice room","officialSearch":false,"coverYoutubeId":"gfVZj-S8IdE"},{"era":"FE3O4:BREAK","kind":"MV","title":"NMIXX \"Soñar (Breaker)\" M/V","bvid":"BV1Ug4y1f7pk","date":"2023.12.04","keywords":"Sonar Breaker","officialSearch":false,"coverYoutubeId":"MMtRxcy8PX0"},{"era":"FE3O4:BREAK","kind":"MV","title":"NMIXX \"DASH\" M/V","bvid":"BV1wa4y127nK","date":"2024.01.15","keywords":"DASH","officialSearch":false,"coverYoutubeId":"7UecFm_bSTU"},{"era":"FE3O4:BREAK","kind":"DANCE PRACTICE","title":"NMIXX \"DASH\" Dance Practice","bvid":"BV1vb4y1P7Rk","date":"2024.01.19","keywords":"DASH dance practice","officialSearch":false,"coverYoutubeId":"TO1QDWLsPAU"},{"era":"FE3O4:STICK OUT","kind":"DANCE PRACTICE","title":"NMIXX \"별별별 (See that?)\" Dance Practice","youtubeId":"YI8Vhs5d4_8","date":"2024.08.23","keywords":"See that dance practice"},{"era":"FE3O4:FORWARD","kind":"DANCE PRACTICE","title":"NMIXX \"High Horse\" Dance Practice (Moving ver.)","bvid":"BV1XS9dYsEph","date":"2025.03.05","keywords":"High Horse dance practice","officialSearch":false,"youtubeId":"H7XqQJeHBPk"},{"era":"FE3O4:FORWARD","kind":"MV","title":"NMIXX \"KNOW ABOUT ME\" M/V","bvid":"BV1n1QBY7E6R","date":"2025.03.17","keywords":"Know About Me","officialSearch":false,"youtubeId":"aFrQIJ5cbRc"},{"era":"FE3O4:FORWARD","kind":"DANCE PRACTICE","title":"NMIXX \"KNOW ABOUT ME\" Dance Practice","bvid":null,"date":"2025.03.20","keywords":"Know About Me dance practice","officialSearch":false,"youtubeId":"RBJvu2AEkHA"},{"era":"BLUE VALENTINE","kind":"MV","title":"NMIXX \"Blue Valentine\" M/V","bvid":"BV1CB4yzJEaH","date":"2025.10.13","keywords":"Blue Valentine","officialSearch":false,"youtubeId":"EmeW6li6bbo"},{"era":"BLUE VALENTINE","kind":"DANCE PRACTICE","title":"NMIXX \"Blue Valentine\" Dance Practice (Blue Character Ver.)","bvid":"BV1Dm4izgERd","date":"2025.10.15","keywords":"Blue Valentine dance practice","officialSearch":false,"coverYoutubeId":"R6QGiMFpq6g"},{"era":"HEAVY SERENADE","kind":"MV","title":"NMIXX \"Crescendo\" M/V","bvid":"BV1zY9rBJEBb","date":"2026.04.28","keywords":"Crescendo","officialSearch":false,"coverYoutubeId":"-SEKt_0pdHM"},{"era":"HEAVY SERENADE","kind":"DANCE PRACTICE","title":"NMIXX \"Crescendo\" Dance Practice","bvid":"BV1dSRMBpELJ","date":"2026.05.01","keywords":"Crescendo dance practice","officialSearch":false,"coverYoutubeId":"stmEaIMm49I"},{"era":"HEAVY SERENADE","kind":"DANCE PRACTICE","title":"NMIXX \"Heavy Serenade\" Dance Practice (Romance Serenade Ver.)","bvid":"BV1rL5S6jE4W","date":"2026.05.14","keywords":"Heavy Serenade dance practice","officialSearch":false,"coverYoutubeId":"LPue_feaTTM"},{"era":"STRANGE MUSE","kind":"MV","title":"NMIXX \"긴 소원 (Birthday Wish)\" M/V","bvid":"BV1Ben76vEwK","date":"2026.10.19","keywords":"Birthday Wish","officialSearch":false,"coverYoutubeId":"roHWN9fL2SM"},{"era":"STRANGE MUSE","kind":"DANCE PRACTICE","title":"NMIXX \"긴 소원 (Birthday Wish)\" Stage Practice","bvid":"BV1eGnv6CEaD","date":"2026.10.21","keywords":"Birthday Wish practice room","officialSearch":false,"coverYoutubeId":"QA4DVpNl_8U"},{"era":"ENTWURF","kind":"MV","title":"NMIXX \"DICE\" M/V","bvid":null,"date":"2022.09.19","keywords":"DICE official music video","officialSearch":false,"youtubeId":"p1bjnyDqI9k"},{"era":"PARTY O'CLOCK","kind":"MV","title":"NMIXX \"Party O’Clock\" M/V","bvid":null,"date":"2023.07.11","keywords":"Party O Clock official music video","officialSearch":false,"youtubeId":"Rd2wppggYxo"},{"era":"FE3O4:STICK OUT","kind":"MV","title":"NMIXX \"별별별 (See that?)\" M/V","bvid":null,"date":"2024.08.19","keywords":"See that official music video","officialSearch":false,"youtubeId":"_Q8Jskeps9w"},{"era":"HEAVY SERENADE","kind":"MV","title":"NMIXX \"Heavy Serenade\" M/V","bvid":null,"date":"2026.05.11","keywords":"Heavy Serenade official music video","officialSearch":false,"youtubeId":"6Ycn9qZK09I"},{"era":"FE3O4:BREAK","kind":"DANCE PRACTICE","title":"NMIXX \"Soñar (Breaker)\" Dance Practice (Moving ver.)","bvid":null,"date":"2023.12.05","keywords":"Sonar Breaker dance practice moving","officialSearch":false,"youtubeId":"_sNvoBDAaP0"},{"era":"AD MARE","kind":"DANCE PRACTICE","title":"NMIXX \"占 (TANK)\" Dance Practice","date":"2022.03.31","keywords":"TANK practice room","youtubeId":"kY1zVcDhUSU","officialSearch":true},{"era":"AD MARE","kind":"MV","title":"NMIXX \"안녕 개비! (Sung by NMIXX)\" M/V","date":"2022.05.02","keywords":"Hello Gabby OST music video","youtubeId":"xBrrdxtyWHw","officialSearch":true},{"era":"AD MARE","kind":"MV","title":"NMIXX \"스프링클 파티 (Sung by NMIXX)\" M/V","date":"2022.05.05","keywords":"Sprinkle Party music video","youtubeId":"0T8d3pRjmi4","officialSearch":true},{"era":"ENTWURF","kind":"DANCE PRACTICE","title":"NMIXX SEVENTEEN \"아주 나이스 (VERY NICE)\" Dance Practice","date":"2022.11.17","keywords":"Very Nice cover dance practice","youtubeId":"NPjZTfNEaLI","officialSearch":true},{"era":"FE3O4:BREAK","kind":"MV","title":"NMIXX \"蜚蜚 (FEIFEI)\" M/V","date":"2024.07.31","keywords":"FEIFEI music video","youtubeId":"zrYC3LEpc6w","officialSearch":true},{"era":"FE3O4:BREAK","kind":"DANCE PRACTICE","title":"NMIXX 2023 Music Bank Global Festival Dance Practice","date":"2023.12.18","keywords":"Music Bank Global Festival practice","youtubeId":"5hEF_epM8og","officialSearch":true},{"era":"FE3O4:BREAK","kind":"DANCE PRACTICE","title":"NMIXX \"Soñar (Breaker)\" Stage Practice","date":"2023.12.06","keywords":"Sonar Breaker stage practice","youtubeId":"4_vzrcxpT4I","officialSearch":true},{"era":"FE3O4:BREAK","kind":"DANCE PRACTICE","title":"NMIXX \"DASH\" Stage Practice","date":"2024.01.17","keywords":"DASH stage practice","youtubeId":"3SW3yPR4RK0","officialSearch":true},{"era":"FE3O4:BREAK","kind":"DANCE PRACTICE","title":"NMIXX 'MIXX UNIVERSITY' Preview Video | 'Run For Roses' Dance Practice","date":"2023.09.24","keywords":"Run For Roses dance practice MIXX UNIVERSITY","officialSearch":true,"youtubeId":"2Pdepo2oqY4"},{"era":"FE3O4:BREAK","kind":"DANCE PRACTICE","title":"NMIXX \"Run For Roses\" Stage Practice","date":"2024.01.29","keywords":"Run For Roses stage practice","youtubeId":"Y9Qs0JnTqMc","officialSearch":true},{"era":"FE3O4:BREAK","kind":"DANCE PRACTICE","title":"NMIXX 2nd Anniversary \"DASH\" Dance Practice Special ver.","date":"2024.02.22","keywords":"DASH anniversary dance practice special","youtubeId":"NcK3MoEmw3E","officialSearch":true},{"era":"FE3O4:STICK OUT","kind":"DANCE PRACTICE","title":"NMIXX \"별별별 (See that?)\" Stage Practice","date":"2024.08.22","keywords":"See that stage practice","youtubeId":"0M7mayi0cC4","officialSearch":true},{"era":"FE3O4:FORWARD","kind":"DANCE PRACTICE","title":"NMIXX \"KNOW ABOUT ME\" Stage Practice","date":"2025.03.19","keywords":"Know About Me stage practice","youtubeId":"nrnx39i0FDs","officialSearch":true},{"era":"BLUE VALENTINE","kind":"MV","title":"NMIXX \"TIC TIC (feat. Pabllo Vittar)\" M/V","date":"2026.03.23","keywords":"TIC TIC Pabllo Vittar music video","youtubeId":"1tkjwhhYIFU","officialSearch":true},{"era":"BLUE VALENTINE","kind":"DANCE PRACTICE","title":"NMIXX \"Blue Valentine\" Stage Practice","date":"2025.10.15","keywords":"Blue Valentine stage practice","youtubeId":"YYTav1uOf-o","officialSearch":true},{"era":"BLUE VALENTINE","kind":"DANCE PRACTICE","title":"NMIXX \"SPINNIN' ON IT\" Stage Practice","keywords":"Spinnin On It stage practice","youtubeId":"P3oBM3jkNtE","officialSearch":true,"date":"2025.10.07"},{"era":"BLUE VALENTINE","kind":"DANCE PRACTICE","title":"NMIXX \"SPINNIN' ON IT\" Dance Practice (Saja Boys Ver.)","keywords":"Spinnin On It dance practice Saja Boys version","youtubeId":"jNX6IuuTR6k","officialSearch":true,"date":"2025.10.08"},{"era":"BLUE VALENTINE","kind":"MV","title":"NMIXX Blue Valentine Core: “SPINNIN’ ON IT”","date":"2025.10.02","keywords":"Spinnin On It core official video","youtubeId":"RblIsNFR1j4","officialSearch":true}];
let selectedVideoEra = 'ALL';
let selectedVideoKind = 'ALL';


function coverKeyForVideo(video) { return video.youtubeId || video.bvid || ''; }

function videoUrlFor(video) {
  if (video.youtubeId) return `https://www.youtube.com/watch?v=${video.youtubeId}`;
  if (video.bvid) return `https://www.bilibili.com/video/${video.bvid}/`;
  return officialChannel;
}

function renderVideos(query = '') {
  const normalized = query.trim().toLowerCase();
  const filtered = videoItems.filter(video => {
    const matchesQuery = `${video.title} ${video.era} ${video.kind} ${video.keywords || ''}`.toLowerCase().includes(normalized);
    const matchesEra = selectedVideoEra === 'ALL' || video.era === selectedVideoEra;
    const matchesKind = selectedVideoKind === 'ALL' || video.kind === selectedVideoKind;
    return matchesQuery && matchesEra && matchesKind;
  });
  const grid = document.getElementById('video-grid');
  const count = document.getElementById('video-result-count');
  if (count) count.textContent = `${filtered.length} 条视频`;
  grid.innerHTML = filtered.map((video, index) => {
    const platform = video.youtubeId ? 'YOUTUBE' : 'BILIBILI';
    const thumb = video.youtubeId ? `https://i.ytimg.com/vi/${video.youtubeId}/hqdefault.jpg` : '';
    return `<article class="video-card" data-video-index="${index}">
      <a class="video-cover-link" href="${videoUrlFor(video)}" target="_blank" rel="noopener noreferrer" aria-label="打开 ${video.title}">
        <div class="video-cover" data-bvid="${video.bvid || ''}">
          <img class="video-thumb" ${thumb ? `src="${thumb}"` : ''} alt="${video.title} 封面" loading="lazy" decoding="async">
          <span class="play-mark" aria-hidden="true">▶</span>
          <span class="video-platform">${platform} · OPEN VIDEO ↗</span>
        </div>
      </a>
      <div class="video-meta">
        <div class="video-meta-top"><p>${video.era} · ${video.kind}</p>${coverKeyForVideo(video) ? `<button class="video-favorite ${savedVideoIds.has(coverKeyForVideo(video)) ? 'saved' : ''}" type="button" data-video-favorite="${coverKeyForVideo(video)}" aria-label="收藏视频" title="收藏视频">${savedVideoIds.has(coverKeyForVideo(video)) ? '★' : '☆'}</button>` : ''}</div>
        <h2>${video.title}</h2>
        <span>${video.date || ''} · <a href="${videoUrlFor(video)}" target="_blank" rel="noopener noreferrer">在原平台播放 ↗</a></span>
      </div>
    </article>`;
  }).join('') || '<p class="empty-state">当前筛选下没有已核实的 MV 或练习室视频</p>';
  loadVideoThumbnails(filtered);
}

async function loadBilibiliVideoCover(video, img, cover) {
  try {
    const response = await fetch(`/api/bilibili?bvid=${encodeURIComponent(video.bvid)}`);
    if (!response.ok) throw new Error('cover api unavailable');
    const data = await response.json();
    if (!data.pic) throw new Error('cover missing');
    img.onerror = () => cover.classList.add('cover-unavailable');
    img.src = data.pic;
  } catch (_) {
    cover.classList.add('cover-unavailable');
  }
}

async function loadVideoThumbnails(items) {
  const grid = document.getElementById('video-grid');
  let localCovers = {};
  try {
    const response = await fetch('/assets/video/covers.json', { cache: 'no-store' });
    if (response.ok) localCovers = await response.json();
  } catch (_) {
    localCovers = {};
  }

  const cards = [...grid.querySelectorAll('.video-card')];
  await Promise.all(cards.map(async (card, index) => {
    const video = items[index];
    const img = card.querySelector('.video-thumb');
    const cover = card.querySelector('.video-cover');
    if (!video || !img || !cover) return;

    const coverKey = video.youtubeId || video.bvid;
    const localCover = coverKey ? localCovers[coverKey] : null;

    if (localCover) {
      img.onerror = async () => {
        img.onerror = null;
        if (video.youtubeId) {
          img.onerror = () => cover.classList.add('cover-unavailable');
          img.src = `https://i.ytimg.com/vi/${video.youtubeId}/hqdefault.jpg`;
        } else if (video.coverYoutubeId) {
          img.onerror = async () => {
            img.onerror = null;
            if (video.bvid) await loadBilibiliVideoCover(video, img, cover);
            else cover.classList.add('cover-unavailable');
          };
          img.src = `https://i.ytimg.com/vi/${video.coverYoutubeId}/hqdefault.jpg`;
        } else if (video.bvid) {
          await loadBilibiliVideoCover(video, img, cover);
        } else {
          cover.classList.add('cover-unavailable');
        }
      };
      img.src = localCover;
      return;
    }

    if (video.youtubeId) {
      img.onerror = () => cover.classList.add('cover-unavailable');
      return;
    }

    // Thumbnail-only official YouTube ID; playback URL and BILIBILI label remain unchanged.
    if (video.coverYoutubeId) {
      img.onerror = async () => {
        img.onerror = null;
        if (video.bvid) await loadBilibiliVideoCover(video, img, cover);
        else cover.classList.add('cover-unavailable');
      };
      img.src = `https://i.ytimg.com/vi/${video.coverYoutubeId}/hqdefault.jpg`;
      return;
    }

    if (video.bvid) {
      await loadBilibiliVideoCover(video, img, cover);
    } else {
      cover.classList.add('cover-unavailable');
    }
  }));
}

document.querySelector('.official-channel').href = officialChannel;
document.getElementById('video-search').addEventListener('input', event => renderVideos(event.target.value));

document.querySelectorAll('[data-video-kind]').forEach(button => {
  button.addEventListener('click', () => {
    selectedVideoKind = button.dataset.videoKind;
    document.querySelectorAll('[data-video-kind]').forEach(item => item.classList.toggle('selected', item === button));
    renderVideos(document.getElementById('video-search').value);
  });
});

document.getElementById('video-era-filter').addEventListener('change', event => {
  selectedVideoEra = event.target.value;
  renderVideos(document.getElementById('video-search').value);
});

renderVideos();

document.getElementById('video-grid').addEventListener('click', event => {
  const button = event.target.closest('[data-video-favorite]');
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  if (window.NSWERAccount?.isAuthenticated()) {
    window.NSWERAccount.toggleFavorite('video', button.dataset.videoFavorite);
  } else {
    showToast('请先登录后使用收藏功能');
  }
});

window.NSWERMedia = {
  getPhotos: () => photoAssets,
  setMemberPhotos(items) { memberPhotos = items; combinePhotos(); },
  getVideos: () => videoItems,
  isFavorite: (type, id) => type === 'photo' ? savedPhotoIds.has(String(id)) : savedVideoIds.has(String(id)),
  setFavorite: (type, id, saved) => {
    if (type === 'photo') {
      const value = String(id);
      if (saved) savedPhotoIds.add(value); else savedPhotoIds.delete(value);
      try { localStorage.setItem(FAVORITES_KEY, JSON.stringify([...savedPhotoIds])); } catch (_) {}
      renderPhotos();
    } else {
      const value = String(id);
      if (saved) savedVideoIds.add(value); else savedVideoIds.delete(value);
      try { localStorage.setItem('nswerworld-video-favorites-v1', JSON.stringify([...savedVideoIds])); } catch (_) {}
      renderVideos(document.getElementById('video-search').value);
    }
  },
  getLocalPhotoFavorites: () => [...savedPhotoIds].map(String),
  getLocalVideoFavorites: () => [...savedVideoIds].map(String)
};
