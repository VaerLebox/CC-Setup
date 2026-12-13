import { IDLE_COLOR, agentColor } from '../display.js';
import pixels from '../mascot-pixels.json' with { type: 'json' };

// Pixelraster (11 x 6) aus der gemeinsamen Quelle, die auch das App-Icon-Skript nutzt.
const { body: BODY, eyes: EYES, eyeColor: EYE_COLOR } = pixels;

/** Ganzzahliger Pixel-Maßstab: jede Rasterzelle ist 3 x 3 Bildschirmpixel, damit nichts unscharf wird. */
export const MASCOT_SCALE = 3;

/** Nachgebautes Maskottchen als Inline-SVG; Farbe nur aus der festen Tabelle. */
export function Mascot({ name, idle = false }: { name: string; idle?: boolean }) {
  const color = idle ? IDLE_COLOR : agentColor(name);
  return (
    <svg
      className="mascot"
      viewBox="0 0 11 6"
      width={pixels.width * MASCOT_SCALE}
      height={pixels.height * MASCOT_SCALE}
      aria-hidden="true"
      focusable="false"
      shapeRendering="crispEdges"
    >
      {BODY.map(([x, y, w, h]) => (
        <rect key={`b${String(x)}-${String(y)}`} x={x} y={y} width={w} height={h} fill={color} />
      ))}
      {EYES.map(([x, y, w, h]) => (
        <rect key={`e${String(x)}`} x={x} y={y} width={w} height={h} fill={EYE_COLOR} />
      ))}
    </svg>
  );
}
