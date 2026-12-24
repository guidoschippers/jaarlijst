// Verzonnen playlist om de presentatie te bekijken zonder Spotify.

const songs = [
  ['Laatste Tram', 'Noordkade', '#e4572e', '#17255a', 'sun', 'Huizen aan het Water'],
  ['Glass Harbour', 'Mira Vale', '#1b998b', '#f7f3d7', 'waves', 'Glass Harbour'],
  ['Zondag in Maart', 'De Buren', '#f2c14e', '#5b2333', 'bars', 'Zondagen'],
  ['We Were Never Really Lost (Just Taking the Long Way Home)', 'The Paper Lanterns, Ode Quist', '#3d5a80', '#ee6c4d', 'sun', 'Taking the Long Way Home and Other Stories We Told Each Other in the Car'],
  ['Neon', 'KASSA 4', '#d81e5b', '#f0eff4', 'dots', 'Nachtwinkel'],
  ['Tussen Twee Haltes', 'Joris & de Wind', '#6b8f71', '#faf3dd', 'waves', 'Dienstregeling'],
  ['Slow Burner', 'Halden', '#222222', '#b8b8b8', 'sun', 'Slow Burner'],
  ['Honingraat', 'Suze Maan', '#f58f29', '#3b1f2b', 'dots', 'Raamwerk'],
  ['Cold Coffee Club', 'Parade Street', '#a3c4bc', '#2f3e46', 'bars', 'Members Only'],
  ['Ballroom Static', 'Vera Lune', '#5f0f40', '#fb8b24', 'sun', 'Ballroom Static'],
  ['Alles Beweegt', 'Lichtstad', '#0077b6', '#caf0f8', 'bars', 'Alles Beweegt'],
  ['Paper Moons', 'Otis Fern', '#eae0d5', '#5e503f', 'dots', 'Night Sky, Folded'],
  ['Kilometers', 'Randweg', '#c1121f', '#fdf0d5', 'waves', 'Kilometers'],
  ['Understudy', 'June Okada', '#7b6d8d', '#f4e9cd', 'bars', 'Second Cast'],
  ['Tot Straks', 'Club Vrijdag', '#2a9d8f', '#e9c46a', 'dots', 'Laatste Ronde'],
];

const shapes = {
  sun: (c) => `<circle cx="320" cy="400" r="210" fill="${c}"/>`,
  waves: (c) => [200, 320, 440, 560]
    .map((y) => `<path d="M0 ${y}q80-90 160 0t160 0 160 0 160 0" fill="none" stroke="${c}" stroke-width="38"/>`).join(''),
  bars: (c) => [90, 210, 330, 450]
    .map((x, i) => `<rect x="${x}" y="${[300, 120, 220, 60][i]}" width="90" height="640" fill="${c}"/>`).join(''),
  dots: (c) => [0, 1, 2, 3].flatMap((x) => [0, 1, 2, 3]
    .map((y) => `<circle cx="${95 + x * 150}" cy="${95 + y * 150}" r="${24 + 11 * ((x + y) % 4)}" fill="${c}"/>`)).join(''),
};

function cover(background, foreground, shape) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640"><rect width="640" height="640" fill="${background}"/>${shapes[shape](foreground)}</svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

export const demoPlaylist = {
  id: 'demo',
  name: 'Demo: mijn beste nummers',
  owner: 'Demo',
  cover: cover('#e4572e', '#17255a', 'waves'),
  tracks: songs.map(([title, artist, background, foreground, shape, album], i) => ({
    rank: i + 1,
    uri: 'demo:' + i,
    title,
    artist,
    cover: cover(background, foreground, shape),
    duration: 30_000,
    addedAt: new Date(Date.UTC(2026, (i * 7) % 12, 1 + i)).toISOString(),
    album: { name: album, type: album === title ? 'single' : 'album' },
    local: false,
  })),
};

const albums = [
  ['Huizen aan het Water', 'Noordkade', ['Sluis', 'Laatste Tram', 'Kade 9', 'Hoogtij']],
  ['Glass Harbour', 'Mira Vale', ['Glass Harbour', 'Undertow', 'Lanterns', 'Salt', 'Home by Six']],
  ['Zondagen', 'De Buren', ['Koffie', 'Heg', 'Zondag in Maart', 'Verjaardag']],
  ['Taking the Long Way Home', 'The Paper Lanterns', ['Exit 14', 'Motel Pool', 'Never Really Lost', 'Porch Light']],
  ['Nachtwinkel', 'KASSA 4', ['Neon', 'Wisselgeld', 'Bon?', 'Statiegeld']],
];

// Verzonnen playlist met complete albums, voor de albumweergave.
export const demoAlbumPlaylist = {
  ...demoPlaylist,
  id: 'demo-albums',
  name: 'Demo: mijn beste albums',
  cover: cover('#1b998b', '#f7f3d7', 'waves'),
  tracks: albums.flatMap(([name, artist, titles], a) => titles.map((title, t) => ({
    uri: `demo:album:${a}:${t}`,
    title,
    artist,
    cover: cover(...songs[a].slice(2)),
    duration: 30_000,
    popularity: titles.length - Math.abs(t - (a % titles.length)),
    addedAt: new Date(Date.UTC(2026, (a * 7) % 12, 1 + t)).toISOString(),
    album: { id: `demo${a}`, name, artist, total: titles.length, type: 'album' },
    disc: 1,
    trackNumber: t + 1,
    local: false,
  }))),
};
