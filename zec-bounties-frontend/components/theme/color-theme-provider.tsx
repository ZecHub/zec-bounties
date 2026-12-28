"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { DEFAULT_COLOR_THEME } from "@/lib/color-themes";
import {
  DEFAULT_INTERFACE_STYLE,
  type InterfaceStyleId,
} from "@/lib/interface-styles";

const STORAGE_KEY = "colorTheme";
const INTERFACE_STORAGE_KEY = "interfaceStyle";

interface ColorThemeContextType {
  colorTheme: string;
  setColorTheme: (id: string) => void;
  interfaceStyle: InterfaceStyleId;
  setInterfaceStyle: (id: InterfaceStyleId) => void;
}

const ColorThemeContext = createContext<ColorThemeContextType | undefined>(
  undefined,
);

export function ColorThemeProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [colorTheme, setColorThemeState] = useState(DEFAULT_COLOR_THEME);
  const [interfaceStyle, setInterfaceStyleState] = useState(
    DEFAULT_INTERFACE_STYLE,
  );

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) setColorThemeState(stored);
    const storedInterface = localStorage.getItem(INTERFACE_STORAGE_KEY);
    if (storedInterface === "classic" || storedInterface === "reader") {
      setInterfaceStyleState(storedInterface);
      document.documentElement.setAttribute("data-interface", storedInterface);
    } else {
      document.documentElement.setAttribute(
        "data-interface",
        DEFAULT_INTERFACE_STYLE,
      );
    }
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-color-theme", colorTheme);
  }, [colorTheme]);

  const setColorTheme = (id: string) => {
    setColorThemeState(id);
    localStorage.setItem(STORAGE_KEY, id);
  };

  const setInterfaceStyle = (id: InterfaceStyleId) => {
    setInterfaceStyleState(id);
    localStorage.setItem(INTERFACE_STORAGE_KEY, id);
    document.cookie = `${INTERFACE_STORAGE_KEY}=${id}; Path=/; Max-Age=31536000; SameSite=Lax`;
    document.documentElement.setAttribute("data-interface", id);
    if (id !== interfaceStyle) window.location.reload();
  };

  return (
    <ColorThemeContext.Provider
      value={{ colorTheme, setColorTheme, interfaceStyle, setInterfaceStyle }}
    >
      {children}
    </ColorThemeContext.Provider>
  );
}

export function useColorTheme() {
  const ctx = useContext(ColorThemeContext);
  if (!ctx)
    throw new Error("useColorTheme must be used within a ColorThemeProvider");
  return ctx;
}
