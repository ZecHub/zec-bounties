"use client";

import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Navbar } from "@/workspace/components/layout/navbar";
import { AdminNavbar } from "@/workspace/components/layout/admin/navbar";
import { useBounty } from "@/workspace/lib/bounty-context";
import { backendUrl } from "@/workspace/lib/configENV";
import { ProfileChain, PublicUserProfile } from "@/workspace/lib/types";
import { Button } from "@/workspace/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/workspace/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/workspace/components/ui/avatar";
import { Badge } from "@/workspace/components/ui/badge";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
} from "@/workspace/components/ui/carousel";
import { type UseEmblaCarouselType } from "embla-carousel-react";
import {
  Loader2,
  Lock,
  Github,
  ArrowLeft,
  Settings,
  Link2,
  Check,
  CalendarDays,
  Trophy,
  Coins,
  Sparkles,
  TrendingUp,
  FileText,
  Wallet,
  Activity,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { RxDiscordLogo } from "react-icons/rx";
import { BadgeIcons } from "@/workspace/components/badges/badge-icons";
import {
  StaffBountyView,
  StaffViewCard,
} from "@/workspace/components/profile/staff-view-card";
import { UaReceiverIcons } from "@/workspace/components/address/ua-receiver-icons";
import { fmt } from "@/workspace/lib/utils";
import {
  initAddressDecoder,
  getAddressReceivers,
  isDecoderReady,
} from "@/workspace/lib/decodeAddress";

const ADMIN_FULL_VISIBILITY = {
  showAvatar: true,
  showDisplayName: true,
  showBio: true,
  showBadges: true,
  showCompleted: true,
  showCreated: true,
  showEarnings: true,
  showCompletionRate: true,
  showAddressType: true,
  showMemberSince: true,
  showRecentBounties: true,
  showRole: true,
  showGithub: true,
  showDiscord: true,
} as NonNullable<PublicUserProfile["visibility"]>;

function PrivatePlaceholder({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Lock className="w-3.5 h-3.5 shrink-0" />
      <span>{label} is private</span>
    </div>
  );
}

// The embla carousel api (drives dot indicators + autoplay).
type EmblaApi = UseEmblaCarouselType[1];

// One detailed metric card in the KPI carousel: icon + label, the value, and a
// short description of what the stat means. Colour comes from the active theme's
// chart tokens (var(--chart-N)), so it re-themes itself.
function StatTile({
  icon: Icon,
  label,
  color,
  visible,
  mounted,
  delay = 0,
  description,
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  color: string;
  visible?: boolean;
  mounted: boolean;
  delay?: number;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`group flex h-full flex-col p-5 transition-all duration-500 ease-out ${
        mounted ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0"
      }`}
      style={{ transitionDelay: mounted ? `${delay}ms` : "0ms" }}
    >
      <div className="flex items-center gap-2.5">
        <span
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl transition-transform duration-300 group-hover:scale-110"
          style={{
            backgroundColor: `color-mix(in oklch, ${color} 16%, transparent)`,
            color,
          }}
        >
          <Icon className="h-4 w-4" />
        </span>
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
      </div>
      <div className="mt-3">
        {visible ? children : <PrivatePlaceholder label={label} />}
      </div>
      {description && (
        <p className="mt-auto pt-3 text-xs leading-relaxed text-muted-foreground">
          {description}
        </p>
      )}
    </div>
  );
}

