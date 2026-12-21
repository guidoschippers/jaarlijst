// Maakt een QR-code als SVG. Bewust klein gehouden: altijd versie 4 (33 x 33 blokjes) met
// foutcorrectie L, genoeg voor links tot 78 tekens. Een link naar een playlist heeft er 56.

const SIZE = 33;
const DATA_BYTES = 80;
const EC_BYTES = 20;

// Vermenigvuldigen in het getallenstelsel dat QR voor de foutcorrectie gebruikt.
function multiply(a, b) {
  let result = 0;
  for (; b; b >>= 1) {
    if (b & 1) result ^= a;
    a = (a << 1) ^ (a & 0x80 ? 0x11d : 0);
  }
  return result;
}

function errorCorrection(data) {
  let divisor = [1];
  for (let i = 0, root = 1; i < EC_BYTES; i++, root = multiply(root, 2)) {
    const next = [...divisor, 0];
    divisor.forEach((value, j) => { next[j + 1] ^= multiply(value, root); });
    divisor = next;
  }
  const rest = [...data, ...new Array(EC_BYTES).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = rest[i];
    divisor.forEach((value, j) => { rest[i + j] ^= multiply(value, factor); });
  }
  return rest.slice(data.length);
}

function encode(text) {
  const bytes = [...new TextEncoder().encode(text)];
  if (bytes.length > DATA_BYTES - 2) throw new Error('Tekst te lang voor deze QR-code');
  // Type "bytes" (4 bits), lengte (8 bits), de tekst, en 4 nulbits als einde.
  const bits = '0100' + [bytes.length, ...bytes].map((b) => b.toString(2).padStart(8, '0')).join('') + '0000';
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let pad = 0xec; data.length < DATA_BYTES; pad ^= 0xec ^ 0x11) data.push(pad);
  return [...data, ...errorCorrection(data)];
}

function buildGrid(text) {
  const grid = Array.from({ length: SIZE }, () => new Array(SIZE).fill(null)); // null: nog vrij
  const set = (x, y, dark) => { if (grid[y]?.[x] !== undefined) grid[y][x] = Boolean(dark); };
  const square = (cx, cy, radius, isDark) => {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) set(cx + dx, cy + dy, isDark(Math.max(Math.abs(dx), Math.abs(dy))));
    }
  };

  for (let i = 0; i < SIZE; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [x, y] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) square(x, y, 4, (d) => d !== 2 && d !== 4);
  square(26, 26, 2, (d) => d !== 1);

  // Formaat: foutcorrectie L en masker 0, zelf ook met foutcorrectie, op twee plekken.
  let rest = 0b01000;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
  const format = ((0b01000 << 10) | rest) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = (format >> i) & 1;
    if (i < 6) set(8, i, dark);
    else if (i < 8) set(8, i + 1, dark);
    else if (i === 8) set(7, 8, dark);
    else set(14 - i, 8, dark);
    if (i < 8) set(SIZE - 1 - i, 8, dark);
    else set(8, SIZE - 15 + i, dark);
  }
  set(8, SIZE - 8, true);

  // De gegevens slingeren in kolommen van twee van rechts naar links, om en om omhoog en omlaag.
  const bits = encode(text).flatMap((byte) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (byte >> i) & 1));
  let index = 0;
  let up = true;
  for (let right = SIZE - 1; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5; // deze kolom is de stippellijn
    for (let i = 0; i < SIZE; i++) {
      const y = up ? SIZE - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (grid[y][x] !== null) continue;
        grid[y][x] = Boolean((bits[index++] ?? 0) ^ ((x + y) % 2 === 0 ? 1 : 0));
      }
    }
  }
  return grid;
}

export function qrSvg(text) {
  const path = buildGrid(text)
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : '')))
    .join('');
  const size = SIZE + 8; // vier blokjes witte rand, anders lezen telefoons hem slecht
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="#000" d="${path}"/></svg>`;
}
