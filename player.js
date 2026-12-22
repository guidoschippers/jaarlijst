// Afspelen. Player houdt de klok bij en merkt wanneer een nummer klaar is;
// een backend doet het echte werk: in deze browser, op een ander apparaat, of nep (demo).

import { api, getToken, SpotifyError } from './spotify.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Player {
  track = null;
  playing = false;
  onEnd = () => {};
  onStart = () => {};
  onError = () => {}; // krijgt ook mee of het nummer al gestart was
  onSeekError = () => {};

  #backend;
  #position = 0;
  #since = 0;
  #changedAt = 0; // vlak na starten of springen loopt het antwoord van Spotify nog achter
  #started = false;
  #heardPart = 0; // het deel en de stand die Spotify als laatste bevestigde
  #sounding = false;
  #lastRead = 0;
  #seq = 0; // loopt op bij elke opdracht, zodat late antwoorden genegeerd worden
  #queue = Promise.resolve();
  #timer;

  constructor(backend) {
    this.#backend = backend;
    this.#timer = setInterval(() => this.#tick(), 250);
  }

  get position() {
    return this.#position + (this.playing ? performance.now() - this.#since : 0);
  }

  // Bij een heel album: het nummer dat nu speelt.
  get part() {
    const parts = this.track?.parts;
    return parts ? Math.max(0, parts.findLastIndex((part) => part.from <= this.position)) : 0;
  }

  get progress() {
    return this.track ? Math.min(1, this.position / this.track.duration) : 0;
  }

  play(track) {
    this.track = track;
    this.#set(false, 0);
    this.#started = false;
    return this.#run(async (current) => {
      if (track.local) {
        await this.#backend.stop();
        throw new SpotifyError('Dit is een lokaal bestand; dat kan Spotify hier niet afspelen.');
      }
      await this.#backend.start(track);
      this.#heardPart = 0;
      this.#sounding = true;
      if (!current()) return;
      this.#started = true;
      this.#changedAt = performance.now();
      this.#set(true, 0);
      this.onStart();
    });
  }

  // Stopt het nummer, met een korte fade als de backend dat kan.
  stop() {
    if (!this.track) return;
    this.#set(false, this.position);
    this.track = null;
    return this.#run(() => this.#backend.stop());
  }

  toggle() {
    if (!this.track) return;
    if (!this.#started) return this.play(this.track);
    const resume = !this.playing;
    this.#set(resume, this.position);
    return this.#run(() => this.#resumeOrPause(resume));
  }

  // Springt naar een deel van het nummer: 0 is het begin, 1 het einde.
  seek(progress) {
    const { track, playing, position: oldPosition, part: from } = this;
    if (!track || !this.#started) return;
    const clickedAt = performance.now();
    // Niet helemaal tot het einde, anders is het nummer meteen afgelopen.
    this.#set(playing, Math.round(Math.max(0, Math.min(progress * track.duration, track.duration - 3000))));
    const position = this.#position;
    const to = this.part;
    // Bij een heel album kan het een ander nummer zijn; dat begint dan ook te spelen.
    if (to !== from) this.#set(true, position);
    this.#changedAt = clickedAt;
    return this.#run(async (current) => {
      const part = track.parts?.[to];
      const offset = position - (part?.from ?? 0);
      try {
        if (to !== from || to !== this.#heardPart) {
          await this.#backend.start(track, { uri: part.uri, offset });
          this.#heardPart = to;
          this.#sounding = true;
          if (current()) this.#set(this.playing, position);
        } else {
          await this.#backend.seek(offset);
        }
      } catch (error) {
        if (!current()) return;
        // De muziek is gewoon doorgegaan waar die was.
        this.#set(playing, oldPosition + (playing ? performance.now() - clickedAt : 0));
        this.onSeekError(error);
      }
      if (!current()) return;
      this.#changedAt = performance.now();
      // Een pauze of hervatting die door deze sprong is ingehaald, gebeurt alsnog.
      if (this.playing !== this.#sounding) await this.#resumeOrPause(this.playing);
    });
  }

  async #resumeOrPause(resume) {
    await (resume ? this.#backend.resume() : this.#backend.pause());
    this.#sounding = resume;
  }

  destroy() {
    clearInterval(this.#timer);
    this.#seq++;
    this.track = null;
    this.playing = false;
    return this.#queue.then(() => this.#backend.destroy()).catch(() => {});
  }

  #set(playing, position) {
    this.#position = position;
    this.#since = performance.now();
    this.playing = playing;
  }

  // Opdrachten gaan een voor een naar Spotify, want die garandeert de volgorde niet.
  // Opdrachten die al door een nieuwere zijn ingehaald worden overgeslagen.
  #run(job) {
    const seq = ++this.#seq;
    const current = () => seq === this.#seq;
    this.#queue = this.#queue.then(async () => {
      if (!current()) return;
      try {
        await job(current);
      } catch (error) {
        if (!current()) return;
        this.#set(false, this.position);
        this.onError(error, this.#started);
      }
    });
    return this.#queue;
  }

  async #tick() {
    const { track } = this;
    if (!track || !this.#started) return;

    // Net voor het einde stoppen, anders begint Spotify zelf aan een volgend nummer.
    if (this.playing && this.position >= track.duration - 500) return this.#finish();

    const now = performance.now();
    if (now - this.#changedAt < 1500 || now - this.#lastRead < this.#backend.readEvery) return;
    this.#lastRead = now;
    const seq = this.#seq;
    const state = await this.#backend.read().catch(() => null);
    if (!state || seq !== this.#seq || !this.#started) return;

    // Spotify kan een andere uitgave van hetzelfde nummer afspelen, dus de titel telt ook.
    const matches = (part) => state.uri === part.uri || state.title === part.title;
    const playing = track.parts
      ? track.parts.find((part) => part.uri === state.uri) ?? track.parts.find(matches)
      : matches(track) && { from: 0 };
    const same = Boolean(playing);
    const nearEnd = this.position > track.duration - 8000;
    if (nearEnd && (!same || (!state.playing && state.position < 1000))) return this.#finish();
    if (same) this.#set(state.playing, playing.from + state.position);
    else this.#set(false, this.position);
    this.#sounding = this.playing;
    if (same && track.parts) this.#heardPart = track.parts.indexOf(playing);
  }

  #finish() {
    this.#started = false;
    this.stop();
    this.onEnd();
  }
}