export default function PublicUserProfilePage() {
  const params = useParams();
  const router = useRouter();
  const { currentUser } = useBounty();
  const rawId = String(params?.id ?? "");
  let idOrNickname = rawId;
  try {
    idOrNickname = decodeURIComponent(rawId);
  } catch {
    /* keep raw value */
  }

  const [profile, setProfile] = useState<PublicUserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [receivers, setReceivers] = useState<{
    ironwood?: boolean;
    sapling?: boolean;
    transparent?: boolean;
  } | null>(null);
  const [chain, setChain] = useState<ProfileChain>("MAIN");
  const [staffView, setStaffView] = useState<StaffBountyView | null>(null);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [staffOpenOffset, setStaffOpenOffset] = useState(0);
  const [staffHistoryOffset, setStaffHistoryOffset] = useState(0);
  const staffKey = `${idOrNickname}:${chain}`;
  const [staffKeySeen, setStaffKeySeen] = useState(staffKey);
  if (staffKeySeen !== staffKey) {
    setStaffKeySeen(staffKey);
    setStaffOpenOffset(0);
    setStaffHistoryOffset(0);
  }
  const isAdmin = currentUser?.role === "ADMIN";

  const [copied, setCopied] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // KPI carousel: drive dot indicators and gentle autoplay (paused on hover).
  const [kpiApi, setKpiApi] = useState<EmblaApi>();
  const [kpiSnaps, setKpiSnaps] = useState<number[]>([]);
  const [kpiIndex, setKpiIndex] = useState(0);
  const [kpiPaused, setKpiPaused] = useState(false);

  useEffect(() => {
    if (!kpiApi) return;
    const update = () => {
      setKpiSnaps(kpiApi.scrollSnapList());
      setKpiIndex(kpiApi.selectedScrollSnap());
    };
    update();
    kpiApi.on("select", update);
    kpiApi.on("reInit", update);
    return () => {
      kpiApi.off("select", update);
      kpiApi.off("reInit", update);
    };
  }, [kpiApi]);

  useEffect(() => {
    if (!kpiApi || kpiPaused) return;
    const id = setInterval(() => kpiApi.scrollNext(), 5000);
    return () => clearInterval(id);
  }, [kpiApi, kpiPaused]);

  // Brief welcome overlay the first time a profile is opened.
  const [welcome, setWelcome] = useState<"hidden" | "in" | "out">("hidden");
  useEffect(() => {
    if (!profile?.id) return;
    setWelcome("in");
    const t = setTimeout(() => setWelcome("out"), 2000);
    return () => clearTimeout(t);
  }, [profile?.id]);

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const isOwn =
    !!profile?.isOwner ||
    !!(currentUser && profile && currentUser.id === profile.id);

  const isAdminView = !!profile?.isAdminViewer && !isOwn;
  const v = isAdminView ? ADMIN_FULL_VISIBILITY : profile?.visibility;

  // Load profile when user id/nickname changes
  useEffect(() => {
    if (!idOrNickname) return;

    let cancelled = false;

    setProfile(null);
    setReceivers(null);
    setError(null);
    setLoading(true);

    const load = async () => {
      try {
        const token = localStorage.getItem("authToken");
        const headers: HeadersInit = {};
        if (token) headers.Authorization = `Bearer ${token}`;

        const res = await fetch(
          `${backendUrl}/api/users/${encodeURIComponent(idOrNickname)}/public`,
          { headers, cache: "no-store" },
        );

        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || "Profile not found");
        }

        const data = await res.json();
        if (!cancelled) setProfile(data);
      } catch (e: any) {
        if (!cancelled) {
          setProfile(null);
          setError(e.message || "Failed to load profile");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [idOrNickname]);

  useEffect(() => {
    if (!isAdmin || !idOrNickname) {
      setStaffView(null);
      setStaffError(null);
      setStaffLoading(false);
      setStaffOpenOffset(0);
      setStaffHistoryOffset(0);
      return;
    }
    if (chain !== "MAIN" && chain !== "TEST") return;

    let cancelled = false;
    setStaffLoading(true);
    setStaffError(null);

    const load = async () => {
      try {
        const token = localStorage.getItem("authToken");
        if (!token) throw new Error("Admin session required");
        const params = new URLSearchParams({ chain });
        if (staffOpenOffset) params.set("openOffset", String(staffOpenOffset));
        if (staffHistoryOffset)
          params.set("historyOffset", String(staffHistoryOffset));
        const res = await fetch(
          `${backendUrl}/api/users/${encodeURIComponent(idOrNickname)}/staff-bounties?${params}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          },
        );
        if (res.status === 401 || res.status === 403) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || "Staff view is admin only");
        }
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || "Failed to load staff view");
        }
        const data = (await res.json()) as StaffBountyView;
        if (!cancelled) {
          setStaffView((prev) => {
            const sameUser =
              prev?.userId === data.userId && prev?.chain === data.chain;
            if (!sameUser || (!staffOpenOffset && !staffHistoryOffset))
              return data;
            return {
              ...data,
              open: staffOpenOffset ? [...prev.open, ...data.open] : data.open,
              history: staffHistoryOffset
                ? [...prev.history, ...data.history]
                : data.history,
            };
          });
        }
      } catch (e: any) {
        if (!cancelled) {
          setStaffView(null);
          setStaffError(e.message || "Failed to load staff view");
        }
      } finally {
        if (!cancelled) setStaffLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [isAdmin, idOrNickname, chain, staffOpenOffset, staffHistoryOffset]);

  const loadMoreStaff = (which: "open" | "history") => {
    if (!staffView) return;
    if (which === "open" && staffView.openNextOffset != null) {
      setStaffOpenOffset(staffView.openNextOffset);
    }
    if (which === "history" && staffView.historyNextOffset != null) {
      setStaffHistoryOffset(staffView.historyNextOffset);
    }
  };

  // Visitors do not receive the raw address. Use the backend flags. Owner and
  // admin still receive the address and refine those flags with the browser
  // WASM decoder (same path as the KPI dashboard).
  useEffect(() => {
    let cancelled = false;
    setReceivers(null);

    if (!v?.showAddressType) return;

    const fromApi = (profile as any)?.receivers;
    const addr =
      (profile as any)?.UA_address || (profile as any)?.z_address || null;

    if (!addr) {
      setReceivers(
        fromApi ?? { ironwood: false, sapling: false, transparent: false },
      );
      return;
    }

    (async () => {
      try {
        await initAddressDecoder();
        if (cancelled || !isDecoderReady()) {
          if (!cancelled && fromApi) setReceivers(fromApi);
          return;
        }

        const r = getAddressReceivers(addr) as any;
        if (cancelled) return;

        setReceivers({
          ironwood: !!(r.ironwood || r.orchard),
          sapling: !!r.sapling,
          transparent: !!r.transparent,
        });
      } catch (err) {
        console.error("Address decode failed:", err);
        if (!cancelled) {
          setReceivers(
            fromApi ?? { ironwood: false, sapling: false, transparent: false },
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [profile?.id, v?.showAddressType, (profile as any)?.receivers]);

  const chainStats = profile?.statsByChain?.[chain];
  const completed = chainStats?.completed ?? profile?.completed ?? 0;
  const created = chainStats?.created ?? profile?.created ?? 0;
  const totalEarned = chainStats?.totalEarned ?? profile?.totalEarned ?? 0;
  const completionRate =
    chainStats?.completionRate ?? profile?.completionRate ?? null;
  const recentCompleted =
    chainStats?.recentCompleted ?? profile?.recentCompleted ?? [];
  const recentCreated =
    chainStats?.recentCreated ?? profile?.recentCreated ?? [];
  const badgeCompleted =
    (profile?.statsByChain?.MAIN?.completed ?? profile?.completed ?? 0) +
    (profile?.statsByChain?.TEST?.completed ?? 0);

  const roleLabel =
    profile?.role === "HUNTER"
      ? "Hunter"
      : profile?.role === "TEAM"
        ? "Team"
        : profile?.role === "ADMIN"
          ? "Admin"
          : profile?.role === "CLIENT"
            ? "Client"
            : profile?.role;

  return (
    <main className="min-h-screen bg-background">
      {isAdmin ? <AdminNavbar /> : <Navbar />}

      {welcome !== "hidden" && profile && (
        <div
          aria-hidden={welcome !== "in"}
          className={`fixed inset-0 z-50 flex items-center justify-center bg-background/50 backdrop-blur-[2px] transition-opacity duration-500 ${
            welcome === "in"
              ? "opacity-100"
              : "pointer-events-none opacity-0"
          }`}
        >
          <div
            className={`rounded-2xl border border-border/60 bg-card/90 px-8 py-6 text-center shadow-2xl transition-all duration-500 ${
              welcome === "in"
                ? "translate-y-0 scale-100 opacity-100"
                : "translate-y-2 scale-95 opacity-0"
            }`}
          >
            <p className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
              Welcome to
            </p>
            <p className="mt-1 text-xl font-bold">
              {profile.displayName
                ? `${profile.displayName}\u2019s profile`
                : "this profile"}
            </p>
          </div>
        </div>
      )}

      <div className="relative">
        {/* themed ambient backdrop behind the header */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-b from-primary/10 via-primary/[0.03] to-transparent"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-64 text-foreground opacity-[0.12] [background-image:radial-gradient(currentColor_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black,transparent)]"
        />

        <div
          key={idOrNickname}
          className="relative mx-auto max-w-6xl px-4 sm:px-6 py-6"
        >
          <div className="mb-6 flex items-center justify-between gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => router.back()}
              className="gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </Button>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleShare}
                className="gap-1.5 transition-transform active:scale-95"
              >
                {copied ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <Link2 className="w-4 h-4" />
                )}
                {copied ? "Copied" : "Share"}
              </Button>
              {isOwn && (
                <Button variant="outline" size="sm" asChild className="gap-1.5">
                  <Link href="/profile">
                    <Settings className="w-4 h-4" />
                    Privacy settings
                  </Link>
                </Button>
              )}
            </div>
          </div>

          {loading && (
            <div className="flex justify-center py-20">
              <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            </div>
          )}

          {error && !loading && (
            <Card>
              <CardContent className="py-10 text-center space-y-3">
                <p className="text-muted-foreground">{error}</p>
                <Button variant="outline" onClick={() => router.push("/")}>
                  Go home
                </Button>
              </CardContent>
            </Card>
          )}

          {profile && !loading && (
            <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
              {/* ---------- identity sidebar ---------- */}
              <aside className="lg:sticky lg:top-24 lg:self-start">
                <Card
                  className={`overflow-hidden border-border/60 transition-all duration-500 ease-out ${
                    mounted
                      ? "translate-y-0 opacity-100"
                      : "translate-y-2 opacity-0"
                  }`}
                >
                  <div className="relative h-24 bg-gradient-to-br from-primary/40 via-primary/15 to-background">
                    <div
                      aria-hidden
                      className="absolute inset-0 opacity-20 text-foreground [background-image:radial-gradient(currentColor_1px,transparent_1px)] [background-size:16px_16px]"
                    />
                  </div>
                  <CardContent className="-mt-12 pb-6 text-center">
                    <div className="flex justify-center">
                      {v?.showAvatar !== false &&
                      profile.avatar !== undefined ? (
                        <Avatar className="h-24 w-24 ring-4 ring-background shadow-xl transition-transform duration-300 hover:scale-105">
                          <AvatarImage src={profile.avatar || undefined} />
                          <AvatarFallback className="text-2xl">
                            {(profile.displayName || "?")[0]?.toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                      ) : (
                        <div className="flex h-24 w-24 items-center justify-center rounded-full bg-muted ring-4 ring-background shadow-xl">
                          <Lock className="h-6 w-6 text-muted-foreground" />
                        </div>
                      )}
                    </div>

                    <h1 className="mt-3 break-words text-2xl font-extrabold tracking-tight">
                      {profile.displayName || "Anonymous contributor"}
                    </h1>

                    {(v?.showRole && profile.role) ||
                    (profile.teams && profile.teams.length > 0) ? (
                      <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                        {v?.showRole && profile.role && (
                          <Badge variant="secondary">{roleLabel}</Badge>
                        )}
                        {profile.teams?.map((team) => (
                          <Link
                            key={team.id}
                            href={`/teams/${team.id}`}
                            className="inline-flex"
                          >
                            <Badge variant="outline" className="gap-1.5">
                              {team.logo ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={team.logo}
                                  alt=""
                                  className="h-3.5 w-3.5 rounded-sm object-cover"
                                />
                              ) : null}
                              {team.name}
                              <span className="text-[10px] text-muted-foreground">
                                {team.memberRole}
                              </span>
                            </Badge>
                          </Link>
                        ))}
                      </div>
                    ) : null}

                    {v?.showBadges && profile.badges ? (
                      <div className="mt-3 flex justify-center">
                        <BadgeIcons
                          completed={badgeCompleted}
                          badges={profile.badges}
                          role={profile.role}
                        />
                      </div>
                    ) : (
                      !v?.showBadges && (
                        <div className="mt-3 flex justify-center">
                          <PrivatePlaceholder label="Badges" />
                        </div>
                      )
                    )}

                    <div className="mt-4 space-y-2 text-left">
                      {v?.showMemberSince && profile.memberSince && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <CalendarDays className="h-4 w-4 shrink-0" />
                          Member since{" "}
                          {new Date(profile.memberSince).toLocaleDateString(
                            undefined,
                            { year: "numeric", month: "short" },
                          )}
                        </div>
                      )}

                      {v?.showGithub && profile.githubUsername && (
                        <a
                          href={`https://github.com/${profile.githubUsername}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 text-sm text-primary hover:underline"
                        >
                          <Github className="h-4 w-4 shrink-0" />
                          GitHub
                        </a>
                      )}

                      {v?.showDiscord && profile.discord && (
                        <a
                          href={`https://discord.com/users/${profile.discord.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 text-sm text-primary hover:underline"
                        >
                          <RxDiscordLogo className="h-4 w-4 shrink-0" />
                          <span className="truncate">
                            {profile.discord.globalName ||
                              profile.discord.username ||
                              "Discord"}
                          </span>
                        </a>
                      )}

                      {isAdminView && profile?.discord?.connectedAt && (
                        <p className="text-xs text-muted-foreground">
                          Discord linked{" "}
                          {new Date(
                            profile.discord.connectedAt,
                          ).toLocaleDateString(undefined, {
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                          })}
                        </p>
                      )}
                    </div>

                    <div className="mt-4 border-t border-border/60 pt-4 text-left">
                      <p className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                        <Wallet className="h-3.5 w-3.5" />
                        Address type
                      </p>
                      {v?.showAddressType ? (
                        <UaReceiverIcons
                          receivers={
                            receivers ?? {
                              ironwood: false,
                              sapling: false,
                              transparent: false,
                            }
                          }
                        />
                      ) : (
                        <PrivatePlaceholder label="Address type" />
                      )}
                      <p className="mt-2 text-[11px] text-muted-foreground">
                        Wallet addresses are never shown on public profiles.
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </aside>

              {/* ---------- content column ---------- */}
              <div className="min-w-0 space-y-6">
                <Card
                  className={`border-border/60 transition-all duration-500 ease-out ${
                    mounted
                      ? "translate-y-0 opacity-100"
                      : "translate-y-2 opacity-0"
                  }`}
                  style={{ transitionDelay: mounted ? "80ms" : "0ms" }}
                >
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <FileText className="h-4 w-4 text-muted-foreground" />
                      About
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {v?.showBio ? (
                      profile.bio ? (
                        <p className="whitespace-pre-wrap text-sm leading-relaxed">
                          {profile.bio}
                        </p>
                      ) : (
                        <p className="text-sm italic text-muted-foreground">
                          No bio yet.
                        </p>
                      )
                    ) : (
                      <PrivatePlaceholder label="Bio" />
                    )}
                  </CardContent>
                </Card>

                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Network activity
                  </h2>
                  <div className="inline-flex rounded-md border p-0.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={chain === "MAIN" ? "default" : "ghost"}
                      className="h-7 px-3 text-xs"
                      onClick={() => setChain("MAIN")}
                    >
                      Mainnet
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={chain === "TEST" ? "default" : "ghost"}
                      className="h-7 px-3 text-xs"
                      onClick={() => setChain("TEST")}
                    >
                      Testnet
                    </Button>
                  </div>
                </div>

                {/* KPI carousel */}
                <div
                  className="group/kpi relative"
                  onMouseEnter={() => setKpiPaused(true)}
                  onMouseLeave={() => setKpiPaused(false)}
                  onFocusCapture={() => setKpiPaused(true)}
                  onBlurCapture={() => setKpiPaused(false)}
                >
                  <Carousel
                    setApi={setKpiApi}
                    opts={{ align: "center", loop: true }}
                    className="w-full"
                  >
                    <CarouselContent className="-ml-3">
                      <CarouselItem className="basis-[85%] pl-3 sm:basis-2/3 lg:basis-1/2">
                        <Card className="h-full overflow-hidden border-border/60">
                          <StatTile
                            icon={Trophy}
                            label="Completed"
                            color="var(--chart-2)"
                            visible={v?.showCompleted}
                            mounted={mounted}
                            delay={0}
                            description="Bounties finished and paid out on this network."
                          >
                            <p
                              className="text-3xl font-extrabold tabular-nums"
                              style={{ color: "var(--chart-2)" }}
                            >
                              {completed}
                            </p>
                          </StatTile>
                        </Card>
                      </CarouselItem>
                      <CarouselItem className="basis-[85%] pl-3 sm:basis-2/3 lg:basis-1/2">
                        <Card className="h-full overflow-hidden border-border/60">
                          <StatTile
                            icon={Coins}
                            label="Earned"
                            color="var(--chart-5)"
                            visible={v?.showEarnings}
                            mounted={mounted}
                            delay={70}
                            description="Total ZEC received for finished work."
                          >
                            <p
                              className="text-3xl font-extrabold tabular-nums"
                              style={{ color: "var(--chart-5)" }}
                            >
                              {fmt(totalEarned)}{" "}
                              <span className="text-base font-semibold text-muted-foreground">
                                ZEC
                              </span>
                            </p>
                          </StatTile>
                        </Card>
                      </CarouselItem>
                      <CarouselItem className="basis-[85%] pl-3 sm:basis-2/3 lg:basis-1/2">
                        <Card className="h-full overflow-hidden border-border/60">
                          <StatTile
                            icon={Sparkles}
                            label="Created"
                            color="var(--chart-4)"
                            visible={v?.showCreated}
                            mounted={mounted}
                            delay={140}
                            description="Bounties this contributor has opened."
                          >
                            <p
                              className="text-3xl font-extrabold tabular-nums"
                              style={{ color: "var(--chart-4)" }}
                            >
                              {created}
                            </p>
                          </StatTile>
                        </Card>
                      </CarouselItem>
                      <CarouselItem className="basis-[85%] pl-3 sm:basis-2/3 lg:basis-1/2">
                        <Card className="h-full overflow-hidden border-border/60">
                          <StatTile
                            icon={TrendingUp}
                            label="Completion"
                            color="var(--chart-1)"
                            visible={v?.showCompletionRate}
                            mounted={mounted}
                            delay={210}
                            description="Share of assigned bounties they finished."
                          >
                            <p
                              className="text-3xl font-extrabold tabular-nums"
                              style={{ color: "var(--chart-1)" }}
                            >
                              {completionRate != null
                                ? `${Math.min(completionRate, 100)}%`
                                : "—"}
                            </p>
                            {completionRate != null && (
                              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                                <div
                                  className="h-full rounded-full transition-[width] duration-700 ease-out"
                                  style={{
                                    width: mounted
                                      ? `${Math.min(completionRate, 100)}%`
                                      : "0%",
                                    backgroundColor: "var(--chart-1)",
                                  }}
                                />
                              </div>
                            )}
                          </StatTile>
                        </Card>
                      </CarouselItem>
                    </CarouselContent>
                  </Carousel>

                  {/* arrows (desktop) */}
                  <button
                    type="button"
                    aria-label="Previous metric"
                    onClick={() => kpiApi?.scrollPrev()}
                    className="absolute left-1 top-1/2 hidden h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-border/60 bg-card/80 text-muted-foreground opacity-0 shadow-sm backdrop-blur transition-opacity hover:text-foreground group-hover/kpi:opacity-100 sm:flex"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next metric"
                    onClick={() => kpiApi?.scrollNext()}
                    className="absolute right-1 top-1/2 hidden h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-border/60 bg-card/80 text-muted-foreground opacity-0 shadow-sm backdrop-blur transition-opacity hover:text-foreground group-hover/kpi:opacity-100 sm:flex"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>

                  {/* dots */}
                  <div className="mt-3 flex items-center justify-center gap-1.5">
                    {kpiSnaps.map((_, i) => (
                      <button
                        key={i}
                        type="button"
                        aria-label={`Go to metric ${i + 1}`}
                        onClick={() => kpiApi?.scrollTo(i)}
                        className={`h-1.5 rounded-full transition-all duration-300 ${
                          i === kpiIndex
                            ? "w-5 bg-primary"
                            : "w-1.5 bg-muted-foreground/30 hover:bg-muted-foreground/50"
                        }`}
                      />
                    ))}
                  </div>
                </div>

                {isAdmin && (
                  <StaffViewCard
                    chain={chain === "TEST" ? "TEST" : "MAIN"}
                    loading={staffLoading}
                    error={staffError}
                    data={staffView}
                    onLoadMoreOpen={() => loadMoreStaff("open")}
                    onLoadMoreHistory={() => loadMoreStaff("history")}
                    taskAccess={
                      profile.role !== "ADMIN" && !isOwn
                        ? {
                            userId: profile.id,
                            name: profile.displayName || "This user",
                            fallbackBlocked:
                              (profile as any).canCreateTasks === false,
                          }
                        : undefined
                    }
                  />
                )}

                {/* contributions as a timeline */}
                <Card className="border-border/60">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Activity className="h-4 w-4 text-muted-foreground" />
                      Contributions
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    {v?.showRecentBounties ? (
                      <>
                        <div>
                          <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                            Recently completed
                          </p>
                          {recentCompleted.length > 0 ? (
                            <ol className="relative space-y-3 border-l border-border/60 pl-5">
                              {recentCompleted.map((b) => (
                                <li key={b.id} className="relative">
                                  <span
                                    className="absolute -left-[23px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-card"
                                    style={{ backgroundColor: "var(--chart-2)" }}
                                  />
                                  <div className="flex justify-between gap-3 text-sm">
                                    <span className="truncate">{b.title}</span>
                                    <span className="shrink-0 tabular-nums text-muted-foreground">
                                      {b.bountyAmount != null
                                        ? `${fmt(b.bountyAmount)} ZEC`
                                        : ""}
                                    </span>
                                  </div>
                                </li>
                              ))}
                            </ol>
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              No completed bounties yet.
                            </p>
                          )}
                        </div>
                        <div>
                          <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                            Recently created
                          </p>
                          {recentCreated.length > 0 ? (
                            <ol className="relative space-y-3 border-l border-border/60 pl-5">
                              {recentCreated.map((b) => (
                                <li key={b.id} className="relative">
                                  <span
                                    className="absolute -left-[23px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-card"
                                    style={{ backgroundColor: "var(--chart-4)" }}
                                  />
                                  <div className="flex justify-between gap-3 text-sm">
                                    <span className="truncate">{b.title}</span>
                                    <span className="shrink-0 text-xs text-muted-foreground">
                                      {b.status}
                                    </span>
                                  </div>
                                </li>
                              ))}
                            </ol>
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              No created bounties yet.
                            </p>
                          )}
                        </div>
                      </>
                    ) : (
                      <PrivatePlaceholder label="Recent activity" />
                    )}
                  </CardContent>
                </Card>

                {isOwn && (
                  <Card className="border-dashed">
                    <CardContent className="py-4 text-sm text-muted-foreground">
                      This is how others see your profile. Hidden fields show as
                      private.{" "}
                      <Link
                        href="/profile"
                        className="text-primary hover:underline"
                      >
                        Manage visibility
                      </Link>
                      .
                    </CardContent>
                  </Card>
                )}
                {isAdminView && (
                  <Card className="border-dashed">
                    <CardContent className="py-4 text-sm text-muted-foreground">
                      Admin view: fields this user has set to private are shown.
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
