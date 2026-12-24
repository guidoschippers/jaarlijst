import * as spotify from './spotify.js';
import { Player, BrowserBackend, DeviceBackend, DemoBackend, wholeAlbum } from './player.js';
import { groupAlbums, prepareAlbums } from './albums.js';
import { demoPlaylist, demoAlbumPlaylist } from './demo.js';
import { qrSvg } from './qr.js';

const { store } = spotify;
const $ = (id) => document.getElementById(id);
const show = $('show');

const THIS_BROWSER = 'browser';
const ORDERS = ['down', 'up', 'oldest', 'newest'];
const browserBackend = new BrowserBackend();

// Eerst de terugkeer van Spotify verwerken: dat zet het adres van de playlist terug.
const loginError = await spotify.finishLogin().then(() => '', (error) => error.message);

// Het adres is playlist?<playlist-ID>&order=<volgorde>, met &albums erachter voor de albumweergave
const query = new URLSearchParams(location.search);
const demo = query.has('demo');
const playlistId = demo ? null : location.search.match(/^\?([A-Za-z0-9]{22})(?![A-Za-z0-9])/)?.[1] ?? null;

let playlist = null;
let albumMode = query.has('albums');
let items = []; // wat er gepresenteerd wordt: de nummers, of de albums

// ==================== Startscherm ====================

function message(text) {
  for (const element of document.querySelectorAll('.message')) element.textContent = text;
}

function showName(name) {
  $('heading').textContent = document.title = name;
}

const madeBy = () => (playlist.owner ? `Gemaakt door ${playlist.owner}` : '');
const chosenOrder = () => new FormData($('choose')).get('order');

function showSetup() {
  // Zonder login geeft Spotify de nummers niet, dus dan staat er alleen de inlogknop.
  const needsLogin = Boolean(playlistId) && !spotify.isLoggedIn();
  show.hidden = true;
  $('login-screen').hidden = !needsLogin;
  $('setup').hidden = needsLogin;
  $('device-field').hidden = demo;
  $('logout').hidden = demo || !spotify.isLoggedIn();
  updateResume();
}

function usePlaylist(loaded) {
  playlist = loaded;
  setImage($('found-cover'), playlist.cover);
  showName(playlist.name);
  $('found-owner').textContent = madeBy();
  useItems();
}

const amount = (count, one, many) => `${count} ${count === 1 ? one : many}`;

function useItems() {
  if (albumMode) {
    playlist.grouped ??= groupAlbums(playlist.tracks);
    items = playlist.grouped.albums;
  } else {
    items = playlist.tracks;
  }
  const count = items.length;
  const loose = albumMode ? playlist.grouped.loose : 0;
  $('found-count').textContent = albumMode
    ? amount(count, 'album', 'albums') + (count && loose ? `, ${amount(loose, 'los nummer', 'losse nummers')} overgeslagen` : '')
    : amount(count, 'nummer', 'nummers');
  message(count ? '' : 'Er staan geen albums in deze playlist.');
  $('order-down').textContent = `${count} → 1`;
  $('order-up').textContent = `1 → ${count}`;
  $('start').disabled = !count;
  updateResume();
  items.forEach(prepareCover);
  if (albumMode) prepareAlbums(sequence(chosenOrder()));
}

function updateResume() {
  const saved = store.get('progress');
  const usable = playlist && saved?.id === playlist.id && Boolean(saved.albums) === albumMode
    && saved.step > 0 && saved.step <= items.length * 2;
  $('resume').hidden = !usable;
  if (!usable) return;
  const index = Math.floor((saved.step - 1) / 2);
  $('resume').textContent = `Verder bij ${albumMode ? 'album' : 'nummer'} ${numberAt(index, sequence(saved.order), saved.order)}`;
}

