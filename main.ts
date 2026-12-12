// The Fridge at 3 A.M. — "Pea-Stakes Poker"
// One frame, one joke: the leftovers run a secret poker game on a plate-green
// table inside the fridge. The cheese bluffs behind sunglasses, the milk
// carton shoves its whole stack of peas all-in, the broccoli sweats, and the
// ketchup bottle panics. The wall clock says 3:00. No text anywhere.
//
// Pure Node 22 standard library. The scene is rasterised by hand at 2x and
// box-downsampled to 1024x1024 for smooth edges, then written as a PNG with
// a hand-rolled encoder (node:zlib only). Fully deterministic.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const W = 1024, H = 1024, SS = 2;
const SW = W * SS, SH = H * SS;
const buf = new Uint8ClampedArray(SW * SH * 3);

type RGB = [number, number, number];
const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16),
];

function blend(px: number, py: number, c: RGB, a: number): void {
  if (px < 0 || py < 0 || px >= SW || py >= SH) return;
  const i = (py * SW + px) * 3;
  buf[i] = buf[i] + (c[0] - buf[i]) * a;
  buf[i + 1] = buf[i + 1] + (c[1] - buf[i + 1]) * a;
  buf[i + 2] = buf[i + 2] + (c[2] - buf[i + 2]) * a;
}

// Fill every supersampled pixel whose centre satisfies `inside` (logical coords).
function fill(x0: number, y0: number, x1: number, y1: number,
              c: RGB, a: number, inside: (x: number, y: number) => boolean): void {
  const px0 = Math.max(0, Math.floor(x0 * SS)), px1 = Math.min(SW - 1, Math.ceil(x1 * SS));
  const py0 = Math.max(0, Math.floor(y0 * SS)), py1 = Math.min(SH - 1, Math.ceil(y1 * SS));
  for (let py = py0; py <= py1; py++) {
    const y = (py + 0.5) / SS;
    for (let px = px0; px <= px1; px++) {
      if (inside((px + 0.5) / SS, y)) blend(px, py, c, a);
    }
  }
}

const rect = (x: number, y: number, w: number, h: number, c: RGB, a = 1) =>
  fill(x, y, x + w, y + h, c, a, (px, py) => px >= x && px < x + w && py >= y && py < y + h);

function rrect(x: number, y: number, w: number, h: number, r: number, c: RGB, a = 1): void {
  fill(x, y, x + w, y + h, c, a, (px, py) => {
    const dx = Math.max(x + r - px, px - (x + w - r), 0);
    const dy = Math.max(y + r - py, py - (y + h - r), 0);
    return dx * dx + dy * dy <= r * r && px >= x && px < x + w && py >= y && py < y + h;
  });
}

const ellipse = (cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1) =>
  fill(cx - rx, cy - ry, cx + rx, cy + ry, c, a,
    (px, py) => ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2 <= 1);

const circle = (cx: number, cy: number, r: number, c: RGB, a = 1) =>
  ellipse(cx, cy, r, r, c, a);

function poly(pts: [number, number][], c: RGB, a = 1): void {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  fill(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), c, a, (px, py) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}

function line(x0: number, y0: number, x1: number, y1: number, w: number, c: RGB, a = 1): void {
  const r = w / 2, dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy || 1;
  fill(Math.min(x0, x1) - r, Math.min(y0, y1) - r, Math.max(x0, x1) + r, Math.max(y0, y1) + r,
    c, a, (px, py) => {
      const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2));
      const ex = px - (x0 + t * dx), ey = py - (y0 + t * dy);
      return ex * ex + ey * ey <= r * r;
    });
}

// Vertical gradient inside a rounded rect (fridge cavity).
function gradientRRect(x: number, y: number, w: number, h: number, r: number,
                       top: RGB, bottom: RGB): void {
  const px0 = Math.floor(x * SS), px1 = Math.ceil((x + w) * SS);
  const py0 = Math.floor(y * SS), py1 = Math.ceil((y + h) * SS);
  for (let py = py0; py <= py1; py++) {
    const ly = (py + 0.5) / SS, t = Math.max(0, Math.min(1, (ly - y) / h));
    const c: RGB = [0, 1, 2].map(i => top[i] + (bottom[i] - top[i]) * t) as RGB;
    for (let px = px0; px <= px1; px++) {
      const lx = (px + 0.5) / SS;
      const dx = Math.max(x + r - lx, lx - (x + w - r), 0);
      const dy = Math.max(y + r - ly, ly - (y + h - r), 0);
      if (dx * dx + dy * dy <= r * r && lx >= x && lx < x + w && ly >= y && ly < y + h) {
        blend(px, py, c, 1);
      }
    }
  }
}

const rot = (cx: number, cy: number, dx: number, dy: number, ang: number): [number, number] => {
  const s = Math.sin(ang), co = Math.cos(ang);
  return [cx + dx * co - dy * s, cy + dx * s + dy * co];
};

