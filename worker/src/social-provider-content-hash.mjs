export async function hashSocialProviderContent(post, cryptoApi = globalThis.crypto) {
  if (!post || !["x", "facebook", "reddit", "discord"].includes(post.platform)
    || typeof post.text !== "string" || !Array.isArray(post.media)) {
    throw new Error("social_content_hash_input_invalid");
  }
  const canonical = JSON.stringify({
    platform: post.platform,
    title: post.title || null,
    subreddit: post.subreddit || null,
    text: post.text.trim(),
    media: post.media
  });
  const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
