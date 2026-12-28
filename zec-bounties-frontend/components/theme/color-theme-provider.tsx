"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { DEFAULT_COLOR_THEME } from "@/lib/color-themes";
import {
  DEFAULT_INTERFACE_STYLE,
  resolveInterfaceStyle,
  type InterfaceStyleId,
} from "@/lib/interface-styles";

const STORAGE_KEY = "colorTheme";
const INTERFACE_STORAGE_KEY = "interfaceStyle";

function readInterfaceCookie(): string | undefined {
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${INTERFACE_STORAGE_KEY}=`))
    ?.split("=")[1];
}

function writeInterfaceCookie(id: InterfaceStyleId) {
  document.cookie = `${INTERFACE_STORAGE_KEY}=${id}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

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

    // The server picks the design from the cookie. Some browsers drop it after
    // a week, so renew it from the saved choice, and reload once if this page
    // was served in the other design.
    const cookieStyle = readInterfaceCookie();
    const style = resolveInterfaceStyle(
      localStorage.getItem(INTERFACE_STORAGE_KEY) ?? cookieStyle,
    );
    setInterfaceStyleState(style);
    document.documentElement.setAttribute("data-interface", style);
    if (cookieStyle || style !== DEFAULT_INTERFACE_STYLE) {
      writeInterfaceCookie(style);
    }
    if (
      style !== resolveInterfaceStyle(cookieStyle) &&
      readInterfaceCookie() === style // cookies blocked: don't reload forever
    ) {
      window.location.reload();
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
    writeInterfaceCookie(id);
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
