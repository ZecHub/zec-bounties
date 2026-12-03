export function profileHref(user: { id: string; nickname?: string | null }) {
  const slug = user.nickname?.trim();
  if (slug && /^[a-zA-Z0-9_-]+$/.test(slug)) {
    return `/users/${slug}`;
  }
  return `/users/${user.id}`;
}
