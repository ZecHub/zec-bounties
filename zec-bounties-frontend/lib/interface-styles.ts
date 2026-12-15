export interface InterfaceStyle {
  id: InterfaceStyleId;
  name: string;
  description: string;
}

export type InterfaceStyleId = "classic" | "reader";

export const INTERFACE_STYLES: InterfaceStyle[] = [
  {
    id: "reader",
    name: "Reader",
    description: "Wiki consistent design",
  },
  {
    id: "classic",
    name: "Classic",
    description: "The standard zechub look",
  },
];

export const DEFAULT_INTERFACE_STYLE: InterfaceStyleId = "reader";