async function fillDevices() {
  const select = $('device');
  const chosen = select.value || store.get('device') || THIS_BROWSER;
  const options = [new Option('Dit apparaat', THIS_BROWSER)];
  try {
    for (const device of await spotify.loadDevices()) {
      if (device.name !== 'Jaarlijst') options.push(new Option(device.name, device.id));
    }
  } catch { /* zonder lijst blijft dit apparaat over; echte problemen meldt de playlist zelf */ }
  select.replaceChildren(...options);
  select.value = options.some((o) => o.value === chosen) ? chosen : THIS_BROWSER;
}

$('login').onclick = () => spotify.login().catch((error) => message(error.message));
$('logout').onclick = () => {
  spotify.logout();
  location.reload();
};
$('retry').onclick = () => location.reload();
$('refresh-devices').onclick = fillDevices;
// Het adres volgt de keuze, zodat je het altijd zo kunt delen.
$('choose').onchange = (event) => {
  if (!['order', 'albums'].includes(event.target.name)) return;
  albumMode = $('albums').checked;
  history.replaceState(null, '', `playlist?${demo ? 'demo' : playlistId}&order=${chosenOrder()}${albumMode ? '&albums' : ''}`);
  if (demo) usePlaylist(albumMode ? demoAlbumPlaylist : demoPlaylist);
  else if (playlist) useItems();
};
$('auto').onchange = () => store.set('auto', $('auto').checked);
$('choose').onsubmit = (event) => {
  event.preventDefault();
  if (playlist) start(chosenOrder(), 0);
};
$('resume').onclick = () => {
  const { order, step } = store.get('progress');
  // Terug naar het cijfer, zodat het nummer opnieuw aangekondigd kan worden.
  start(order, step - ((step + 1) % 2));
};

async function start(order, firstStep) {
  const device = $('device').value;
  const backend = demo ? new DemoBackend() : device === THIS_BROWSER ? browserBackend : new DeviceBackend(device);
  backend.unlock();
  document.documentElement.requestFullscreen?.().catch(() => {});
  navigator.wakeLock?.request('screen').catch(() => {});

  $('start').disabled = $('resume').disabled = true;
  message(demo ? '' : 'Speler klaarzetten…');
  try {
    await backend.connect();
    backend.unlock();
    if (!demo) store.set('device', device);
    message('');
    openShow(order, backend, firstStep);
  } catch (error) {
    message(error.message);
    if (document.fullscreenElement) document.exitFullscreen();
  } finally {
    $('start').disabled = $('resume').disabled = false;
  }
}

// ==================== Presentatie ====================
//
// Stap 0 is de opening, daarna heeft elk nummer twee stappen: eerst alleen het
// cijfer (oneven), dan de onthulling met muziek (even). De laatste stap is het overzicht.

let player = null;
let tracks = [];
let order = 'down';
let step = 0;

// Automatisch afspelen: de opening en elk cijfer blijven even staan en gaan dan vanzelf verder.
const INTRO_TIME = 5000;
const NUMBER_TIME = 3000;
const MAX_FAILURES = 3; // zoveel nummers op rij die niet starten: dan ligt het niet aan het nummer
let auto = false;
let autoTimer;
let failures = 0;
let autoRevealedAt = -Infinity;

function continueAfter(time) {
  clearTimeout(autoTimer);
  if (!auto) return;
  autoTimer = setTimeout(() => {
    go(step + 1);
    if (isReveal()) autoRevealedAt = performance.now();
  }, time);
}

// Wie net na een automatische onthulling klikt of drukt, wilde zelf onthullen en niet verder.
const justRevealed = () => isReveal() && performance.now() - autoRevealedAt < 800;
const next = () => { if (!justRevealed()) go(step + 1); };

// Volgordes: 'down' en 'up' volgen de plek in de playlist, 'oldest' en 'newest' de datum van toevoegen.
const isByDate = (direction) => direction === 'oldest' || direction === 'newest';

function sequence(direction) {
  const list = isByDate(direction)
    ? items.toSorted((a, b) => Date.parse(a.addedAt ?? '1970-01-01') - Date.parse(b.addedAt ?? '1970-01-01'))
    : items;
  return direction === 'down' || direction === 'newest' ? list.toReversed() : list;
}

