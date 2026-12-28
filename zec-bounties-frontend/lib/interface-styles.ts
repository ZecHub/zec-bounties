export interface InterfaceStyle {
  id: InterfaceStyleId;
  name: string;
  description: string;
}

export type InterfaceStyleId = "classic" | "reader";

export const INTERFACE_STYLES: InterfaceStyle[] = [
  {
    id: "classic",
    name: "Classic",
    description: "The standard zechub look",
  },
  {
    id: "reader",
    name: "Reader",
    description: "Wiki consistent design",
  },
];

export const DEFAULT_INTERFACE_STYLE: InterfaceStyleId = "classic";

/** A saved choice, or the default when there is none (or it isn't valid). */
export function resolveInterfaceStyle(
  value: string | null | undefined,
): InterfaceStyleId {
  return value === "classic" || value === "reader"
    ? value
    : DEFAULT_INTERFACE_STYLE;
}
