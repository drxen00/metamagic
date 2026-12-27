import type { PosterTheme } from "@metamagic/shared";

/**
 * The drawings for "Artwork" posters, one per theme, on a 1000×1500 canvas. The
 * title covers the bottom third. `rnd` moves the small things around.
 */

type Colors = readonly [string, string, string];
type Draw = (colors: Colors, rnd: () => number) => string;

const many = (n: number, one: (i: number) => string) => Array.from({ length: n }, (_, i) => one(i)).join("");
const at = (cx: number, cy: number, r: number, degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  return `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
};
const circle = (x: number, y: number, r: number, attrs: string) => `<circle cx="${x}" cy="${y}" r="${r}" ${attrs}/>`;
const fade = (id: string, stops: [number, string, number][], vector = 'x1="0" y1="0" x2="0" y2="1"') =>
  `<defs><linearGradient id="${id}" ${vector}>${stops
    .map(([at, color, opacity]) => `<stop offset="${at}" stop-color="${color}" stop-opacity="${opacity}"/>`)
    .join("")}</linearGradient></defs>`;

const stars = (n: number, rnd: () => number, floor = 900) =>
  many(n, () => circle(rnd() * 1000, rnd() * floor, 1 + rnd() * 2.6, `fill="#fff" fill-opacity="${0.35 + rnd() * 0.6}"`));

const rays = (cx: number, cy: number, n: number, color: string, opacity: number, turn = 0) =>
  many(n, (i) => {
    const step = 360 / n;
    const a = turn + i * step;
    return `<path d="M${cx} ${cy}L${at(cx, cy, 1900, a)}L${at(cx, cy, 1900, a + step / 2)}Z" fill="${color}" fill-opacity="${opacity}"/>`;
  });

/** A jagged or rolling skyline from edge to edge, filled down to the bottom. */
const ridge = (y: number, rise: number, steps: number, rnd: () => number, fill: string, smooth = false) => {
  const points = Array.from({ length: steps + 1 }, (_, i) => [(i * 1000) / steps, y - (i % 2 ? rise : 0) * (0.55 + rnd() * 0.6)]);
  const line = smooth
    ? points
        .slice(1)
        .map(([x, py], i) => `C${points[i][0] + 500 / steps} ${points[i][1]} ${x - 500 / steps} ${py} ${x} ${py}`)
        .join("")
    : points.map(([x, py]) => `L${x} ${py}`).join("");
  return `<path d="M0 ${points[0][1]}${line}V1500H0Z" fill="${fill}"/>`;
};

const star = (cx: number, cy: number, r: number, attrs: string, inner = 0.42) =>
  `<path d="M${Array.from({ length: 10 }, (_, i) => at(cx, cy, i % 2 ? r * inner : r, i * 36 - 90)).join("L")}Z" ${attrs}/>`;

const heart = (cx: number, cy: number, s: number, attrs: string) =>
  `<path transform="translate(${cx} ${cy}) scale(${s})" d="M0 38C-62 -6 -50 -52 -24 -52C-10 -52 -2 -42 0 -34C2 -42 10 -52 24 -52C50 -52 62 -6 0 38Z" ${attrs}/>`;

/** Somebody standing, 175 tall, feet at x, y. */
const figure = (x: number, y: number, s: number, fill: string, hat = false) =>
  `<g transform="translate(${x} ${y}) scale(${s})" fill="${fill}"><ellipse cy="-156" rx="11.5" ry="14.5"/><rect x="-5" y="-146" width="10" height="12"/>` +
  `<path d="M-9 -137H9Q26 -134 28 -121L34 -66Q34 -59 28 -60L20 -100L22 -56L16 0H5L0 -52L-5 0H-16L-22 -56L-20 -100L-28 -60Q-34 -59 -34 -66L-28 -121Q-26 -134 -9 -137Z"/>` +
  (hat
    ? `<ellipse cy="-163" rx="25" ry="4.5"/><path d="M-14 -163L-12 -179Q0 -184 12 -179L14 -163Z"/><path d="M-22 -70L-30 -22H30L22 -70Z"/>`
    : "") +
  "</g>";

const DRAWINGS: Record<PosterTheme, Draw> = {
  // Light from a projector, with dust in it.
  cinema: ([light], rnd) =>
    fade("beam", [[0, "#fff", 0.75], [1, light, 0]]) +
    `<path d="M500 90L1180 1200H-180Z" fill="url(#beam)" fill-opacity=".55"/><path d="M500 90L820 1200H180Z" fill="url(#beam)" fill-opacity=".5"/>` +
    circle(500, 90, 34, 'fill="#fff"') +
    circle(500, 90, 80, `fill="${light}" fill-opacity=".45"`) +
    many(34, () => circle(80 + rnd() * 840, 200 + rnd() * 850, 4 + rnd() * 26, `fill="${light}" fill-opacity="${0.08 + rnd() * 0.25}"`)),

  // A laurel wreath round a star.
  best: ([light, , dark], rnd) => {
    const leaf = (a: number, side: number, tilt: number) => {
      const [x, y] = at(500, 560, 300, a).split(" ");
      return `<ellipse cx="0" cy="-34" rx="17" ry="44" transform="translate(${x} ${y}) rotate(${a + (side > 0 ? 180 : 0) + tilt})" fill="url(#leaf)"/>`;
    };
    return (
      rays(500, 560, 28, light, 0.07, rnd() * 12) +
      fade("leaf", [[0, "#fff3c4", 1], [0.5, light, 1], [1, "#b8801c", 1]]) +
      many(11, (i) => many(2, (s) => {
        const side = s ? 1 : -1;
        const a = 90 + side * (14 + i * 13.5);
        return leaf(a, -side, side * 32) + leaf(a, -side, side * -28);
      })) +
      star(500, 555, 165, 'fill="url(#leaf)"') +
      star(500, 555, 165, `fill="none" stroke="${dark}" stroke-opacity=".25" stroke-width="3"`, 0.42) +
      many(3, (i) => star(500 + (i - 1) * 92, 200 - (i % 2 ? 22 : 0), i % 2 ? 34 : 24, 'fill="url(#leaf)"'))
    );
  },

  // Speed.
  action: ([light, mid], rnd) =>
    `<g transform="rotate(-34 500 560)">` +
    many(46, (i) => {
      const y = -300 + i * 40 + rnd() * 22;
      const length = 260 + rnd() * 900;
      const h = 5 + rnd() ** 2 * 40;
      const color = ["#fff", light, light, mid, "#ffd27a"][Math.floor(rnd() * 5)];
      return `<rect x="${-420 + rnd() * 1200}" y="${y}" width="${length}" height="${h}" rx="${h / 2}" fill="${color}" fill-opacity="${0.25 + rnd() * 0.65}"/>`;
    }) +
    "</g>",

  // Peaks under a compass.
  adventure: ([light, mid, dark], rnd) =>
    circle(500, 420, 250, `fill="none" stroke="${light}" stroke-width="5"`) +
    circle(500, 420, 222, `fill="none" stroke="${light}" stroke-opacity=".5" stroke-width="2"`) +
    many(72, (i) => {
      const [a, b] = [at(500, 420, 222, i * 5), at(500, 420, i % 6 ? 208 : 190, i * 5)];
      return `<path d="M${a}L${b}" stroke="${light}" stroke-width="${i % 6 ? 2 : 5}"/>`;
    }) +
    many(4, (i) => {
      const a = i * 90 + 45;
      return `<path d="M${at(500, 420, 120, a)}L${at(500, 420, 30, a + 45)}L500 420L${at(500, 420, 30, a - 45)}Z" fill="${light}" fill-opacity=".45"/>`;
    }) +
    many(4, (i) => {
      const a = i * 90 - 90;
      return `<path d="M${at(500, 420, 200, a)}L${at(500, 420, 40, a + 45)}L500 420Z" fill="#fff"/><path d="M${at(500, 420, 200, a)}L${at(500, 420, 40, a - 45)}L500 420Z" fill="${light}"/>`;
    }) +
    ridge(930, 230, 6, rnd, mid) +
    ridge(1050, 230, 8, rnd, "#0f4a4a") +
    ridge(1150, 180, 10, rnd, dark),

  // Bubbles and blobs.
  animation: ([light, mid], rnd) =>
    many(9, (i) => circle(rnd() * 1000, 100 + rnd() * 850, 90 + rnd() * 190, `fill="${[light, "#ff7ac6", "#ffd84d", mid, "#7dff9b"][i % 5]}" fill-opacity=".72"`)) +
    many(26, () => {
      const [x, y, r] = [rnd() * 1000, rnd() * 1050, 12 + rnd() * 44];
      return circle(x, y, r, 'fill="#fff" fill-opacity=".16" stroke="#fff" stroke-opacity=".7" stroke-width="3"') + circle(x - r * 0.35, y - r * 0.35, r * 0.18, 'fill="#fff"');
    }) +
    many(7, () => star(rnd() * 1000, rnd() * 950, 18 + rnd() * 30, 'fill="#fff"', 0.5)),

  // A grin in a sunburst.
  comedy: ([light, mid, dark], rnd) =>
    rays(500, 560, 18, light, 0.42, rnd() * 20) +
    circle(500, 560, 290, `fill="${mid}"`) +
    circle(500, 548, 290, `fill="${light}"`) +
    `<ellipse cx="405" cy="480" rx="30" ry="50" fill="${dark}"/><ellipse cx="595" cy="480" rx="30" ry="50" fill="${dark}"/>` +
    circle(415, 462, 11, 'fill="#fff"') + circle(605, 462, 11, 'fill="#fff"') +
    `<path d="M330 590H670A170 170 0 0 1 330 590Z" fill="${dark}"/><path d="M352 590H648V612Q648 626 634 626H366Q352 626 352 612Z" fill="#fff"/>` +
    `<path d="M405 722Q500 640 595 722Q500 790 405 722Z" fill="#ff5470"/>`,

  // Light through blinds.
  crime: ([light, , dark], rnd) =>
    fade("slat", [[0, "#fff6d8", 0.95], [1, light, 0.55]], 'x1="0" y1="0" x2="1" y2="0"') +
    `<g transform="rotate(${-9 - rnd() * 5} 500 500)">` +
    many(17, (i) => `<rect x="150" y="${20 + i * 58}" width="720" height="34" fill="url(#slat)"/>`) +
    "</g>" +
    figure(500, 1130, 4.6, "#050403", true) +
    `<rect y="1128" width="1000" height="372" fill="${dark}"/>`,

  // The world.
  documentary: ([light], rnd) => {
    const turn = 14 + rnd() * 14;
    const line = `fill="none" stroke="${light}" stroke-width="4"`;
    return (
      stars(50, rnd) +
      circle(500, 560, 330, `fill="${light}" fill-opacity=".16"`) +
      `<g transform="rotate(${turn} 500 560)">` +
      circle(500, 560, 330, line) +
      many(4, (i) => `<ellipse cx="500" cy="560" rx="${[60, 165, 250, 306][i]}" ry="330" ${line} stroke-opacity=".75"/>`) +
      many(7, (i) => {
        const y = 560 + (i - 3) * 84;
        const half = Math.sqrt(330 ** 2 - (y - 560) ** 2);
        return `<path d="M${500 - half} ${y}Q500 ${y + 44} ${500 + half} ${y}" ${line} stroke-opacity=".75"/>`;
      }) +
      "</g>" +
      many(9, () => {
        const [x, y] = at(500, 560, rnd() * 270, rnd() * 360).split(" ").map(Number);
        return circle(x, y, 22, `fill="${light}" fill-opacity=".35"`) + circle(x, y, 9, 'fill="#fff"');
      })
    );
  },

  // A stage before the play.
  drama: ([light, mid, dark]) => {
    const fold = (x: number, w: number, flip: boolean) =>
      `<path d="M${x} 0H${x + w}Q${x + w + (flip ? 26 : -26)} 560 ${x + w} 1120H${x}Q${x + (flip ? 26 : -26)} 560 ${x} 0Z" fill="url(#cloth)"/>`;
    return (
      fade("cloth", [[0, "#000", 0.5], [0.45, light, 0.55], [1, "#000", 0.55]], 'x1="0" y1="0" x2="1" y2="0"') +
      fade("spot", [[0, "#fff3dc", 0.85], [1, "#fff3dc", 0.12]]) +
      `<rect width="1000" height="1120" fill="${dark}"/>` +
      `<path d="M500 -80L760 1010H240Z" fill="url(#spot)"/><rect y="1000" width="1000" height="500" fill="#240a10"/>` +
      `<ellipse cx="500" cy="1012" rx="262" ry="46" fill="#ffe9c4" fill-opacity=".9"/>` +
      figure(500, 1018, 2, "#12060a") +
      `<rect width="250" height="1120" fill="${mid}"/><rect x="750" width="250" height="1120" fill="${mid}"/>` +
      many(5, (i) => fold(i * 50, 50, false) + fold(750 + i * 50, 50, true)) +
      `<path d="M0 0H1000V120${many(5, (i) => `Q${900 - i * 200} 215 ${800 - i * 200} 120`)}Z" fill="${mid}"/>` +
      `<path d="M1000 120${many(5, (i) => `Q${900 - i * 200} 215 ${800 - i * 200} 120`)}" fill="none" stroke="#ffd27a" stroke-width="9"/>`
    );
  },

  // Balloons over hills.
  family: ([light], rnd) => {
    const balloon = (x: number, y: number, s: number, a: string, b: string) =>
      `<g transform="translate(${x} ${y}) scale(${s})"><circle r="100" fill="${a}"/><ellipse rx="62" ry="100" fill="${b}"/><ellipse rx="22" ry="100" fill="${a}"/>` +
      `<path d="M-72 69L-20 142H20L72 69Q0 118 -72 69Z" fill="${b}"/><path d="M-17 142L-14 168M17 142L14 168" stroke="#5b3a1e" stroke-width="4"/><rect x="-18" y="166" width="36" height="28" rx="6" fill="#8a5a2b"/></g>`;
    const cloud = (x: number, y: number, s: number) =>
      `<g transform="translate(${x} ${y}) scale(${s})" fill="#fff" fill-opacity=".85"><circle cx="-50" r="38"/><circle r="56" cy="-16"/><circle cx="56" r="42"/><rect x="-86" y="0" width="184" height="42" rx="21"/></g>`;
    return (
      circle(790, 250, 120, `fill="${light}"`) + circle(790, 250, 170, `fill="${light}" fill-opacity=".3"`) +
      cloud(180 + rnd() * 60, 210, 1.1) + cloud(690 + rnd() * 80, 480, 0.9) + cloud(120 + rnd() * 60, 720, 0.8) +
      balloon(370, 480, 1.7, "#ff6b5e", "#ffe08a") + balloon(760, 690, 0.95, "#4fb3ff", "#fff") + balloon(140, 480, 0.55, "#b678ff", "#ffd1f0") +
      ridge(1010, 120, 4, rnd, "#63c08a", true) + ridge(1090, 130, 5, rnd, "#2f8f6b", true) + ridge(1190, 110, 4, rnd, "#14566a", true)
    );
  },

  // A castle under a moon.
  fantasy: ([light, mid, dark], rnd) => {
    const tower = (x: number, y: number, w: number, roof: number) =>
      `<path d="M${x} 1100V${y}H${x + w}V1100ZM${x - 12} ${y}L${x + w / 2} ${y - roof}L${x + w + 12} ${y}Z" fill="${dark}"/>` +
      `<rect x="${x + w / 2 - 6}" y="${y + 36}" width="12" height="24" rx="6" fill="#ffd98a"/>`;
    return (
      stars(90, rnd) +
      circle(500, 430, 250, `fill="${light}" fill-opacity=".22"`) + circle(500, 430, 205, 'fill="#f3e9ff"') +
      many(6, () => circle(400 + rnd() * 200, 330 + rnd() * 200, 10 + rnd() * 24, `fill="${light}" fill-opacity=".5"`)) +
      ridge(880, 200, 7, rnd, mid) +
      tower(352, 700, 54, 110) + tower(420, 610, 62, 140) + tower(500, 480, 74, 190) + tower(592, 640, 58, 130) + tower(660, 740, 46, 96) +
      `<rect x="350" y="800" width="350" height="300" fill="${dark}"/>` +
      ridge(1010, 130, 9, rnd, "#24124f") + ridge(1110, 120, 7, rnd, dark)
    );
  },

  // A tree in the snow.
  holiday: ([light, mid, dark], rnd) => {
    const layer = (y: number, w: number, h: number, fill: string) =>
      `<path d="M500 ${y}L${500 + w} ${y + h}Q500 ${y + h + 46} ${500 - w} ${y + h}Z" fill="${fill}"/>`;
    const greens = ["#0c5c3c", "#11774d", "#179160", "#22ab74"];
    return (
      stars(40, rnd) +
      circle(500, 560, 420, `fill="${light}" fill-opacity=".12"`) +
      `<rect x="468" y="960" width="64" height="120" fill="#5a3418"/>` +
      many(4, (i) => layer([660, 510, 370, 250][i], [320, 262, 200, 136][i], [310, 270, 230, 190][i], greens[i])) +
      many(26, () => {
        const t = rnd();
        return circle(500 + (rnd() - 0.5) * (120 + t * 420), 400 + t * 520, 9 + rnd() * 8, `fill="${["#ff4d4d", light, "#fff", "#ffb02e"][Math.floor(rnd() * 4)]}"`);
      }) +
      star(500, 240, 62, `fill="${light}"`) +
      ridge(1080, 60, 4, rnd, "#e9f6f4", true) + ridge(1190, 60, 5, rnd, mid, true) + ridge(1260, 40, 4, rnd, dark, true) +
      many(90, () => circle(rnd() * 1000, rnd() * 1100, 3 + rnd() * 8, `fill="#fff" fill-opacity="${0.4 + rnd() * 0.6}"`))
    );
  },

  // Something was here.
  horror: ([light, mid, dark], rnd) =>
    circle(500, 500, 330, `fill="${mid}"`) + circle(500, 500, 285, `fill="${light}" fill-opacity=".85"`) +
    many(9, () => circle(320 + rnd() * 360, 320 + rnd() * 360, 14 + rnd() * 46, `fill="${mid}" fill-opacity=".45"`)) +
    many(4, (i) => {
      const x = 330 + i * 125 + rnd() * 20;
      const top = 170 + Math.abs(i - 1.4) * 70;
      const end = 940 - Math.abs(i - 1.6) * 90;
      return `<path d="M${x + 70} ${top}Q${x + 62} ${(top + end) / 2} ${x - 60} ${end}Q${x - 6} ${(top + end) / 2} ${x + 70} ${top}Z" fill="${dark}"/>`;
    }) +
    many(2, (s) => {
      const f = s ? 1 : -1;
      const x = s ? 965 : 35;
      const branch = (d: string, w: number) => `<path d="${d}" fill="none" stroke="${dark}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
      return (
        branch(`M${x} 1300L${x - f * 10} 700L${x - f * 60} 420L${x - f * 40} 250`, 46) +
        branch(`M${x - f * 14} 760L${x - f * 190} 560L${x - f * 210} 430M${x - f * 120} 640L${x - f * 260} 610`, 20) +
        branch(`M${x - f * 45} 500L${x - f * 170} 330L${x - f * 160} 230M${x - f * 110} 410L${x - f * 230} 370M${x - f * 52} 380L${x + f * 30} 260`, 13)
      );
    }) +
    ridge(1110, 60, 9, rnd, dark),

  // A record.
  music: ([light, mid], rnd) =>
    many(21, (i) => {
      const h = 120 + rnd() * 760;
      return `<rect x="${8 + i * 47}" y="${1120 - h}" width="33" height="${h}" rx="8" fill="${i % 2 ? light : mid}" fill-opacity=".42"/>`;
    }) +
    circle(500, 540, 340, 'fill="#0b0714"') +
    many(13, (i) => circle(500, 540, 328 - i * 15, `fill="none" stroke="#fff" stroke-opacity="${i % 4 ? 0.09 : 0.22}" stroke-width="2"`)) +
    `<path d="M500 540L${at(500, 540, 336, -62)}A336 336 0 0 1 ${at(500, 540, 336, -34)}Z" fill="#fff" fill-opacity=".14"/>` +
    `<path d="M500 540L${at(500, 540, 336, 118)}A336 336 0 0 1 ${at(500, 540, 336, 146)}Z" fill="#fff" fill-opacity=".14"/>` +
    circle(500, 540, 122, `fill="${light}"`) + circle(500, 540, 96, `fill="${mid}"`) + circle(500, 540, 15, 'fill="#0b0714"'),

  // A maze with something lit in the middle.
  mystery: ([light, , dark], rnd) =>
    circle(500, 560, 420, `fill="${dark}" fill-opacity=".45"`) +
    many(8, (i) => {
      const r = 95 + i * 45;
      const gap = 34 - i * 2.4;
      const a = rnd() * 360;
      return `<path d="M${at(500, 560, r, a + gap)}A${r} ${r} 0 1 1 ${at(500, 560, r, a - gap)}" fill="none" stroke="${light}" stroke-opacity="${0.95 - i * 0.075}" stroke-width="13" stroke-linecap="round"/>`;
    }) +
    circle(500, 540, 27, 'fill="#fff"') + `<path d="M486 552L474 608H526L514 552Z" fill="#fff"/>`,

  romance: ([light, mid], rnd) =>
    many(6, (i) => heart(500, 590, 9.4 - i * 1.25, `fill="${i % 2 ? mid : light}" fill-opacity="${0.16 + i * 0.1}"`)) +
    heart(500, 590, 2.7, 'fill="#fff"') +
    many(20, () => heart(rnd() * 1000, 60 + rnd() * 1000, 0.3 + rnd() * 0.7, `fill="#fff" fill-opacity="${0.2 + rnd() * 0.5}"`)),

  // A ringed planet.
  scifi: ([light, mid, dark], rnd) => {
    const tilt = -16 - rnd() * 12;
    const ring = (half: string) =>
      `<g transform="rotate(${tilt} 500 540)">` +
      many(4, (i) => {
        const [rx, ry] = [390 + i * 34, 82 + i * 9];
        return `<path d="M${500 - rx} 540A${rx} ${ry} 0 0 ${half} ${500 + rx} 540" fill="none" stroke="${i % 2 ? "#fff" : light}" stroke-opacity="${0.9 - i * 0.17}" stroke-width="${[17, 7, 12, 4][i]}"/>`;
      }) +
      "</g>";
    return (
      stars(150, rnd, 1200) +
      fade("planet", [[0, "#d9fbff", 1], [0.35, light, 1], [0.75, mid, 1], [1, dark, 1]], 'x1="0.1" y1="0" x2="0.8" y2="1"') +
      ring("1") + circle(500, 540, 285, 'fill="url(#planet)"') +
      `<clipPath id="disc"><circle cx="500" cy="540" r="285"/></clipPath><g clip-path="url(#disc)"><g transform="rotate(${tilt} 500 540)">` +
      many(7, (i) => `<rect x="150" y="${300 + i * 74 + rnd() * 20}" width="700" height="${10 + rnd() * 26}" fill="#fff" fill-opacity=".13"/>`) +
      "</g></g>" + ring("0") + circle(845, 215, 46, `fill="${light}"`) + circle(860, 205, 46, `fill="${dark}" fill-opacity=".55"`)
    );
  },

  // Somebody at the door.
  thriller: ([light, , dark]) =>
    fade("floor", [[0, "#f2fff9", 0.85], [1, light, 0]]) +
    `<rect width="1000" height="1500" fill="${dark}" fill-opacity=".62"/><rect x="378" y="250" width="244" height="640" fill="#f2fff9"/>` +
    many(4, (i) => `<rect x="${378 - i * 26}" y="${250 - i * 26}" width="${244 + i * 52}" height="${640 + i * 26}" fill="${light}" fill-opacity=".12"/>`) +
    `<path d="M378 890H622L960 1420H40Z" fill="url(#floor)"/>` +
    figure(500, 893, 3.1, "#04090b") + `<path d="M446 892H554L640 1330H360Z" fill="#04090b" fill-opacity=".72"/>`,

  // Searchlights.
  war: ([light, mid, dark], rnd) =>
    circle(500, 640, 210, `fill="${light}" fill-opacity=".9"`) + circle(500, 640, 300, `fill="${light}" fill-opacity=".22"`) +
    many(5, (i) => {
      const x = 80 + i * 210;
      const lean = -330 + rnd() * 660;
      return `<path d="M${x} 1130L${x + lean - 85} -60H${x + lean + 85}Z" fill="#fff6dc" fill-opacity=".2"/>`;
    }) +
    many(3, (i) => {
      const [x, y, s] = [260 + i * 210 + rnd() * 40, 300 + (i % 2) * 90 + rnd() * 40, 0.8 + rnd() * 0.5];
      return `<g transform="translate(${x} ${y}) scale(${s})" fill="${dark}"><rect x="-92" y="-9" width="184" height="19" rx="9"/><rect x="-10" y="-62" width="21" height="128" rx="10"/><rect x="-36" y="50" width="72" height="13" rx="6"/></g>`;
    }) +
    ridge(960, 90, 9, rnd, mid) + ridge(1060, 90, 11, rnd, "#2c2c1b") + ridge(1150, 70, 9, rnd, dark),

  // Sundown.
  western: ([light, mid, dark], rnd) => {
    const cactus = (x: number, y: number, s: number) =>
      `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${dark}" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"><path d="M0 0V-330"/><path d="M0 -120H-88V-215" stroke-width="32"/><path d="M0 -165H84V-262" stroke-width="32"/></g>`;
    const mesa = (x: number, y: number, w: number, fill: string) =>
      `<path d="M${x} 1150L${x + w * 0.16} ${y + 40}L${x + w * 0.2} ${y}H${x + w * 0.78}L${x + w * 0.84} ${y + 46}L${x + w} 1150Z" fill="${fill}"/>`;
    return (
      fade("sun", [[0, "#fff1c9", 1], [1, light, 1]]) +
      `<clipPath id="low"><rect width="1000" height="640"/>${many(8, (i) => `<rect y="${652 + i * 46}" width="1000" height="${34 - i * 3.6}"/>`)}</clipPath>` +
      circle(500, 640, 340, 'fill="url(#sun)" clip-path="url(#low)"') +
      mesa(-120, 760, 470, "#8f3517") + mesa(640, 700, 520, "#8f3517") + mesa(430, 850, 330, mid) +
      ridge(1090, 40, 5, rnd, "#4d1a0d", true) + cactus(200, 1160, 1.25) + cactus(845, 1130, 0.8) + ridge(1170, 30, 4, rnd, dark, true)
    );
  },
};

export const motif = (theme: PosterTheme, colors: Colors, rnd: () => number): string => DRAWINGS[theme](colors, rnd);