// Op datum telt het grote cijfer gewoon op; anders is het de plek in de playlist.
const numberAt = (index, list, direction) => (isByDate(direction) ? index + 1 : list[index].rank);

const lastStep = () => tracks.length * 2 + 1;
const isReveal = () => step > 0 && step < lastStep() && step % 2 === 0;

function openShow(direction, backend, firstStep) {
  order = direction;
  tracks = sequence(order);
  auto = $('auto').checked;
  failures = 0;
  player = new Player(backend);
  player.onEnd = () => go(step + 1);
  player.onStart = () => { failures = 0; };
  player.onError = (error, started) => {
    toast(`Afspelen lukt niet. ${error.message}`);
    // Sla een nummer dat niet start over. Een lokaal bestand speelt nooit, dus dat telt niet als storing.
    if (!started && (player.track?.local || ++failures < MAX_FAILURES)) continueAfter(NUMBER_TIME);
  };
  player.onSeekError = (error) => {
    const text = `Springen lukt niet. ${error.message}`;
    toast(text);
    setTimeout(() => { if ($('toast').textContent === text) toast(''); }, 5000);
  };

  setImage($('intro-cover'), playlist.cover);
  $('follow').hidden = demo;
  if (!demo) {
    const link = `https://open.spotify.com/playlist/${playlist.id}`;
    $('open-spotify').href = link;
    $('qr').innerHTML = qrSvg(link);
  }
  $('intro-name').textContent = $('finale-name').textContent = playlist.name;
  $('intro-owner').textContent = $('finale-owner').textContent = madeBy();
  show.classList.toggle('albums', albumMode);
  $('open-album').hidden = demo;
  buildGrid();

  $('setup').hidden = true;
  show.hidden = false;
  go(firstStep);
  requestAnimationFrame(drawProgress);
  wake();
}

function closeShow() {
  clearTimeout(autoTimer);
  player.destroy();
  player = null;
  delete show.dataset.screen;
  show.classList.remove('revealed');
  toast('');
  if (document.fullscreenElement) document.exitFullscreen();
  showSetup();
}

function go(target) {
  step = Math.max(0, Math.min(lastStep(), target));
  store.set('progress', { id: playlist.id, order, step, albums: albumMode });
  toast('');
  clearTimeout(autoTimer);

  const screen = step === 0 ? 'intro' : step === lastStep() ? 'finale' : 'track';
  const changedScreen = show.dataset.screen !== screen;
  show.dataset.screen = screen;

  if (screen === 'track') {
    const index = Math.floor((step - 1) / 2);
    showTrack(tracks[index], numberAt(index, tracks, order), changedScreen);
  } else {
    show.classList.remove('revealed');
    show.style.removeProperty('--bg');
    show.style.removeProperty('--ink');
    player.stop();
  }
  $('prev').disabled = step === 0;
  $('next').disabled = step === lastStep();
  $('next').querySelector('span').textContent = step % 2 === 1 && screen === 'track' ? 'Onthul' : 'Volgende';
  if (screen !== 'finale' && !isReveal()) continueAfter(step === 0 ? INTRO_TIME : NUMBER_TIME);
}

function showTrack(track, rank, changedScreen) {
  const number = $('number');
  const reveal = isReveal();
  const newNumber = changedScreen || number.textContent !== String(rank);

  show.style.setProperty('--bg', track.colors.bg);
  show.style.setProperty('--ink', track.colors.ink);
  if (newNumber) {
    const digits = String(rank).length;
    number.textContent = rank;
    number.style.setProperty('--digits', digits);
    number.classList.remove('enter');
    void number.offsetWidth; // start de animatie opnieuw
    number.classList.add('enter');
    setImage($('cover'), track.cover);
    $('cover').alt = `Hoes van ${track.title}`;
    $('title').textContent = track.title;
    $('artist').textContent = track.artist;
    $('album').textContent = albumName(track);
    $('now').textContent = '';
    if (track.isAlbum && !demo) $('open-album').href = spotifyLink(track);
  }
  show.classList.toggle('revealed', reveal);
  show.classList.remove('running');
  fitNumber();

  if (reveal) {
    fitTitle();
    if (track.isAlbum) playAlbum(track, false);
    else player.play(track);
  } else {
    player.stop();
  }
}

