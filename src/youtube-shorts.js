import { EmbedBuilder, PermissionFlagsBits } from "discord.js";

const API = "https://www.googleapis.com/youtube/v3";
async function youtubeGet(path, params) {
  const url = new URL(`${API}/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set("key", process.env.YOUTUBE_API_KEY);
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`YouTube API ${response.status}: ${(await response.text()).slice(0, 250)}`);
  return response.json();
}

export function createYoutubeShorts({ db, client, audit }) {
  let timer = null;
  let busy = false;
  let resolvedChannelId = process.env.YOUTUBE_CHANNEL_ID || "";

  async function getChannelId() {
    if (resolvedChannelId) return resolvedChannelId;
    const handle = process.env.YOUTUBE_CHANNEL_HANDLE || "@Aev0rnJP";
    const data = await youtubeGet("channels", { part: "id,contentDetails", forHandle: handle });
    const channel = data.items?.[0];
    if (!channel?.id) throw new Error(`YouTubeチャンネルが見つかりません: ${handle}`);
    resolvedChannelId = channel.id;
    return resolvedChannelId;
  }

  async function poll() {
    if (busy || !process.env.YOUTUBE_API_KEY) return;
    busy = true;
    try {
      const channelId = await getChannelId();
      const channel = await youtubeGet("channels", { part: "contentDetails", id: channelId });
      const uploadsId = channel.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
      if (!uploadsId) throw new Error("YouTube uploads playlist not found");
      const feed = await youtubeGet("playlistItems", {
        part: "snippet,contentDetails", playlistId: uploadsId, maxResults: "10"
      });
      const items = (feed.items ?? []).slice().reverse();
      const { data: guilds, error } = await db.from("aev_discord_guild_settings")
        .select("guild_id,shorts_channel_id,youtube_channel_id,setup_completed,shorts_enabled_at")
        .not("shorts_channel_id", "is", null).eq("setup_completed", true);
      if (error) throw error;
      for (const item of items) {
        const videoId = item.contentDetails?.videoId;
        const snippet = item.snippet;
        if (!videoId || !snippet) continue;
        // YouTube Data API has no reliable public Shorts boolean. Use an explicit #Shorts marker to avoid
        // mislabeling ordinary short-form uploads as Shorts.
        const marker = `${snippet.title ?? ""} ${snippet.description ?? ""}`;
        if (!/(^|\s)#shorts\b/i.test(marker)) continue;
        const videoUrl = `https://www.youtube.com/shorts/${videoId}`;
        for (const guildRow of guilds ?? []) {
          if (guildRow.shorts_enabled_at && snippet.publishedAt && new Date(snippet.publishedAt) <= new Date(guildRow.shorts_enabled_at)) continue;
          if (guildRow.youtube_channel_id && guildRow.youtube_channel_id !== channelId) continue;
          const { data: exists, error: existsError } = await db.from("aev_discord_youtube_posts")
            .select("id").eq("guild_id", guildRow.guild_id).eq("video_id", videoId).maybeSingle();
          if (existsError) throw existsError;
          if (exists) continue;
          const guild = client.guilds.cache.get(guildRow.guild_id);
          const channelTarget = guild?.channels.cache.get(guildRow.shorts_channel_id);
          if (!channelTarget?.isTextBased()) continue;
          const embed = new EmbedBuilder().setColor(0xff0033).setTitle("YouTube Shorts 新着")
            .setDescription(`**${snippet.title || "新しいShorts"}**\n[YouTube Shortsを見る](${videoUrl})`)
            .setURL(videoUrl).setThumbnail(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`)
            .addFields({ name: "投稿チャンネル", value: process.env.YOUTUBE_CHANNEL_HANDLE || "@Aev0rnJP" })
            .setTimestamp(snippet.publishedAt ? new Date(snippet.publishedAt) : new Date());
          await channelTarget.send({ embeds: [embed], allowedMentions: { parse: [] } });
          const { error: insertError } = await db.from("aev_discord_youtube_posts").insert({
            guild_id: guildRow.guild_id, video_id: videoId, title: snippet.title ?? "",
            video_url: videoUrl, published_at: snippet.publishedAt ?? null
          });
          if (insertError && insertError.code !== "23505") throw insertError;
          await audit(guildRow.guild_id, client.user.id, "youtube_shorts_posted", null, { video_id: videoId, video_url: videoUrl });
        }
      }
    } catch (error) {
      console.error("YouTube Shorts poll failed:", error.message);
    } finally {
      busy = false;
    }
  }

  function start() {
    if (!process.env.YOUTUBE_API_KEY) {
      console.log("YouTube Shorts integration disabled: YOUTUBE_API_KEY is not configured.");
      return;
    }
    if (timer) clearInterval(timer);
    poll();
    timer = setInterval(poll, 180000);
    timer.unref?.();
  }
  return { start, poll };
}
