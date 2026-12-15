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
    description: "Downloaded frontend",
  },
  {
    id: "classic",
    name: "Classic",
    description: "Workspace frontend",
  },
];

export const DEFAULT_INTERFACE_STYLE: InterfaceStyleId = "reader";
