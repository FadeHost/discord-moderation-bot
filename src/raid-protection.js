
import {
  AuditLogEvent,
  Events,
  ChannelType
} from "discord.js";

const CONFIG = {
  logChannelId: process.env.LOG_CHANNEL_ID || "",

  whitelist: new Set(
    (process.env.WHITELIST_IDS || "")
      .split(",")
      .map(id => id.trim())
      .filter(Boolean)
  ),

  massPingLimit: 5,
  spamLimit: 7,
  spamWindow: 8000,
  duplicateLimit: 4,

  channelDeleteLimit: 3,
  channelDeleteWindow: 10000
};

const messageHistory = new Map();
const deletionHistory = new Map();
const punished = new Set();
const restoredChannels = new Set();

function isWhitelisted(id) {
  return CONFIG.whitelist.has(id);
}

async function sendLog(guild, content) {
  try {
    if (!CONFIG.logChannelId) {
      console.log("[AFL SECURITY LOG]", content);
      return;
    }

    const channel = await guild.channels.fetch(CONFIG.logChannelId);

    if (channel?.isTextBased()) {
      await channel.send({
        content,
        allowedMentions: { parse: [] }
      });
    }
  } catch (error) {
    console.error("[AFL LOG ERROR]", error.message);
  }
}

async function deleteOffendingMessages(messages) {
  const unique = new Map(messages.map(message => [message.id, message]));

  for (const message of unique.values()) {
    try {
      await message.delete();
    } catch (error) {
      console.error("[AFL DELETE ERROR]", error.message);
    }
  }
}

async function banUser(guild, user, reason, messages = []) {
  const key = `${guild.id}:${user.id}`;

  if (punished.has(key) || isWhitelisted(user.id)) return;

  punished.add(key);

  await deleteOffendingMessages(messages);

  let status = "FAILED";

  try {
    await guild.members.ban(user.id, {
      reason: `AFL Security: ${reason}`
    });

    status = "SUCCESS";
  } catch (error) {
    status = `FAILED: ${error.message}`;
  }

  await sendLog(guild, [
    "🚨 **AFL SECURITY — SECURITY ACTION**",
    `Username: ${user.username || user.tag || user.id}`,
    `DC.ID: ${user.id}`,
    `Reason: ${reason}`,
    `Ban Status: ${status}`
  ].join("\n"));

  setTimeout(() => punished.delete(key), 60000);
}

// AUTOMATIC CHANNEL RESTORATION
async function restoreDeletedChannel(channel) {
  if (restoredChannels.has(channel.id)) return;

  restoredChannels.add(channel.id);

  try {
    const guild = channel.guild;

    const options = {
      name: channel.name,
      type: channel.type,
      reason: "AFL Security: Automatic channel restoration",
      permissionOverwrites: channel.permissionOverwrites.cache.map(overwrite => ({
        id: overwrite.id,
        allow: overwrite.allow.bitfield.toString(),
        deny: overwrite.deny.bitfield.toString(),
        type: overwrite.type
      }))
    };

    if (
      channel.parentId &&
      guild.channels.cache.has(channel.parentId)
    ) {
      options.parent = channel.parentId;
    }

    if (channel.type === ChannelType.GuildText) {
      if (channel.topic !== null) options.topic = channel.topic;
      options.nsfw = channel.nsfw;
      options.rateLimitPerUser = channel.rateLimitPerUser;
    }

    if (
      channel.type === ChannelType.GuildVoice ||
      channel.type === ChannelType.GuildStageVoice
    ) {
      options.bitrate = channel.bitrate;
      options.userLimit = channel.userLimit;
    }

    if (channel.type === ChannelType.GuildCategory) {
      options.name = channel.name;
    }

    const restored = await guild.channels.create(options);

    await sendLog(
      guild,
      [
        "♻️ **CHANNEL AUTOMATICALLY RESTORED**",
        `Original Name: ${channel.name}`,
        `New Channel: ${restored}`,
        `New Channel ID: ${restored.id}`,
        "Messages: Not recoverable"
      ].join("\n")
    );

    console.log(`[AFL SECURITY] Restored #${channel.name}`);
  } catch (error) {
    console.error("[AFL RESTORE ERROR]", error.message);

    await sendLog(
      channel.guild,
      `❌ Could not restore #${channel.name}: ${error.message}`
    );
  } finally {
    setTimeout(() => restoredChannels.delete(channel.id), 60000);
  }
}

async function checkMessage(message) {
  if (!message.guild || message.author.bot) return;
  if (isWhitelisted(message.author.id)) return;

  if (
    message.mentions.everyone ||
    message.mentions.users.size >= CONFIG.massPingLimit
  ) {
    await banUser(
      message.guild,
      message.author,
      "Mass ping detected",
      [message]
    );
    return;
  }

  const key = `${message.guild.id}:${message.channel.id}:${message.author.id}`;
  const now = Date.now();

  if (!messageHistory.has(key)) {
    messageHistory.set(key, []);
  }

  const history = messageHistory.get(key);

  history.push({
    time: now,
    content: message.content,
    message
  });

  const recent = history.filter(
    item => now - item.time <= CONFIG.spamWindow
  );

  const duplicates = recent.filter(
    item => item.content &&
      item.content === message.content
  );

  messageHistory.set(key, recent);

  if (
    recent.length >= CONFIG.spamLimit ||
    duplicates.length >= CONFIG.duplicateLimit
  ) {
    await banUser(
      message.guild,
      message.author,
      "Chat spam detected",
      recent.map(item => item.message)
    );

    messageHistory.delete(key);
  }
}

async function findDeletionExecutor(guild, channelId) {
  try {
    const logs = await guild.fetchAuditLogs({
      type: AuditLogEvent.ChannelDelete,
      limit: 10
    });

    const entry = logs.entries.find(item =>
      item.target?.id === channelId &&
      Date.now() - item.createdTimestamp < 15000
    );

    return entry?.executor || null;
  } catch (error) {
    console.error("[AFL AUDIT ERROR]", error.message);
    return null;
  }
}

async function checkChannelDeletion(channel) {
  const guild = channel.guild;

  // Identify who deleted the channel.
  const executor = await findDeletionExecutor(guild, channel.id);

  // Restore the deleted channel.
  await restoreDeletedChannel(channel);

  if (!executor) {
    await sendLog(
      guild,
      `⚠️ Channel deleted: #${channel.name}\nExecutor: Unknown`
    );
    return;
  }

  await sendLog(
    guild,
    [
      "⚠️ **CHANNEL DELETION DETECTED**",
      `Channel: #${channel.name}`,
      `Executor: ${executor.username || executor.tag}`,
      `DC.ID: ${executor.id}`
    ].join("\n")
  );

  if (isWhitelisted(executor.id)) return;

  const key = `${guild.id}:${executor.id}`;
  const now = Date.now();

  const history = deletionHistory.get(key) || [];
  history.push(now);

  const recent = history.filter(
    time => now - time <= CONFIG.channelDeleteWindow
  );

  deletionHistory.set(key, recent);

  if (recent.length >= CONFIG.channelDeleteLimit) {
    await banUser(
      guild,
      executor,
      "Mass channel deletion detected"
    );
  }
}

export function installRaidProtection(client) {
  if (client.__raidProtectionInstalled) return;

  client.__raidProtectionInstalled = true;

  client.on(Events.MessageCreate, message => {
    checkMessage(message).catch(console.error);
  });

  client.on(Events.ChannelDelete, channel => {
    checkChannelDeletion(channel).catch(console.error);
  });

  console.log("[AFL SECURITY] Raid protection installed.");
}