// Het album waar een nummer op staat. Een single heet meestal net als het nummer zelf; dat zegt niets extra.
function albumName({ album, title }) {
  if (!album || (album.type === 'single' && album.name === title)) return '';
  return album.name;
}

// Speelt van een album het best beluisterde nummer, of het hele album.
let whole = false;

async function playAlbum(album, all) {
  whole = all;
  $('whole').textContent = all ? `Speel alleen ${album.best ? 'het beste' : 'één'} nummer` : 'Speel hele album';
  const [current, atStep] = [player, step];
  // Meestal is het beste nummer allang bekend; anders wacht de muziek er even op.
  await Promise.race([album.ready, new Promise((resolve) => setTimeout(resolve, 3000))]);
  if (player !== current || step !== atStep || whole !== all) return;
  // Zonder cijfers een willekeurig nummer, en bij terugkomen weer hetzelfde.
  album.random ??= album.tracks[Math.floor(Math.random() * album.tracks.length)];
  player.play(all ? wholeAlbum(album) : album.best ?? album.random);
}

function nowPlaying() {
  const { track } = player;
  if (!track) return '';
  if (track.parts) return `${player.part + 1} van ${track.parts.length}: ${track.parts[player.part].title}`;
  return tracks.some((album) => album.best === track) ? `Best beluisterd: ${track.title}` : track.title;
}

const isPortrait = () => innerHeight > innerWidth;

// Het cijfer past in de linkerhelft, of op een staand scherm in de bovenste strook.
function fitNumber() {
  const number = $('number');
  const scale = isPortrait() ? (innerHeight * 0.24) / number.offsetHeight : (innerWidth * 0.42) / number.offsetWidth;
  number.style.setProperty('--shrink', Math.min(0.8, scale));
}

function fitTitle() {
  const names = $('names');
  const maxHeight = parseFloat(getComputedStyle(names).maxHeight);
  const perWidth = isPortrait() ? 1.7 : 0.75;
  for (let size = 15; size >= 4; size -= 0.5) {
    names.style.setProperty('--title', `min(${size}vh, ${size * perWidth}vw)`);
    if (names.scrollHeight <= maxHeight && names.scrollWidth <= names.clientWidth) break;
  }
}

// Het cijfer vult van onder naar boven. De cijfers vullen hun tekstvak niet helemaal,
// dus de echte onder- en bovenkant wordt gemeten.
let inkBottom = 0;
let inkTop = 1;