// A playing card: dark outline, white face (or red back), pip dots.
function card(cx: number, cy: number, w: number, h: number, ang: number,
              faceUp: boolean, pip: RGB): void {
  const corners = (ww: number, hh: number): [number, number][] =>
    [[-ww / 2, -hh / 2], [ww / 2, -hh / 2], [ww / 2, hh / 2], [-ww / 2, hh / 2]]
      .map(([dx, dy]) => rot(cx, cy, dx, dy, ang));
  poly(corners(w + 7, h + 7), hex('#20303f'));
  poly(corners(w, h), faceUp ? hex('#ffffff') : hex('#c92a3a'));
  if (faceUp) {
    for (const [dx, dy] of [[-w / 4, -h / 3], [w / 4, -h / 3], [0, 0], [-w / 4, h / 3], [w / 4, h / 3]] as [number, number][]) {
      const [px, py] = rot(cx, cy, dx, dy, ang);
      circle(px, py, w * 0.11, pip);
    }
  } else {
    const [px, py] = rot(cx, cy, 0, 0, ang);
    circle(px, py, w * 0.2, hex('#ffffff'), 0.85);
    circle(px, py, w * 0.11, hex('#c92a3a'));
  }
}

// A fanned hand of three cards held at (cx, cy), fanning around `base` angle.
function hand(cx: number, cy: number, base: number, pip: RGB): void {
  card(cx, cy, 62, 88, base - 0.38, true, pip);
  card(cx, cy, 62, 88, base + 0.38, true, pip);
  card(cx, cy, 62, 88, base, true, pip);
}

// Wide cartoon eyes looking toward (lookX, lookY) in [-1, 1].
function eyes(x0: number, x1: number, y: number, r: number, lookX: number, lookY: number): void {
  for (const x of [x0, x1]) {
    ellipse(x, y, r + 3, (r + 3) * 1.18, hex('#20303f'));
    ellipse(x, y, r, r * 1.18, hex('#ffffff'));
    circle(x + lookX * r * 0.42, y + lookY * r * 0.42, r * 0.46, hex('#16222e'));
    circle(x + lookX * r * 0.42 - r * 0.16, y + lookY * r * 0.42 - r * 0.16, r * 0.15, hex('#ffffff'));
  }
}

function pea(cx: number, cy: number, r: number): void {
  circle(cx, cy, r, hex('#2e9e4f'));
  circle(cx - r * 0.32, cy - r * 0.36, r * 0.34, hex('#7ed491'));
}

// A stack of pea "chips".
function peaStack(cx: number, baseY: number, n: number): void {
  for (let i = 0; i < n; i++) {
    ellipse(cx, baseY - i * 11, 30, 13, i % 2 ? hex('#35b45c') : hex('#278a44'));
    ellipse(cx, baseY - i * 11 - 3, 30, 10, hex('#57cc7d'), 0.55);
  }
}

// ---------------------------------------------------------------- scene
const NAVY = hex('#20303f');

// Night around the fridge.
rect(0, 0, W, H, hex('#071426'));
for (const [x, y, r] of [[60, 90, 3], [960, 60, 4], [40, 520, 3], [985, 430, 3], [90, 950, 4], [950, 960, 3]] as [number, number, number][]) {
  circle(x, y, r, hex('#bcd8f5'), 0.7);
}

// Fridge shell + glowing cavity.
rrect(34, 26, 956, 972, 52, hex('#9fb4c4'));
rrect(52, 44, 920, 936, 44, hex('#c9d9e6'));
gradientRRect(80, 72, 864, 880, 36, hex('#eaf7ff'), hex('#8fb9dc'));
// Side walls for depth.
poly([[80, 110], [152, 168], [152, 896], [80, 952]], hex('#6f9fc4'), 0.55);
poly([[944, 110], [872, 168], [872, 896], [944, 952]], hex('#6f9fc4'), 0.55);
// Fridge light + warm glow.
ellipse(512, 168, 270, 92, hex('#fff3c4'), 0.18);
ellipse(512, 158, 175, 62, hex('#fff8dc'), 0.26);
rrect(424, 84, 176, 38, 18, hex('#ffffff'));
rrect(440, 93, 144, 20, 10, hex('#ffe98a'));
// Vent slots, top right of the back wall.
for (let i = 0; i < 4; i++) rrect(768, 150 + i * 26, 92, 11, 5, hex('#7aa7c9'), 0.8);

