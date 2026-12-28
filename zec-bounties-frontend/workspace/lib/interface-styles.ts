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
