// Startpagina: maakt van een Spotify-link en een volgorde een deellink. Hiervoor is geen login nodig.

import { BASE_URL, parsePlaylistId, previewPlaylist } from './spotify.js';

const $ = (id) => document.getElementById(id);
let id = null;

function updateLink() {
  const order = new FormData($('make')).get('order');
  $('link').value = `${BASE_URL}playlist?${id}&order=${order}${$('albums').checked ? '&albums' : ''}`;
  $('copy').textContent = 'Kopieer';
}

async function choose() {
  const text = $('url').value;
  id = parsePlaylistId(text);
  $('found').hidden = true;
  if (!id) {
    $('message').textContent = text.trim()
      ? 'Dit is geen link naar een playlist. Kies in Spotify bij je playlist Delen en dan Link kopiëren.'
      : '';
    return;
  }
  const current = id;
  $('message').textContent = 'Playlist zoeken…';
  const preview = await previewPlaylist(id);
  if (current !== id) return;

  $('found-name').textContent = preview?.name ?? 'Playlist zonder voorbeeld';
  if (preview?.cover) $('found-cover').src = preview.cover;
  else $('found-cover').removeAttribute('src');
  $('message').textContent = preview ? '' : 'Spotify toont deze playlist niet openbaar. Anderen kunnen hem dan misschien niet openen.';
  updateLink();
  $('found').hidden = false;
}

$('url').oninput = choose;
$('make').onchange = (event) => { if (['order', 'albums'].includes(event.target.name)) updateLink(); };
$('make').onsubmit = (event) => {
  event.preventDefault();
  if (id && !$('found').hidden) location.assign($('link').value);
};
$('link').onfocus = () => $('link').select();
$('copy').onclick = async () => {
  await navigator.clipboard.writeText($('link').value);
  $('copy').textContent = 'Gekopieerd';
};

if ($('url').value) choose(); // de browser onthoudt het veld na Terug