// Wall clock: exactly 3:00.
circle(188, 196, 66, NAVY);
circle(188, 196, 56, hex('#ffffff'));
for (let i = 0; i < 12; i++) {
  const a = (i / 12) * Math.PI * 2;
  circle(188 + Math.sin(a) * 45, 196 - Math.cos(a) * 45, i % 3 === 0 ? 5 : 3, NAVY);
}
line(188, 196, 188, 156, 9, NAVY);          // minute hand up
line(188, 196, 224, 196, 11, hex('#c92a3a')); // hour hand on 3
circle(188, 196, 8, NAVY);

// Faint jars asleep on the back shelf (edges only, no clutter).
for (const [x, c] of [[118, '#e8a13a'], [852, '#7a4fa3']] as [number, string][]) {
  rrect(x, 238, 52, 74, 10, hex(c), 0.5);
  rrect(x + 6, 224, 40, 18, 6, hex('#5b7d99'), 0.6);
}
rect(120, 312, 784, 10, hex('#ffffff'), 0.55); // back shelf edge

// Soft shadows where the players sit.
ellipse(300, 618, 105, 26, hex('#2c5a82'), 0.35);
ellipse(512, 618, 140, 28, hex('#2c5a82'), 0.35);
ellipse(738, 618, 100, 26, hex('#2c5a82'), 0.35);

// ---- Player 1: milk carton (left), about to shove all-in.
poly([[228, 340], [256, 274], [352, 274], [380, 340]], hex('#bfe0f5')); // folded roof
line(256, 274, 352, 274, 8, hex('#7fb6dd'));
poly([[228, 340], [304, 306], [380, 340]], hex('#8fc7ec'), 0.8);
rrect(228, 340, 152, 280, 14, hex('#ffffff'));
rect(228, 498, 152, 122, hex('#2f7fc4'));                       // blue band
ellipse(304, 520, 34, 18, hex('#ffffff'));                     // label blob
circle(304, 520, 10, hex('#2f7fc4'));
line(228, 340, 228, 620, 6, hex('#b9d4e8'));
line(380, 340, 380, 620, 6, hex('#b9d4e8'));
eyes(272, 336, 416, 21, 1, 0.25);                              // glancing at the pot
line(258, 382, 288, 374, 8, NAVY);                             // determined brows
line(322, 374, 352, 382, 8, NAVY);
line(284, 464, 300, 456, 7, NAVY);                             // gritted mouth
line(300, 456, 316, 464, 7, NAVY);
line(316, 464, 330, 456, 7, NAVY);
circle(250, 454, 13, hex('#ffb3c2'), 0.8);
circle(360, 454, 13, hex('#ffb3c2'), 0.8);

// ---- Player 2: cheese wedge (centre), bluffing behind sunglasses.
poly([[372, 622], [512, 300], [656, 622]], hex('#f7b733'));
poly([[512, 300], [656, 622], [372, 622]], hex('#f39c12'), 0.35);
line(372, 622, 512, 300, 7, hex('#d97e06'));
line(512, 300, 656, 622, 7, hex('#d97e06'));
for (const [x, y, r] of [[452, 500, 24], [580, 512, 19], [512, 386, 14], [430, 566, 14], [604, 452, 12]] as [number, number, number][]) {
  circle(x, y, r, hex('#e08a00'));
  circle(x - r * 0.25, y - r * 0.25, r * 0.55, hex('#f5a623'));
}
// Sunglasses: one bold band, two black lenses, white glints.
line(420, 426, 610, 426, 13, hex('#10161d'));
rrect(426, 412, 76, 52, 16, hex('#10161d'));
rrect(528, 412, 76, 52, 16, hex('#10161d'));
line(443, 452, 472, 422, 9, hex('#ffffff'), 0.85);
line(545, 452, 574, 422, 9, hex('#ffffff'), 0.85);
// Smug grin.
line(474, 484, 512, 500, 9, hex('#7a4a00'));
line(512, 500, 556, 482, 9, hex('#7a4a00'));

// ---- Player 3: ketchup bottle (right), panicking.
rrect(700, 256, 76, 42, 10, hex('#8f1d2c'));                  // cap
rrect(708, 294, 60, 52, 10, hex('#d62839'));                   // neck
rrect(664, 340, 148, 280, 34, hex('#d62839'));                 // body
rrect(682, 360, 26, 210, 13, hex('#ff7a6b'), 0.75);            // shine
ellipse(738, 518, 46, 44, hex('#fff3d6'));                     // label
circle(738, 512, 23, hex('#e63946'));                          // tomato
poly([[723, 495], [738, 482], [753, 495], [738, 501]], hex('#2e9e4f'));
eyes(706, 770, 410, 20, -1, -0.2);                             // staring at the cheese
line(690, 372, 716, 362, 8, hex('#5c0f1a'));                   // worried brows
line(760, 362, 786, 372, 8, hex('#5c0f1a'));
circle(738, 452, 11, hex('#5c0f1a'));                          // "o" mouth

