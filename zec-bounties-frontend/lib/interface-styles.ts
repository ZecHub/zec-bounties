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
    id: "reader", // saved in browsers, so the id keeps the old name
    name: "Glossy",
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

export type BannerStyleId = "standard" | "compact";

/** Size of the home page banner. Works with either interface. */
export const BANNER_STYLES: {
  id: BannerStyleId;
  name: string;
  description: string;
}[] = [
  { id: "standard", name: "Standard", description: "Large banner" },
  {
    id: "compact",
    name: "Compact",
    description: "Shorter banner",
  },
];

export const DEFAULT_BANNER_STYLE: BannerStyleId = "standard";

export function resolveBannerStyle(
  value: string | null | undefined,
): BannerStyleId {
  return value === "compact" ? "compact" : DEFAULT_BANNER_STYLE;
}
