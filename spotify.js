// Inloggen bij Spotify (PKCE, dus zonder geheime sleutel) en de Web API.

import { CLIENT_ID } from './config.js';

// De map waar de pagina staat; op GitHub Pages is dat niet de hoofdmap van het domein.
export const BASE_URL = new URL('.', location.href).href;
const isLocal = location.hostname === '127.0.0.1';
export const REDIRECT_URI = BASE_URL + (isLocal ? 'callback' : 'playlist');

const SCOPES = [
  'playlist-read-private',
  'playlist-read-collaborative',
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
].join(' ');

const store = {
  get: (key) => JSON.parse(localStorage.getItem('jaarlijst.' + key) ?? 'null'),
  set: (key, value) => localStorage.setItem('jaarlijst.' + key, JSON.stringify(value)),
  remove: (key) => localStorage.removeItem('jaarlijst.' + key),
};
export { store };

export class SpotifyError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// ---------- Inloggen ----------

const base64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

const randomString = () => base64url(crypto.getRandomValues(new Uint8Array(48)));

// Lokaal mag het ook de Client ID zijn die eerder op het oude koppelscherm is ingevuld.
const clientId = () => CLIENT_ID || store.get('clientId');

export async function login() {
  if (!clientId()) throw new SpotifyError('Deze site is nog niet gekoppeld aan Spotify. Vul de Client ID in config.js in.');
  const verifier = randomString();
  const state = randomString();
  store.set('pkce', { verifier, state, returnTo: location.href });

  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const params = new URLSearchParams({
    client_id: clientId(),
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    state,
    code_challenge_method: 'S256',
    code_challenge: base64url(new Uint8Array(hash)),
  });
  location.assign('https://accounts.spotify.com/authorize?' + params);
}

export function logout() {
  store.remove('tokens');
}

export const isLoggedIn = () => Boolean(store.get('tokens'));

// Verwerkt de terugkeer van de inlogpagina en herstelt het adres van de playlist.
// Gooit een leesbare fout als het misging.
export async function finishLogin() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return;
  const pkce = store.get('pkce');
  history.replaceState(null, '', pkce?.returnTo ?? BASE_URL + 'playlist');
  store.remove('pkce');

  if (params.get('error')) throw new SpotifyError('Je hebt Spotify geen toestemming gegeven. Probeer het opnieuw.');
  if (!pkce || pkce.state !== params.get('state')) {
    throw new SpotifyError('Het inloggen klopte niet helemaal. Probeer het opnieuw.');
  }
  await requestTokens({
    grant_type: 'authorization_code',
    code: params.get('code'),
    redirect_uri: REDIRECT_URI,
    code_verifier: pkce.verifier,
  });
}

async function requestTokens(body) {
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId(), ...body }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 400) logout();
    throw new SpotifyError(
      `Inloggen bij Spotify is mislukt (${data.error_description ?? response.status}). Log opnieuw in.`,
      response.status,
    );
  }
  store.set('tokens', {
    access: data.access_token,
    // Spotify stuurt niet altijd een nieuwe refresh token mee; dan blijft de oude geldig.
    refresh: data.refresh_token ?? store.get('tokens')?.refresh,
    expires: Date.now() + data.expires_in * 1000,
  });
}

let refreshing = null;

export async function getToken({ force = false } = {}) {
  const tokens = store.get('tokens');
  if (!tokens) throw new SpotifyError('Je bent niet meer ingelogd bij Spotify.', 401);
  if (!force && Date.now() < tokens.expires - 60_000) return tokens.access;
  refreshing ??= requestTokens({ grant_type: 'refresh_token', refresh_token: tokens.refresh })
    .finally(() => { refreshing = null; });
  await refreshing;
  return store.get('tokens').access;
}

