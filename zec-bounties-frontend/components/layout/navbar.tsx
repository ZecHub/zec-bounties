"use client";

import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import {
  Moon,
  Sun,
  Search,
  Wallet,
  Menu,
  LogIn,
  ShieldCheck,
  User,
  Loader2,
  BarChart3,
  BookOpen,
  ChevronDown,
  Check,
  Target,
  Users,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import Link from "next/link";
import { useState } from "react";
import { WalletTopupModal } from "@/components/wallet-topup-modal";
import { useBounty } from "@/lib/bounty-context";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { ZecPrice } from "@/components/layout/nav-parts/zec-price";
import { ThemePicker } from "@/components/theme/theme-picker";
import { NotificationsInbox } from "@/components/notifications-inbox";
import { AuthDialog } from "@/components/auth/auth-dialog";
import {
  ReaderNavbarChristmasDecor,
  ZecHubLogo,
} from "@/components/christmas/reader-christmas";

// ── Role toggle button ────────────────────────────────────────────────────────
const ROLE_OPTIONS = [
  { value: "ADMIN", label: "Admin", icon: ShieldCheck, redirect: "/admin" },
  { value: "CLIENT", label: "Client", icon: User, redirect: "/home" },
  { value: "HUNTER", label: "Hunter", icon: Target, redirect: "/home" },
  { value: "TEAM", label: "Team", icon: Users, redirect: "/home" },
] as const;

function RoleToggleButton({ compact = false }: { compact?: boolean }) {
  const { currentUser, switchRole, isSwitchingRole } = useBounty();
  const router = useRouter();
  if (!currentUser?.isRobin) return null;

  const current = ROLE_OPTIONS.find((r) => r.value === currentUser.role);
  const CurrentIcon = current?.icon ?? ShieldCheck;

  const handleSelect = async (role: (typeof ROLE_OPTIONS)[number]) => {
    if (role.value === currentUser.role || isSwitchingRole) return;
    await switchRole(role.value);
    router.push(role.redirect);
  };

  if (compact) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className="gap-2 justify-start"
            disabled={isSwitchingRole}
          >
            {isSwitchingRole ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CurrentIcon className="h-4 w-4" />
            )}
            {isSwitchingRole
              ? "Switching..."
              : `Role: ${current?.label ?? currentUser.role}`}
            <ChevronDown className="h-3.5 w-3.5 ml-auto opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          <DropdownMenuLabel>Switch role</DropdownMenuLabel>
          {ROLE_OPTIONS.map((role) => {
            const Icon = role.icon;
            const isActive = role.value === currentUser.role;
            return (
              <DropdownMenuItem
                key={role.value}
                className="gap-2"
                onClick={() => handleSelect(role)}
                disabled={isActive}
              >
                <Icon className="h-4 w-4" />
                {role.label}
                {isActive && <Check className="h-3.5 w-3.5 ml-auto" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 h-8 text-xs font-medium border-dashed"
              disabled={isSwitchingRole}
            >
              {isSwitchingRole ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CurrentIcon className="h-3.5 w-3.5" />
              )}
              <span className="hidden xl:inline">
                {isSwitchingRole ? "..." : (current?.label ?? currentUser.role)}
              </span>
              <ChevronDown className="h-3 w-3 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuLabel>Switch role</DropdownMenuLabel>
            {ROLE_OPTIONS.map((role) => {
              const Icon = role.icon;
              const isActive = role.value === currentUser.role;
              return (
                <DropdownMenuItem
                  key={role.value}
                  className="gap-2"
                  onClick={() => handleSelect(role)}
                  disabled={isActive}
                >
                  <Icon className="h-4 w-4" />
                  {role.label}
                  {isActive && <Check className="h-3.5 w-3.5 ml-auto" />}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">
        Switch role
      </TooltipContent>
    </Tooltip>
  );
}

export function Navbar({
  isAdmin = false,
  searchQuery,
  onSearchChange,
}: {
  isAdmin?: boolean;
  searchQuery?: string;
  onSearchChange?: (value: string) => void;
}) {
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  const [topupOpen, setTopupOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [openAuthAfterMenu, setOpenAuthAfterMenu] = useState(false);
  const [zecBalance] = useState(0.0);
  const { currentUser, logout } = useBounty();

  return (
    <>
      <nav className="sticky top-0 z-50 w-full border-b border-white/10 bg-background/70 backdrop-blur-xl backdrop-saturate-150 shadow-[0_8px_32px_-16px_rgba(0,0,0,0.55),inset_0_-1px_0_rgba(255,255,255,0.08)] supports-[backdrop-filter]:bg-background/55">
        <ReaderNavbarChristmasDecor />
        <div className="mx-auto flex h-14 w-full max-w-[1360px] items-center px-3 sm:px-5">
          {/* Logo */}
          <div className="flex items-center gap-2 font-bold text-xl tracking-tight mr-4 md:mr-6">
            <Link
              href="https://zechub.wiki"
              target="_blank"
              className="transition-colors hover:text-primary"
            >
              <ZecHubLogo
                src="/ZecHubBlue.png"
                alt="ZecHub"
                width={32}
                height={32}
                className="h-8 w-8 shrink-0 object-contain"
              />
            </Link>
            <Link
              href={currentUser ? "/home" : "/"}
              className="transition-colors hover:text-primary"
            >
              <span className="hidden whitespace-nowrap font-mono text-sm sm:inline sam:text-base imd:text-xl">
                ZEC Bounties
              </span>
            </Link>
          </div>

          {/* Public navigation */}
          <div className="hidden xl:flex items-center space-x-5 font-mono text-sm font-medium mr-4">
            <Link
              href={currentUser ? "/home#opportunities" : "/#opportunities"}
              className="transition-colors hover:text-primary"
            >
              Bounties
            </Link>
            <a
              href={
                currentUser
                  ? "/home#grants"
                  : "https://daodao.zone/dao/juno1nktrulhakwm0n3wlyajpwxyg54n39xx4y8hdaqlty7mymf85vweq7m6t0y/proposals"
              }
              target={currentUser ? undefined : "_blank"}
              rel={currentUser ? undefined : "noopener noreferrer"}
              className="transition-colors hover:text-primary"
            >
              Grants
            </a>
            <Link
              href="/docs"
              className="flex items-center gap-1.5 transition-colors hover:text-primary"
            >
              <BookOpen className="h-4 w-4" />
              Docs
            </Link>
          </div>

          {/* Desktop Navigation */}
          {currentUser && (
            <div className="hidden xl:flex items-center space-x-5 text-sm font-medium mr-auto">
              {/* Dashboard Link - Visible to everyone */}
              <Link
                href="/kpis"
                className="flex items-center gap-1.5 transition-colors hover:text-primary"
              >
                <BarChart3 className="h-4 w-4" />
                Dashboard
              </Link>

              <Link
                href="/my-bounties"
                className="transition-colors hover:text-primary"
              >
                My Bounties
              </Link>
              <Link
                href="/profile"
                className="transition-colors hover:text-primary"
              >
                Profile
              </Link>

              {isAdmin && (
                <Link
                  href="/admin"
                  className="transition-colors text-primary font-bold"
                >
                  Admin Console
                </Link>
              )}
            </div>
          )}

          {/* Desktop Right Side */}
          <div className="hidden xl:flex items-center gap-3 ml-auto">
            <ZecPrice />
            <div className="relative max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                type="search"
                placeholder="Search bounties..."
                value={searchQuery}
                onChange={(e) => onSearchChange?.(e.target.value)}
                className="pl-8 h-9 w-[200px] lg:w-[300px] bg-muted/50 border-none focus-visible:ring-1"
              />
            </div>

            {isAdmin && currentUser && (
              <Button
                variant="ghost"
                className="gap-2 h-9 text-xs font-mono"
                onClick={() => setTopupOpen(true)}
              >
                <Wallet className="h-4 w-4" />
                {zecBalance.toFixed(4)} ZEC
              </Button>
            )}

            {/* Role Toggle */}
            {currentUser && <RoleToggleButton />}

            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="relative h-9 w-9 flex-none"
            >
              <Sun className="absolute inset-0 m-auto h-[1.2rem] w-[1.2rem] rotate-0 scale-100 transition-transform duration-200 dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute inset-0 m-auto h-[1.2rem] w-[1.2rem] rotate-90 scale-0 transition-transform duration-200 dark:rotate-0 dark:scale-100" />
              <span className="sr-only">Toggle theme</span>
            </Button>

            <ThemePicker />

            {currentUser && <NotificationsInbox />}

            {!currentUser ? (
              <Button
                onClick={() => setAuthOpen(true)}
                variant="outline"
                className="gap-2 h-9 px-4 border-primary/60 text-primary hover:bg-primary/10"
              >
                <LogIn className="h-4 w-4" />
                Sign In
              </Button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    className="relative h-8 w-8 rounded-full"
                  >
                    <Avatar className="h-8 w-8">
                      <AvatarImage
                        src={
                          currentUser?.avatar ||
                          "/abstract-geometric-shapes.png"
                        }
                        alt="User"
                      />
                      <AvatarFallback>
                        {currentUser?.name?.charAt(0).toUpperCase() || "U"}
                      </AvatarFallback>
                    </Avatar>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>{currentUser?.name}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <div onClick={logout} className="cursor-pointer">
                      Log out
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          {/* Mobile Right Side */}
          <div className="flex xl:hidden items-center gap-1 ml-auto">
            <ZecPrice className="hidden imd:flex" />
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="relative h-9 w-9 flex-none"
            >
              <Sun className="absolute inset-0 m-auto h-[1.2rem] w-[1.2rem] rotate-0 scale-100 transition-transform duration-200 dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute inset-0 m-auto h-[1.2rem] w-[1.2rem] rotate-90 scale-0 transition-transform duration-200 dark:rotate-0 dark:scale-100" />
              <span className="sr-only">Toggle theme</span>
            </Button>

            <ThemePicker />

            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="h-9 w-9">
                  <Menu className="h-5 w-5" />
                  <span className="sr-only">Toggle menu</span>
                </Button>
              </SheetTrigger>
              <SheetContent
                side="right"
                className="w-[300px] p-4"
                onCloseAutoFocus={(event) => {
                  if (openAuthAfterMenu) {
                    event.preventDefault();
                    setOpenAuthAfterMenu(false);
                    setAuthOpen(true);
                  }
                }}
              >
                <SheetHeader>
                  <SheetTitle>Menu</SheetTitle>
                  <SheetDescription className="sr-only">
                    Navigate the ZEC Bounties site.
                  </SheetDescription>
                </SheetHeader>
                <div className="flex flex-col gap-4 mt-6">
                  <ZecPrice className="imd:hidden" />
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      type="search"
                      placeholder="Search bounties..."
                      value={searchQuery}
                      onChange={(e) => onSearchChange?.(e.target.value)}
                      className="pl-8 bg-muted/50 border-none focus-visible:ring-1"
                    />
                  </div>

                  <Link
                    href="/docs"
                    className="flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md hover:bg-accent transition-colors"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <BookOpen className="h-4 w-4" />
                    Docs
                  </Link>
                  <Link
                    href={currentUser ? "/home#opportunities" : "/#opportunities"}
                    className="px-3 py-2 text-sm font-medium rounded-md hover:bg-accent transition-colors"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    Bounties
                  </Link>
                  <a
                    href={
                      currentUser
                        ? "/home#grants"
                        : "https://daodao.zone/dao/juno1nktrulhakwm0n3wlyajpwxyg54n39xx4y8hdaqlty7mymf85vweq7m6t0y/proposals"
                    }
                    target={currentUser ? undefined : "_blank"}
                    rel={currentUser ? undefined : "noopener noreferrer"}
                    className="px-3 py-2 text-sm font-medium rounded-md hover:bg-accent transition-colors"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    Grants
                  </a>

                  {!currentUser && (
                    <>
                      <Button
                        onClick={() => {
                          setOpenAuthAfterMenu(true);
                          setMobileMenuOpen(false);
                        }}
                        variant="outline"
                        className="gap-2 w-full border-primary/60 text-primary hover:bg-primary/10"
                      >
                        <LogIn className="h-4 w-4" />
                        Sign In
                      </Button>
                      <div className="border-t" />
                    </>
                  )}

                  {currentUser && (
                    <>
                      <div className="flex flex-col gap-2">
                        {/* Dashboard - Mobile */}
                        <Link
                          href="/kpis"
                          className="flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md hover:bg-accent transition-colors"
                          onClick={() => setMobileMenuOpen(false)}
                        >
                          <BarChart3 className="h-4 w-4" />
                          Dashboard
                        </Link>

                        <Link
                          href="/my-bounties"
                          className="px-3 py-2 text-sm font-medium rounded-md hover:bg-accent transition-colors"
                          onClick={() => setMobileMenuOpen(false)}
                        >
                          My Bounties
                        </Link>
                        <Link
                          href="/profile"
                          className="px-3 py-2 text-sm font-medium rounded-md hover:bg-accent transition-colors"
                          onClick={() => setMobileMenuOpen(false)}
                        >
                          Profile
                        </Link>

                        {isAdmin && (
                          <Link
                            href="/admin"
                            className="px-3 py-2 text-sm font-bold text-primary rounded-md hover:bg-accent transition-colors"
                            onClick={() => setMobileMenuOpen(false)}
                          >
                            Admin Console
                          </Link>
                        )}
                      </div>

                      <div className="border-t" />

                      {isAdmin && (
                        <Button
                          variant="outline"
                          className="gap-2 justify-start font-mono"
                          onClick={() => {
                            setTopupOpen(true);
                            setMobileMenuOpen(false);
                          }}
                        >
                          <Wallet className="h-4 w-4" />
                          {zecBalance.toFixed(4)} ZEC
                        </Button>
                      )}

                      <RoleToggleButton compact />

                      <NotificationsInbox fullWidth />

                      <div className="border-t" />

                      <div className="flex items-center gap-3 px-3 py-2">
                        <Avatar className="h-10 w-10">
                          <AvatarImage
                            src={
                              currentUser?.avatar ||
                              "/abstract-geometric-shapes.png"
                            }
                            alt="User"
                          />
                          <AvatarFallback>
                            {currentUser?.name?.charAt(0).toUpperCase() || "U"}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex flex-col">
                          <span className="text-sm font-medium">
                            {currentUser?.name}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {currentUser?.email}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col gap-1">
                        <div className="border-t my-2" />
                        <Button
                          variant="ghost"
                          className="justify-start text-destructive"
                          asChild
                        >
                          <div onClick={logout} className="cursor-pointer">
                            Log out
                          </div>
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </nav>

      {isAdmin && currentUser && (
        <WalletTopupModal open={topupOpen} onOpenChange={setTopupOpen} />
      )}
      <AuthDialog open={authOpen} onOpenChange={setAuthOpen} />
    </>
  );
}
