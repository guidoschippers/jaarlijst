# Jaarlijst

Presenteer een Spotify-playlist nummer voor nummer, met één pagina per nummer.

## Hoe het werkt

1. Op de startpagina plak je de link van een playlist en kies je een volgorde. Inloggen hoeft niet.
2. Je krijgt een deellink: `<site>/playlist?<playlist-ID>&order=<volgorde>`
3. Wie de link opent logt eerst in met Spotify. Zonder login geeft Spotify de nummers niet. Om af te spelen is Spotify Premium nodig.

De site slaat zelf geen playlists op. De nummers komen rechtstreeks van Spotify, dus wijzigingen in de playlist zie je de volgende keer dat je de link opent.

| `order` | Volgorde |
| --- | --- |
| `down` | Aftellen: het bovenste nummer van de playlist komt als laatste |
| `up` | Optellen: het bovenste nummer komt als eerste |
| `oldest` | Op datum toegevoegd, oudste eerst |
| `newest` | Op datum toegevoegd, nieuwste eerst |

Bij een volgorde op datum tellen de cijfers gewoon op vanaf 1.

## Albums

Vink **Playlist bevat alleen albums** aan als de playlist uit complete albums bestaat. De link krijgt dan `&albums` erachter, en je presenteert album voor album in plaats van nummer voor nummer. De volgorde werkt hetzelfde: een album staat op de plek van zijn eerste nummer in de playlist, of op de datum waarop het is toegevoegd.

- Losse nummers tussen de albums worden overgeslagen. Een album telt mee als minstens de helft van de nummers in de playlist staat. Staat er van geen enkel album zoveel in, dan tellen alle albums mee.
- Bij elk album speelt het best beluisterde nummer. Spotify geeft die cijfers niet meer door, dus ze komen van Deezer. De browser zoekt daar op artiest en albumnaam. Kent Deezer het album niet, dan speelt een willekeurig nummer.
- Met **Speel hele album** (of toets A) speelt het hele album af. **Open in Spotify** opent het album in Spotify zelf.

## Wie kan inloggen

Een gewone Spotify-app laat naast de eigenaar maximaal vijf mensen inloggen. Voeg ze toe in het [Spotify-dashboard](https://developer.spotify.com/dashboard) onder **User Management**. Om iedereen toe te laten moet een ingeschreven bedrijf de Business-toegang aanvragen bij Spotify.

## Site instellen

1. Zet de Client ID van je Spotify-app in `config.js`. Dit is geen geheim.
2. Voeg in het dashboard deze Redirect URI's toe:
   - lokaal: `http://127.0.0.1:8888/callback`
   - online: het adres van de site met `playlist` erachter, bijvoorbeeld `https://jouwnaam.github.io/jaarlijst/playlist`
3. Vink **Web API** en **Web Playback SDK** aan.

Een login verloopt na 180 dagen; daarna log je opnieuw in.

## Lokaal draaien

Dubbelklik op `Start jaarlijst.bat`. De site opent op http://127.0.0.1:8888. Laat het zwarte venster open zolang je hem gebruikt. Gebruik Chrome of Edge.

## Presenteren

Van elk nummer zie je eerst alleen het cijfer. Pas als jij verdergaat, verschijnen de hoes en titel en begint de muziek. Is een nummer afgelopen, dan verschijnt het volgende cijfer en blijft het stil tot jij verdergaat.

Vink voor de start **Automatisch afspelen** aan om de hele playlist vanzelf te laten doorlopen. De opening blijft dan vijf seconden staan en elk cijfer drie seconden. Zelf verdergaan, teruggaan of pauzeren kan nog steeds. De keuze wordt onthouden op dit apparaat en zit niet in de deellink.

Het cijfer loopt vol terwijl het nummer speelt. Klik erin om naar die plek te springen: op twee derde van de hoogte begint een nummer van 3 minuten bij 2:00.

| Toets | Wat het doet |
| --- | --- |
| → of Page Down | Verder (ook met een presentatieklikker) |
| ← of Page Up | Terug |
| Spatie | Onthullen, of pauzeren tijdens een nummer |
| P | Pauzeren en weer afspelen |
| A | Bij een album: het hele album of alleen het beste nummer |
| F | Volledig scherm |

Beweeg de muis om de knoppen te zien. In het overzicht aan het eind staan een QR-code en een knop die de playlist in Spotify openen. Klik op een nummer of album om dat in Spotify te openen.

Sluit voor beeld en geluid op de tv de laptop aan met HDMI. Bij "Geluid uit" kun je ook een ander apparaat kiezen waar Spotify op draait, zoals een speaker. Staat het er niet bij, open daar dan eerst Spotify en klik op Ververs.

## Bestanden

- `index.html`, `home.js`: startpagina die de deellink maakt
- `playlist.html`, `app.js`: de playlist openen en presenteren
- `player.js`: afspelen in de browser of op een ander apparaat
- `spotify.js`: inloggen en de Spotify Web API
- `albums.js`: nummers samenvoegen tot albums en het best beluisterde nummer zoeken
- `qr.js`: de QR-code in het eindoverzicht
- `config.js`: de Client ID
- `demo.js`: verzonnen playlist voor de demo
- `server.ps1`: lokale webserver, alleen bereikbaar vanaf deze computer
