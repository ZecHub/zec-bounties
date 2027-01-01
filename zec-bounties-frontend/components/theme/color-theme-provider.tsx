"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { DEFAULT_COLOR_THEME } from "@/lib/color-themes";
import {
  DEFAULT_BANNER_STYLE,
  DEFAULT_INTERFACE_STYLE,
  resolveBannerStyle,
  resolveInterfaceStyle,
  type BannerStyleId,
  type InterfaceStyleId,
} from "@/lib/interface-styles";

const STORAGE_KEY = "colorTheme";
const INTERFACE_STORAGE_KEY = "interfaceStyle";
const BANNER_STORAGE_KEY = "bannerStyle";

interface ColorThemeContextType {
  colorTheme: string;
  setColorTheme: (id: string) => void;
  interfaceStyle: InterfaceStyleId;
  setInterfaceStyle: (id: InterfaceStyleId) => void;
  bannerStyle: BannerStyleId;
  setBannerStyle: (id: BannerStyleId) => void;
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
  const [bannerStyle, setBannerStyleState] = useState(DEFAULT_BANNER_STYLE);

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) setColorThemeState(stored);

    // The script in app/layout.tsx has already set the html attributes.
    setInterfaceStyleState(
      resolveInterfaceStyle(localStorage.getItem(INTERFACE_STORAGE_KEY)),
    );
    setBannerStyleState(
      resolveBannerStyle(localStorage.getItem(BANNER_STORAGE_KEY)),
    );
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
    document.documentElement.setAttribute("data-interface", id);
  };

  const setBannerStyle = (id: BannerStyleId) => {
    setBannerStyleState(id);
    localStorage.setItem(BANNER_STORAGE_KEY, id);
    document.documentElement.setAttribute("data-banner", id);
  };

  return (
    <ColorThemeContext.Provider
      value={{
        colorTheme,
        setColorTheme,
        interfaceStyle,
        setInterfaceStyle,
        bannerStyle,
        setBannerStyle,
      }}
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
