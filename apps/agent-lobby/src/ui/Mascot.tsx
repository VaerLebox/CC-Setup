import { IDLE_COLOR, agentColor } from '../display.js';

// Pixelraster (11 x 7): Körper, Arme, vier Beine. Augen separat in dunkel.
const BODY = [
  [1, 0, 9, 3],
  [0, 2, 11, 1],
  [1, 3, 9, 1],
  [2, 4, 1, 2],
  [4, 4, 1, 2],
  [6, 4, 1, 2],
  [8, 4, 1, 2],
] as const;
const EYES = [
  [3, 1, 1, 1],
  [7, 1, 1, 1],
] as const;

/** Nachgebautes Maskottchen als Inline-SVG; Farbe nur aus der festen Tabelle. */
export function Mascot({ name, idle = false }: { name: string; idle?: boolean }) {
  const color = idle ? IDLE_COLOR : agentColor(name);
  return (
    <svg
      className="mascot"
      viewBox="0 0 11 6"
      aria-hidden="true"
      focusable="false"
      shapeRendering="crispEdges"
    >
      {BODY.map(([x, y, w, h]) => (
        <rect key={`b${String(x)}-${String(y)}`} x={x} y={y} width={w} height={h} fill={color} />
      ))}
      {EYES.map(([x, y, w, h]) => (
        <rect key={`e${String(x)}`} x={x} y={y} width={w} height={h} fill="#1e1e24" />
      ))}
    </svg>
  );
}