// ---------- Web API ----------

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function api(path, { method = 'GET', body } = {}) {
  let refreshed = false;
  for (let attempt = 0; ; attempt++) {
    const token = await getToken();
    const response = await fetch('https://api.spotify.com/v1' + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    }).catch(() => null);
    const status = response?.status ?? 0; // 0: geen antwoord

    if (status === 401 && !refreshed) {
      refreshed = true;
      await getToken({ force: true });
      continue;
    }
    // Haperingen bij Spotify duren meestal kort: probeer het na 1, 2 en 4 seconden opnieuw.
    const hiccup = status === 0 || status >= 500;
    if (hiccup && attempt < 3) {
      await wait(1000 * 2 ** attempt);
      continue;
    }
    if (status === 429 && attempt < 3) {
      const seconds = Number(response.headers.get('Retry-After') ?? 2);
      if (seconds <= 5) {
        await wait(seconds * 1000);
        continue;
      }
    }

    const text = response ? await response.text() : '';
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* sommige antwoorden zijn geen JSON */ }
    if (response?.ok) return data;

    console.warn('Spotify', method, path.split('?')[0], status, text.slice(0, 300));
    throw new SpotifyError(
      status === 0 ? 'Spotify is niet bereikbaar. Controleer je internetverbinding.'
        : hiccup ? `Spotify reageert nu niet goed (fout ${status}). Probeer het zo opnieuw.`
        : data?.error?.message ?? `Spotify gaf fout ${status}`,
      status,
    );
  }
}

export function parsePlaylistId(text) {
  const match = text.trim().match(/(?:playlist[/:])([A-Za-z0-9]{22})(?![A-Za-z0-9])/);
  return match ? match[1] : null;
}

// Naam en hoes van een openbare playlist; dit kan zonder in te loggen. Geeft null als Spotify niets geeft.
export async function previewPlaylist(id) {
  const url = 'https://open.spotify.com/oembed?url=' + encodeURIComponent(`https://open.spotify.com/playlist/${id}`);
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) return null;
  const data = await response.json();
  return { name: data.title, cover: data.thumbnail_url ?? null };
}

export async function loadPlaylist(id) {
  let playlist;
  const entries = [];
  try {
    playlist = await api(`/playlists/${id}?fields=name,images,owner(display_name)`);
    for (let offset = 0, total = 1; offset < total; offset += 100) {
      const page = await api(`/playlists/${id}/items?limit=100&offset=${offset}`);
      entries.push(...page.items);
      total = page.total;
    }
  } catch (error) {
    if (error.status === 403) {
      throw new SpotifyError('Spotify geeft dit account geen toegang. Waarschijnlijk is het nog niet toegelaten bij deze site, of de playlist is privé.', 403);
    }
    if (error.status === 404) {
      throw new SpotifyError('Spotify kan deze playlist niet vinden. Controleer de link en of de playlist openbaar is.', 404);
    }
    throw error;
  }

  const tracks = entries
    .map((entry) => ({ item: entry.item ?? entry.track, addedAt: entry.added_at ?? null }))
    .filter(({ item }) => item)
    .map(({ item, addedAt }, i) => ({
      rank: i + 1,
      uri: item.uri,
      title: item.name,
      artist: (item.artists ?? []).map((a) => a.name).filter(Boolean).join(', ') || (item.show?.name ?? ''),
      cover: (item.album?.images ?? item.images ?? [])[0]?.url ?? null,
      duration: item.duration_ms,
      addedAt,
      album: item.album?.id ? {
        id: item.album.id,
        name: item.album.name,
        artist: (item.album.artists ?? item.artists ?? []).map((a) => a.name).filter(Boolean).join(', '),
        total: item.album.total_tracks,
        type: item.album.album_type,
      } : null,
      disc: item.disc_number ?? 1,
      trackNumber: item.track_number ?? 0,
      local: Boolean(item.is_local) || item.uri.startsWith('spotify:local:'),
    }));
  if (!tracks.length) throw new SpotifyError('Er staan geen nummers in deze playlist.');

  return {
    id,
    name: playlist.name,
    owner: playlist.owner?.display_name ?? null,
    cover: playlist.images?.[0]?.url ?? null,
    tracks,
  };
}

export async function loadDevices() {
  const { devices } = await api('/me/player/devices');
  return devices.filter((d) => d.id && !d.is_restricted);
}