function measureNumber() {
  const context = document.createElement('canvas').getContext('2d');
  context.font = `900 100px ${getComputedStyle($('number')).fontFamily}`;
  const m = context.measureText('0');
  const baseline = (100 - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxDescent;
  inkBottom = (baseline - m.actualBoundingBoxDescent) / 100;
  inkTop = (baseline + m.actualBoundingBoxAscent) / 100;
}

// Hoe ver het nummer is als het cijfer tot deze hoogte op het scherm gevuld is.
// Geeft null boven of onder het zichtbare cijfer, op een kleine marge na.
function progressAt(y) {
  const box = $('number').getBoundingClientRect();
  const fill = (box.bottom - y) / box.height;
  if (fill < inkBottom - 0.02 || fill > inkTop + 0.02) return null;
  return Math.max(0, Math.min(1, (fill - inkBottom) / (inkTop - inkBottom)));
}

let shownLabel = '';

function drawProgress() {
  if (!player) return;
  const reveal = isReveal();
  const fill = reveal ? inkBottom + player.progress * (inkTop - inkBottom) : 1;
  $('number').style.setProperty('--p', `${(fill * 100).toFixed(2)}%`);
  // Na de verhuizing van het cijfer volgt de vulling de muziek zonder vertraging.
  if (reveal && player.position > 1200) show.classList.add('running');

  const label = reveal && !player.playing ? 'Speel af' : 'Pauze';
  if (label !== shownLabel) $('toggle').querySelector('span').textContent = shownLabel = label;
  $('toggle').disabled = !reveal;
  if (albumMode && reveal) {
    const now = nowPlaying();
    if (now && $('now').textContent !== now) $('now').textContent = now;
  }
  requestAnimationFrame(drawProgress);
}

// Het adres van een nummer of album in Spotify. Lokale bestanden en de demo hebben er geen.
function spotifyLink(track) {
  if (demo || track.local) return null;
  if (track.isAlbum) return `https://open.spotify.com/album/${track.id}`;
  const [, type, id] = track.uri.split(':');
  return `https://open.spotify.com/${type}/${id}`;
}

function buildGrid() {
  const list = isByDate(order) ? tracks : items;
  const count = list.length;
  const columns = Math.max(1, Math.min(6, Math.round(Math.sqrt(count * (demo ? 1.2 : 0.75)))));
  $('grid').style.setProperty('--cols', columns);
  $('grid').style.setProperty('--rows', Math.min(6, Math.ceil(count / columns)) + 1);
  $('grid').replaceChildren(...list.map((track, index) => {
    const item = document.createElement('li');
    const link = document.createElement('a');
    const image = document.createElement('img');
    const rank = document.createElement('b');
    const names = document.createElement('div');
    const title = document.createElement('strong');
    const artist = document.createElement('span');
    image.alt = '';
    setImage(image, track.cover);
    rank.textContent = numberAt(index, list, order);
    title.textContent = track.title;
    artist.textContent = track.artist;
    names.append(title, artist);
    link.append(image, rank, names);
    const url = spotifyLink(track);
    if (url) Object.assign(link, { href: url, target: '_blank', rel: 'noopener' });
    item.append(link);
    return item;
  }));
}

// ---------- Bediening ----------

const toggleFullscreen = () =>
  document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();

$('prev').onclick = () => go(step - 1);
$('next').onclick = next;
$('toggle').onclick = () => player.toggle();
$('fullscreen').onclick = toggleFullscreen;
$('quit').onclick = closeShow;
$('whole').onclick = (event) => {
  playAlbum(tracks[step / 2 - 1], !whole);
  if (event.detail) $('whole').blur(); // na een muisklik blijft de spatiebalk pauzeren
};

// Klikken op het scherm gaat verder, behalve tijdens een nummer: zo skipt niemand per ongeluk.
// Dan springt een klik op het cijfer naar die plek in het nummer.
show.onclick = (event) => {
  if (event.target.closest('#controls, a')) return;
  if (!isReveal()) return go(step + 1);
  if (event.target !== $('number') || event.detail > 1 || justRevealed()) return;
  const progress = progressAt(event.clientY);
  if (progress !== null) player.seek(progress);
};

const keys = {
  ArrowRight: next,
  PageDown: next,
  ArrowLeft: () => go(step - 1),
  PageUp: () => go(step - 1),
  Enter: () => { if (!isReveal()) go(step + 1); },
  ' ': () => (isReveal() && !justRevealed() ? player.toggle() : next()),
  p: () => { if (isReveal()) player.toggle(); },
  a: () => { if (albumMode && isReveal()) $('whole').click(); },
  f: toggleFullscreen,
};

addEventListener('keydown', (event) => {
  if (!player || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest?.('a') && event.key === 'Enter') return; // Enter opent de link
  const onButton = event.target.closest?.('#controls button, #whole');
  if (onButton && (event.key === ' ' || event.key === 'Enter') && !show.classList.contains('idle')) return;
  const action = keys[event.key] ?? keys[event.key.toLowerCase()];
  if (!action) return;
  event.preventDefault();
  action();
});

let idleTimer;
function wake() {
  show.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    show.classList.add('idle');
    document.activeElement?.blur();
  }, 2500);
}
addEventListener('pointermove', wake);
addEventListener('pointerdown', wake);
$('controls').addEventListener('focusin', wake);

