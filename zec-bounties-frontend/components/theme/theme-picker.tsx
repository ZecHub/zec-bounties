"use client";

import { Check, Palette } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useColorTheme } from "@/components/theme/color-theme-provider";
import { COLOR_THEMES } from "@/lib/color-themes";
import { BANNER_STYLES, INTERFACE_STYLES } from "@/lib/interface-styles";

export function ThemePicker() {
  const {
    colorTheme,
    setColorTheme,
    interfaceStyle,
    setInterfaceStyle,
    bannerStyle,
    setBannerStyle,
  } = useColorTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-9 w-9 flex-none">
          <Palette className="h-4 w-4" />
          <span className="sr-only">Appearance settings</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-[85vh] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto"
      >
        <DropdownMenuLabel>Interface</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <div className="grid grid-cols-2 gap-2 p-1.5">
          {INTERFACE_STYLES.map((style) => {
            const active = interfaceStyle === style.id;
            return (
              <button
                key={style.id}
                type="button"
                aria-pressed={active}
                onClick={() => setInterfaceStyle(style.id)}
                className={`flex min-h-28 flex-col items-start gap-1 rounded-md border p-2.5 text-left transition-colors ${
                  active
                    ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                    : "hover:border-foreground/40"
                }`}
              >
                <span
                  className="flex w-full items-center justify-between text-xl leading-none"
                  style={{
                    fontFamily:
                      style.id === "classic"
                        ? "var(--font-classic-sans)"
                        : "var(--font-sans)",
                  }}
                >
                  Aa
                  {active && <Check className="h-4 w-4 text-primary" />}
                </span>
                <span className="mt-1 text-sm font-medium">{style.name}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">
                  {style.description}
                </span>
              </button>
            );
          })}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Home banner</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <div className="grid grid-cols-2 gap-2 p-1.5">
          {BANNER_STYLES.map((style) => {
            const active = bannerStyle === style.id;
            return (
              <button
                key={style.id}
                type="button"
                aria-pressed={active}
                onClick={() => setBannerStyle(style.id)}
                className={`flex flex-col items-start gap-1 rounded-md border p-2.5 text-left transition-colors ${
                  active
                    ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                    : "hover:border-foreground/40"
                }`}
              >
                <span className="flex w-full items-center justify-between text-sm font-medium">
                  {style.name}
                  {active && <Check className="h-4 w-4 text-primary" />}
                </span>
                <span className="text-xs leading-relaxed text-muted-foreground">
                  {style.description}
                </span>
              </button>
            );
          })}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Color theme</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <div className="grid grid-cols-2 gap-1.5 p-1.5">
          {COLOR_THEMES.map((t) => {
            const active = colorTheme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() => setColorTheme(t.id)}
                className={`flex flex-col gap-1.5 rounded-md border p-2 text-left transition ${
                  active
                    ? "border-foreground ring-2 ring-foreground/20"
                    : "hover:border-foreground/40"
                }`}
              >
                <div className="flex h-8 overflow-hidden rounded-sm ring-1 ring-foreground/15">
                  <span
                    className="flex-1"
                    style={{ backgroundColor: t.swatch.light }}
                  />
                  <span
                    className="flex-1"
                    style={{ backgroundColor: t.swatch.accent }}
                  />
                  <span
                    className="flex-1"
                    style={{ backgroundColor: t.swatch.dark }}
                  />
                </div>
                <span className="flex items-center justify-between text-xs font-medium">
                  {t.name}
                  {active && <Check className="h-3 w-3" />}
                </span>
              </button>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
