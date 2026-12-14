// Canvas colours (design/handover-03 HANDOFF §4.3). Not plugin-theme tokens: the one allowed raw-hex list.
export type AnnotationColor = { name: string; hex: string; /** text on the colour */ on: string };

const NAVY = "#0D1321";
/** First is the default for new notes, annotations and arrows: a neutral very dark grey (round 3, C3). */
export const ANNOTATION_COLORS: readonly AnnotationColor[] = [
  { name: "Grey", hex: "#2B2F36", on: "#FFFFFF" },
  { name: "Yellow", hex: "#FFCD29", on: NAVY },
  { name: "Magenta", hex: "#E23CA4", on: NAVY },
  { name: "Cyan", hex: "#1BC4E0", on: NAVY },
  { name: "Green", hex: "#14AE5C", on: NAVY },
  { name: "Purple", hex: "#9747FF", on: "#FFFFFF" },
  { name: "Orange", hex: "#FF7A1A", on: NAVY },
];
export const DEFAULT_COLOUR = ANNOTATION_COLORS[0].name;
export const colorByName = (name: string): AnnotationColor => ANNOTATION_COLORS.find((c) => c.name === name) ?? ANNOTATION_COLORS[0];

/** Annotation card body: text on white. Flow arrows use ANNOTATION_COLORS too. */
export const CARD_BODY = { fill: "#FFFFFF", text: NAVY } as const;

/** Plain notes on the canvas use a light, muted version of their colour; annotations keep the full one (D6). */
export function muted(hex: string): string {
  const mix = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.3 + 255 * 0.7);
  return "#" + [1, 3, 5].map((i) => mix(i).toString(16).padStart(2, "0")).join("").toUpperCase();
}
