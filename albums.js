// Albumweergave: voegt de nummers van een playlist samen tot albums en zoekt per album het best beluisterde nummer.

import { api } from './spotify.js';

// ---------- Groeperen ----------

// De albums staan op de plek van hun eerste nummer in de playlist.
// Losse nummers tussen complete albums vallen af; staat er van elk album maar een deel in, dan telt alles mee.
export function groupAlbums(tracks) {
  const groups = new Map();
  for (const track of tracks) {
    if (!track.album?.id || track.local) continue;
    if (!groups.has(track.album.id)) groups.set(track.album.id, []);
    const group = groups.get(track.album.id);
    if (!group.some(({ uri }) => uri === track.uri)) group.push(track);
  }

  const all = [...groups.values()];
  const complete = all.filter((group) => {
    const { total, type } = group[0].album;
    return group.length >= (total ?? group.length) / 2 && (type !== 'single' || group.length >= 4);
  });
  const chosen = complete.length ? complete : all;

  const albums = chosen.map((group, i) => {
    const { id, name, artist, total } = group[0].album;
    return {
      isAlbum: true,
      rank: i + 1,
      id,
      title: name,
      artist,
      cover: group[0].cover,
      addedAt: group.map((track) => track.addedAt).filter(Boolean).sort()[0] ?? null,
      total: total ?? group.length,
      tracks: group.toSorted((a, b) => a.disc - b.disc || a.trackNumber - b.trackNumber),
      best: null, // het best beluisterde nummer, zodra dat bekend is
      ready: null,
    };
  });
  return { albums, loose: tracks.length - chosen.reduce((sum, group) => sum + group.length, 0) };
}

// ---------- Voorbereiden ----------

// Zoekt van alle albums het beste nummer op, in de volgorde waarin ze aan de beurt komen.
// Twee tegelijk, want Deezer staat tien verzoeken per seconde toe.
export function prepareAlbums(albums) {
  const lanes = [Promise.resolve(), Promise.resolve()];
  albums.forEach((album, i) => {
    if (album.ready) return;
    const lane = i % lanes.length;
    album.ready = lanes[lane] = lanes[lane].then(() => prepare(album)).catch((error) => {
      console.warn('Album', album.title, error.message);
    });
  });
}

async function prepare(album) {
  if (album.tracks.length < album.total) await completeTracks(album).catch(() => {});
  if (album.tracks[0].popularity === undefined) await addPopularity(album);
  const known = album.tracks.filter((track) => track.popularity != null);
  if (known.length) album.best = known.reduce((a, b) => (b.popularity > a.popularity ? b : a));
}

// Staat niet het hele album in de playlist, haal dan de ontbrekende nummers op.
async function completeTracks(album) {
  const items = [];
  for (let offset = 0, total = 1; offset < total; offset += 50) {
    const page = await api(`/albums/${album.id}/tracks?limit=50&offset=${offset}`);
    items.push(...page.items);
    total = page.total;
  }
  if (!items.length) return;
  album.tracks = items.map((item) => ({
    uri: item.uri,
    title: item.name,
    artist: item.artists.map((a) => a.name).join(', '),
    duration: item.duration_ms,
    local: false,
  }));
}

// ---------- Populariteit ----------
//
// Spotify geeft niet meer door hoe vaak een nummer beluisterd wordt. Deezer wel, zonder login.

const key = (text) => text.normalize('NFD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const titleKey = (title) => key(title
  .replace(/\s*[([](feat|ft|with|met)\b[^)\]]*[)\]]/gi, '')
  .replace(/\s*[([][^)\]]*(remaster|\d{4} mix)[^)\]]*[)\]]/gi, '')
  .replace(/\s+-\s+[^-]*(remaster|\d{4} mix).*$/i, ''));

const plainAlbumName = (name) => name
  .replace(/\s*[([][^)\]]*(deluxe|remaster|\d{4} mix|edition|version|expanded|anniversary|bonus)[^)\]]*[)\]]/gi, '')
  .replace(/\s+-\s+[^-]*(remaster|deluxe|edition).*$/i, '')
  .trim() || name;

async function addPopularity(album) {
  const name = plainAlbumName(album.title);
  const artists = album.artist.split(', ').map(key);
  const various = album.artist === 'Various Artists';
  const search = encodeURIComponent(various ? name : `${album.artist.split(', ')[0]} ${name}`);

  const found = await deezer(`search/album?limit=10&q=${search}`);
  const match = found.find((other) => key(plainAlbumName(other.title)) === key(name)
    && (various || artists.includes(key(other.artist.name))));
  const onAlbum = match ? await deezer(`album/${match.id}/tracks?limit=200`) : [];
  // Elke uitgave van een nummer telt apart, dus kijk ook naar andere uitgaven van deze artiest.
  const songs = await deezer(`search?limit=50&q=${search}`);
  rate(album, [...onAlbum, ...songs.filter((song) => various || artists.includes(key(song.artist.name)))]);
}

// Zet de cijfers bij de nummers. Zijn er te weinig bekend, dan is de beste kiezen gokken en gebeurt er niets.
function rate(album, songs) {
  const ranks = new Map();
  for (const song of songs) {
    const title = titleKey(song.title);
    ranks.set(title, Math.max(ranks.get(title) ?? 0, song.rank));
  }
  const values = album.tracks.map((track) => ranks.get(titleKey(track.title)) ?? null);
  if (values.filter((value) => value !== null).length < album.tracks.length / 2) return;
  album.tracks.forEach((track, i) => { track.popularity = values[i]; });
}

// Deezer is vanuit een webpagina alleen als script te laden. Dat gebeurt in een afgesloten frame,
// zodat dat script niet bij deze pagina of de Spotify-login kan.
const FRAME = `<script>
  onmessage = ({ data: { id, path } }) => {
    const done = (data) => parent.postMessage({ id, data }, '*');
    window['cb' + id] = done;
    const script = document.createElement('script');
    script.referrerPolicy = 'no-referrer';
    script.src = 'https://api.deezer.com/' + path + '&output=jsonp&callback=cb' + id;
    script.onerror = () => done(null);
    script.onload = () => script.remove();
    document.head.append(script);
  };
<\/script>`;

let frameLoading = null;
let lastId = 0;

function loadFrame() {
  frameLoading ??= new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.sandbox = 'allow-scripts';
    frame.hidden = true;
    frame.srcdoc = FRAME;
    frame.onload = () => resolve(frame.contentWindow);
    document.body.append(frame);
  });
  return frameLoading;
}

async function deezer(path) {
  const frame = await loadFrame();
  for (let attempt = 0; ; attempt++) {
    const answer = await new Promise((resolve, reject) => {
      const id = ++lastId;
      const finish = (action) => {
        clearTimeout(timer);
        removeEventListener('message', receive);
        action();
      };
      const receive = (event) => {
        if (event.source !== frame || event.data?.id !== id) return;
        finish(() => (event.data.data ? resolve(event.data.data) : reject(new Error('Deezer is niet bereikbaar'))));
      };
      const timer = setTimeout(() => finish(() => reject(new Error('Deezer antwoordt niet'))), 8000);
      addEventListener('message', receive);
      frame.postMessage({ id, path }, '*');
    });
    if (Array.isArray(answer.data)) return answer.data;
    // Code 4: te veel verzoeken in korte tijd.
    if (answer.error?.code !== 4 || attempt === 3) throw new Error(answer.error?.message ?? 'Deezer gaf geen lijst');
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