// ---------- Deze browser (Web Playback SDK) ----------

let sdkLoading = null;

function loadSdk() {
  sdkLoading ??= new Promise((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = () => resolve(window.Spotify);
    const script = document.createElement('script');
    script.src = 'https://sdk.scdn.co/spotify-player.js';
    script.onerror = () => {
      sdkLoading = null;
      reject(new SpotifyError('De Spotify-speler kon niet laden. Controleer de internetverbinding.'));
    };
    document.head.append(script);
  });
  return sdkLoading;
}

export class BrowserBackend {
  readEvery = 500;
  #sdk;
  #deviceId;
  #ready;

  // Al bij het openen aanroepen: verbinden duurt even en mag niet tijdens het feest.
  connect() {
    this.#ready ??= this.#connect().catch((error) => {
      this.#ready = null;
      throw error;
    });
    return this.#ready;
  }

  async #connect() {
    const Spotify = await loadSdk();
    this.#sdk?.disconnect();
    const sdk = new Spotify.Player({
      name: 'Jaarlijst',
      getOAuthToken: (done) => getToken().then(done, () => {}),
      volume: 1,
    });
    this.#sdk = sdk;
    await new Promise((resolve, reject) => {
      const fail = (message) => () => reject(new SpotifyError(message));
      sdk.addListener('ready', ({ device_id }) => {
        this.#deviceId = device_id;
        resolve();
      });
      sdk.addListener('initialization_error', fail('Deze browser kan geen Spotify afspelen. Gebruik Chrome of Edge, of kies een ander apparaat.'));
      sdk.addListener('authentication_error', fail('Spotify accepteert de koppeling niet meer. Log opnieuw in.'));
      sdk.addListener('account_error', fail('Voor afspelen is Spotify Premium nodig.'));
      setTimeout(fail('De Spotify-speler reageert niet. Herlaad de pagina of kies een ander apparaat.'), 15_000);
      sdk.connect();
    });
  }

  // Moet direct vanuit een klik komen, anders blokkeert de browser het geluid.
  unlock() {
    this.#sdk?.activateElement();
  }

  async start(track, from) {
    await this.connect();
    await this.#sdk.setVolume(1);
    for (let attempt = 0; ; attempt++) {
      try {
        return await startPlayback(this.#deviceId, track, from);
      } catch (error) {
        // Een net verbonden speler is soms nog niet bekend bij Spotify.
        if (error.status !== 404 || attempt === 3) throw error;
        await wait(1000);
      }
    }
  }

  async stop() {
    if (!this.#sdk) return;
    for (let volume = 0.9; volume > 0.05; volume -= 0.1) {
      await this.#sdk.setVolume(volume);
      await wait(70);
    }
    await this.#sdk.pause();
  }

  pause() { return this.#sdk.pause(); }
  resume() { return this.#sdk.resume(); }
  seek(position) { return this.#sdk.seek(position); }

  async read() {
    const state = await this.#sdk.getCurrentState();
    const current = state?.track_window.current_track;
    return current && { uri: current.uri, title: current.name, playing: !state.paused, position: state.position };
  }

  destroy() { return this.#sdk?.pause(); }
}

// ---------- Ander apparaat (Spotify Connect) ----------

export class DeviceBackend {
  readEvery = 5000;

  constructor(deviceId) {
    this.deviceId = deviceId;
  }

  async connect() {}
  unlock() {}

  async start(track, from) {
    try {
      await startPlayback(this.deviceId, track, from);
    } catch (error) {
      if (error.status !== 404) throw error;
      throw new SpotifyError('Het gekozen apparaat is niet bereikbaar. Open Spotify daar even en druk op P.', 404);
    }
  }

  // Spotify geeft een fout als er al niets speelt; dat is hier prima.
  async pause() {
    await api(`/me/player/pause?device_id=${encodeURIComponent(this.deviceId)}`, { method: 'PUT' })
      .catch((error) => { if (error.status !== 403 && error.status !== 404) throw error; });
  }
  stop() { return this.pause(); }
  resume() { return api(`/me/player/play?device_id=${encodeURIComponent(this.deviceId)}`, { method: 'PUT' }); }
  seek(position) {
    return api(`/me/player/seek?position_ms=${position}&device_id=${encodeURIComponent(this.deviceId)}`, { method: 'PUT' });
  }

  async read() {
    const state = await api('/me/player');
    return state?.item && {
      uri: state.item.uri, title: state.item.name, playing: state.is_playing, position: state.progress_ms,
    };
  }

  destroy() { return this.pause(); }
}

// Een heel album, als één lang nummer. Elk deel weet waar het begint.
export function wholeAlbum(album) {
  let duration = 0;
  const parts = album.tracks.map(({ uri, title, duration: length }) => {
    const part = { uri, title, from: duration };
    duration += length;
    return part;
  });
  return { uri: `spotify:album:${album.id}`, title: album.title, duration, parts, local: false };
}

// Met from begint een heel album bij een ander nummer: { uri, offset in ms }.
async function startPlayback(deviceId, track, from) {
  const device = encodeURIComponent(deviceId);
  await api(`/me/player/play?device_id=${device}`, {
    method: 'PUT',
    body: track.parts
      ? { context_uri: track.uri, offset: from ? { uri: from.uri } : { position: 0 }, position_ms: from?.offset ?? 0 }
      : { uris: [track.uri], position_ms: 0 },
  });
  // Een album hoort op volgorde, ook als shuffle nog aanstond.
  if (track.parts) api(`/me/player/shuffle?state=false&device_id=${device}`, { method: 'PUT' }).catch(() => {});
}

// ---------- Demo, zonder geluid ----------

export class DemoBackend {
  readEvery = Infinity;
  async connect() {}
  unlock() {}
  async start() {}
  async stop() {}
  async pause() {}
  async resume() {}
  async seek() {}
  async read() { return null; }
  async destroy() {}
}
