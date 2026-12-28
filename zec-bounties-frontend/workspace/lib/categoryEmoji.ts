// Keys match both "Design and Videos" and slugs like "design-and-videos"
const CATEGORY_EMOJI: Record<string, string> = {
  writing: "✍️",
  "design-and-videos": "🎨",
  "web-development": "💻",
};

export function categoryEmoji(categoryId?: string) {
  const key = categoryId
    ?.toLowerCase()
    .replace(/[^a-z]+/g, "-")
    .replace(/^-|-$/g, "");
  return key ? CATEGORY_EMOJI[key] : undefined;
}
