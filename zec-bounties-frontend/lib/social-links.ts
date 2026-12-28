import { discordInviteUrl } from "@/lib/configENV";

export const socialLinks = {
  discord: {
    label: "ZecHub on Discord",
    href: discordInviteUrl,
  },
  x: {
    label: "ZecHub on X",
    href: "https://x.com/ZecHub",
  },
  github: {
    label: "ZecHub on GitHub",
    href: "https://github.com/ZecHub",
  },
  youtube: {
    label: "ZecHub on YouTube",
    href: null,
    // TODO: Add the verified ZecHub YouTube channel URL.
  },
  telegram: {
    label: "ZecHub on Telegram",
    href: null,
    // TODO: Add the verified ZecHub Telegram URL.
  },
} as const;