// Het scherm mag niet uitvallen; de browser vergeet dit als het tabblad even weg is.
document.addEventListener('visibilitychange', () => {
  if (player && !document.hidden) navigator.wakeLock?.request('screen').catch(() => {});
});

addEventListener('resize', () => {
  if (!player || show.dataset.screen !== 'track') return;
  fitNumber();
  fitTitle();
});

function toast(text) {
  $('toast').textContent = text;
}

// ==================== Hoezen en kleuren ====================

function setImage(image, url) {
  if (url) image.src = url;
  else image.removeAttribute('src');
}

// Laadt de hoes alvast en haalt er de achtergrondkleur uit.
function prepareCover(track) {
  if (track.colors) return;
  track.colors = colorsFor([(track.rank * 47) % 360, 0.55, 0.4]);
  if (!track.cover) return;
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.onload = () => { track.colors = colorsFor(dominantColor(image)); };
  image.src = track.cover;
}

function dominantColor(image) {
  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);

  // Tel pixels per kleurvak; levendige kleuren wegen zwaarder dan grijs.
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const key = `${r >> 5},${g >> 5},${b >> 5}`;
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0, weight: 0 };
    const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    bucket.r += r; bucket.g += g; bucket.b += b;
    bucket.n++;
    bucket.weight += 0.15 + chroma;
    buckets.set(key, bucket);
  }
  const best = [...buckets.values()].reduce((a, b) => (b.weight > a.weight ? b : a));
  return toHsl(best.r / best.n, best.g / best.n, best.b / best.n);
}

function toHsl(r, g, b) {
  [r, g, b] = [r / 255, g / 255, b / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function luminance(h, s, l) {
  const channel = (n) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
}

const css = (h, s, l) => `hsl(${h.toFixed(0)} ${(s * 100).toFixed(0)}% ${(l * 100).toFixed(0)}%)`;

// Kiest bij de achtergrond een lichte of donkere tint van dezelfde kleur, met genoeg contrast.
function colorsFor([h, s, l]) {
  l = Math.max(0.14, Math.min(0.86, l));
  const light = [h, Math.min(s, 0.7), 0.95];
  const dark = [h, Math.min(s, 0.6), 0.08];
  const contrast = (a, b) => {
    const [x, y] = [luminance(...a), luminance(...b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  };
  const ink = contrast(light, [h, s, l]) >= contrast(dark, [h, s, l]) ? light : dark;
  const direction = ink === light ? -0.01 : 0.01;
  while (contrast(ink, [h, s, l]) < 5.5 && l > 0.05 && l < 0.95) l += direction;
  return { bg: css(h, s, l), ink: css(...ink) };
}

// ==================== Begin ====================

async function init() {
  document.fonts.load('900 100px "Big Shoulders Display"', '0').catch(() => {}).finally(measureNumber);
  const order = ORDERS.includes(query.get('order')) ? query.get('order') : 'down';
  document.querySelector(`[name=order][value=${order}]`).checked = true;
  $('albums').checked = albumMode;
  $('auto').checked = Boolean(store.get('auto'));
  showSetup();

  if (demo) {
    $('choose').hidden = false;
    return usePlaylist(albumMode ? demoAlbumPlaylist : demoPlaylist);
  }
  if (!playlistId) {
    showName('Jaarlijst');
    return message(loginError || 'Deze link is niet compleet. Kies hieronder een playlist.');
  }

  // De naam staat zo al in het tabblad voordat iemand inlogt.
  const preview = spotify.previewPlaylist(playlistId).then((found) => {
    if (playlist) return;
    showName(found?.name ?? 'Playlist');
    setImage($('found-cover'), found?.cover);
  });
  $('choose').hidden = false;
  message(loginError);
  if (!spotify.isLoggedIn()) return;

  browserBackend.connect().catch(() => {}); // fouten komen bij Start in beeld
  fillDevices();
  message('Nummers ophalen…');
  try {
    usePlaylist(await spotify.loadPlaylist(playlistId));
  } catch (error) {
    await preview;
    message(error.message);
    $('retry').hidden = false;
    if (!spotify.isLoggedIn()) showSetup();
  }
}

init();
