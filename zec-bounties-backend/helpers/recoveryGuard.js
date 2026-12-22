const DAY_MS = 24 * 60 * 60 * 1000;

function dailyLimit() {
  const n = Number(process.env.RECOVERY_DAILY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 5;
}

async function takeDailySlot(client, userId, limit = dailyLimit()) {
  const key = `rec:daily:${userId}`;
  const used = await client.incr(key);
  if (used === 1 || (await client.pTTL(key)) < 0) {
    await client.pExpire(key, DAY_MS);
  }
  if (used > limit) {
    const ttl = await client.pTTL(key);
    return { ok: false, retryAfterMs: ttl > 0 ? ttl : DAY_MS, limit };
  }
  return { ok: true, used, limit };
}

// Give a slot back when no code was produced (cooldown / locked).
async function releaseDailySlot(client, userId) {
  const key = `rec:daily:${userId}`;
  const left = await client.decr(key);
  if (left <= 0) await client.del(key);
}

module.exports = { takeDailySlot, releaseDailySlot, dailyLimit, DAY_MS };