// ---- Table: a big green poker table on the shelf.
ellipse(512, 688, 392, 168, hex('#5d3a17'));                   // wooden rim
ellipse(512, 680, 392, 168, hex('#7a4a21'));
ellipse(512, 676, 356, 146, hex('#14663c'));                   // felt
ellipse(512, 672, 318, 124, hex('#1b7f4a'));
// Shelf the table stands on + crisper drawer below (fridge context).
rect(118, 824, 788, 16, hex('#e8f4fc'));
rect(118, 840, 788, 8, hex('#7aa7c9'), 0.7);
rrect(150, 862, 724, 74, 16, hex('#ffffff'), 0.32);
line(150, 862, 874, 862, 5, hex('#ffffff'), 0.7);
rrect(442, 876, 140, 14, 7, hex('#ffffff'), 0.75);             // drawer handle
circle(250, 912, 20, hex('#f28c28'), 0.55);                    // veg asleep in crisper
circle(760, 912, 20, hex('#7ed491'), 0.55);
circle(700, 918, 15, hex('#e63946'), 0.5);

// ---- Player 4: broccoli (front left), sweating over a weak hand.
poly([[138, 812], [168, 700], [216, 700], [238, 812]], hex('#b7e3a8')); // stalk
line(138, 812, 168, 700, 6, hex('#7fb96e'));
line(238, 812, 216, 700, 6, hex('#7fb96e'));
for (const [x, y, r] of [[140, 676, 52], [196, 640, 62], [252, 676, 50], [168, 706, 44], [228, 706, 42]] as [number, number, number][]) {
  circle(x, y, r, hex('#1e7a3c'));
}
for (const [x, y, r] of [[150, 664, 30], [200, 628, 34], [244, 664, 28], [182, 690, 24]] as [number, number, number][]) {
  circle(x, y, r, hex('#35b45c'));
}
eyes(172, 214, 756, 15, 0.8, -0.3);
line(158, 728, 182, 720, 7, hex('#14532a'));
line(206, 720, 228, 728, 7, hex('#14532a'));
line(182, 790, 196, 784, 6, hex('#14532a'));                   // wobbly mouth
line(196, 784, 208, 790, 6, hex('#14532a'));
// Sweat drops flying off.
for (const [x, y] of [[108, 612], [292, 600], [84, 668]] as [number, number][]) {
  poly([[x, y - 20], [x - 11, y + 8], [x + 11, y + 8]], hex('#6ec6ff'));
  circle(x, y + 8, 11, hex('#6ec6ff'));
  circle(x - 3, y + 4, 4, hex('#ffffff'));
}

// ---- Arms reaching in (drawn over the table edge).
line(236, 780, 306, 724, 22, hex('#8fd07e'));                  // broccoli holds cards up
circle(310, 722, 16, hex('#b7e3a8'));

// ---- The pot: pea-chip stacks + scattered peas in the middle.
peaStack(512, 668, 6);
peaStack(452, 690, 4);
peaStack(574, 692, 5);
peaStack(408, 652, 7);                                         // milk's all-in pile
for (const [x, y] of [[486, 716], [540, 724], [466, 640], [562, 642], [512, 742], [430, 716], [596, 716]] as [number, number][]) {
  pea(x, y, 15);
}
// Community cards face-up in front of the pot; two face-down beside them.
card(452, 772, 66, 92, -0.16, true, hex('#c92a3a'));
card(528, 780, 66, 92, 0.05, true, NAVY);
card(604, 772, 66, 92, 0.2, false, NAVY);

// ---- Hands of cards each player is holding.
hand(196, 540, -0.5, hex('#2f7fc4'));                          // milk, left hand
hand(512, 612, 0, hex('#c92a3a'));                             // cheese, dead centre
hand(842, 548, 0.55, hex('#c92a3a'));                          // ketchup
hand(330, 706, 0.45, hex('#278a44'));                          // broccoli, trembling
line(286, 640, 268, 622, 6, hex('#ffffff'), 0.8);              // tremble marks
line(376, 646, 394, 628, 6, hex('#ffffff'), 0.8);

// A single pea rolling away toward the drawer — someone already lost it all.
pea(848, 806, 16);
line(800, 812, 828, 808, 5, hex('#ffffff'), 0.6);
line(792, 826, 822, 822, 5, hex('#ffffff'), 0.45);

// ---------------------------------------------------------------- PNG out
function downsample(): Buffer {
  const out = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0;
        for (let dy = 0; dy < SS; dy++) {
          for (let dx = 0; dx < SS; dx++) {
            sum += buf[((y * SS + dy) * SW + x * SS + dx) * 3 + ch];
          }
        }
        out[o + ch] = Math.round(sum / (SS * SS));
      }
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgb: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    rgb.copy(raw, y * (1 + W * 3) + 1, y * W * 3, (y + 1) * W * 3);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'entry.png'), encodePng(downsample()));
