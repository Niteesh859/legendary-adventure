// Voice avatar: a small generated logo. The voice ID picks one of 12 colours and one of 8 motifs, and
// tunes the motif's shape, so every voice looks different and always looks the same.

import { createElement } from "react";

function hash(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}

const AVATAR_COLORS = [
  ["#DDF0EF", "#0F7B83"],
  ["#E1EAF8", "#2F5E9E"],
  ["#E6E5FA", "#4B45B5"],
  ["#ECE7F8", "#6E50BF"],
  ["#F4E4F2", "#93367F"],
  ["#F8E3EB", "#B23A64"],
  ["#F9E4E1", "#B23A2B"],
  ["#FBEADB", "#B0560F"],
  ["#FBF0DC", "#8F5D0E"],
  ["#EDF0DC", "#5E6B12"],
  ["#E1F2E8", "#1E7A46"],
  ["#DDF1F7", "#1A6A85"],
];

/** Deterministic number generator seeded by the voice ID. */
function seeded(seed: number) {
  let x = seed || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 1000) / 1000;
  };
}

// A shape is [tag, attributes]; attribute names are React's (strokeWidth for stroke-width).
type Shape = [string, Record<string, string | number>];
type Motif = (out: Shape[], fg: string, r: () => number) => void;

const MOTIFS: Motif[] = [
  // Bars
  (g, fg, r) => {
    for (let i = 0; i < 5; i++) {
      const c = 1 - Math.abs(i - 2) / 3.2;
      const h = 6 + Math.round(r() * 14 * c + 8 * c);
      g.push([
        "rect",
        {
          x: 8 + i * 5.2,
          y: 20 - h / 2,
          width: 3.2,
          height: h,
          rx: 1.6,
          fill: fg,
        },
      ]);
    }
  },
  // Rings
  (g, fg, r) => {
    const cx = 17 + r() * 6,
      cy = 17 + r() * 6;
    [13, 8.5, 4].forEach((rad, i) =>
      g.push([
        "circle",
        {
          cx,
          cy,
          r: rad,
          fill: i === 2 ? fg : "none",
          stroke: fg,
          strokeWidth: 2.4,
          opacity: 1 - i * 0.2,
        },
      ]),
    );
  },
  // Wave
  (g, fg, r) => {
    const f = 1.5 + Math.floor(r() * 3),
      a = 5 + r() * 6;
    let d = "";
    for (let x = 6; x <= 34; x += 1) {
      const y =
        20 +
        Math.sin(((x - 6) / 28) * Math.PI * f) *
          a *
          Math.sin(((x - 6) / 28) * Math.PI);
      d += `${x === 6 ? "M" : "L"}${x} ${y.toFixed(1)}`;
    }
    g.push([
      "path",
      { d, fill: "none", stroke: fg, strokeWidth: 3, strokeLinecap: "round" },
    ]);
  },
  // Dot grid
  (g, fg, r) => {
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        const v = r();
        if (v < 0.2 && !(i === 1 && j === 1)) continue;
        g.push([
          "circle",
          { cx: 11 + i * 9, cy: 11 + j * 9, r: 1.8 + v * 2.4, fill: fg },
        ]);
      }
  },
  // Peaks
  (g, fg, r) => {
    let d = "M6 30";
    const n = 3 + Math.floor(r() * 2);
    for (let i = 0; i < n; i++) {
      const x0 = 6 + (28 / n) * i;
      d += ` L${(x0 + 14 / n).toFixed(1)} ${(10 + r() * 12).toFixed(1)} L${(x0 + 28 / n).toFixed(1)} 30`;
    }
    g.push(["path", { d: `${d} Z`, fill: fg }]);
  },
  // Petals
  (g, fg, r) => {
    const n = 3 + Math.floor(r() * 4),
      rot = r() * 90;
    for (let i = 0; i < n; i++)
      g.push([
        "ellipse",
        {
          cx: 20,
          cy: 12.5,
          rx: 3.6,
          ry: 7.5,
          fill: fg,
          opacity: 0.85,
          transform: `rotate(${rot + (360 / n) * i} 20 20)`,
        },
      ]);
    g.push(["circle", { cx: 20, cy: 20, r: 3, fill: "#fff" }]);
  },
  // Arcs
  (g, fg, r) => {
    const rot = Math.floor(r() * 4) * 90;
    [12, 7].forEach((rad, i) =>
      g.push([
        "path",
        {
          d: `M${20 - rad} 26 A${rad} ${rad} 0 0 1 ${20 + rad} 26`,
          fill: "none",
          stroke: fg,
          strokeWidth: 3.2,
          strokeLinecap: "round",
          opacity: 1 - i * 0.3,
          transform: `rotate(${rot} 20 20)`,
        },
      ]),
    );
    g.push([
      "circle",
      { cx: 20, cy: 26, r: 2.4, fill: fg, transform: `rotate(${rot} 20 20)` },
    ]);
  },
  // Tiles
  (g, fg, r) => {
    [
      [9, 9],
      [21, 9],
      [9, 21],
      [21, 21],
    ].forEach(([x, y]) => {
      const v = r();
      g.push([
        "rect",
        {
          x,
          y,
          width: 10,
          height: 10,
          rx: v > 0.5 ? 5 : 2.5,
          fill: fg,
          opacity: 0.35 + v * 0.65,
        },
      ]);
    });
  },
];

/** `designed` is accepted for compatibility with the callers; the avatar depends on the ID only. */
export default function VoiceAvatar({
  id,
  size = "",
}: {
  id: string | null | undefined;
  designed?: boolean;
  size?: string;
}) {
  const h = hash(String(id || "?").toLowerCase());
  const [bg, fg] = AVATAR_COLORS[h % AVATAR_COLORS.length];
  const motif = MOTIFS[Math.floor(h / AVATAR_COLORS.length) % MOTIFS.length];
  const shapes: Shape[] = [];
  motif(shapes, fg, seeded(h >>> 7));
  return (
    <svg viewBox="0 0 40 40" className={`avatar ${size}`} aria-hidden="true">
      <rect width={40} height={40} fill={bg} />
      <g>
        {shapes.map(([tag, attrs], i) =>
          createElement(tag, { key: i, ...attrs }),
        )}
      </g>
    </svg>
  );
}
