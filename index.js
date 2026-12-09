
require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits,
  ChannelType
} = require("discord.js");

const fs = require("fs");

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

const DB_FILE = "./database.json";

let db = { warnings: {}, logs: {} };

if (fs.existsSync(DB_FILE)) {
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch {
    console.log("Database уншихад алдаа гарлаа.");
  }
}

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function makeEmbed(title, description, color = 0x2878FF) {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(`MODBOT | ${title}`)
    .setDescription(description)
    .setFooter({ text: "MODBOT • Moderation System" })
    .setTimestamp();
}

const commands = [
  new SlashCommandBuilder()
    .setName("ban")
    .setDescription("Хэрэглэгчийг серверээс бан хийх")
    .addUserOption(o => o.setName("user").setDescription("Хэрэглэгч").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Шалтгаан")),

  new SlashCommandBuilder()
    .setName("kick")
    .setDescription("Хэрэглэгчийг серверээс гаргах")
    .addUserOption(o => o.setName("user").setDescription("Хэрэглэгч").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Шалтгаан")),

  new SlashCommandBuilder()
    .setName("timeout")
    .setDescription("Хэрэглэгчид хугацаатай хязгаарлалт тавих")
    .addUserOption(o => o.setName("user").setDescription("Хэрэглэгч").setRequired(true))
    .addIntegerOption(o => o.setName("minutes").setDescription("Хугацаа минут").setRequired(true).setMinValue(1).setMaxValue(40320))
    .addStringOption(o => o.setName("reason").setDescription("Шалтгаан")),

  new SlashCommandBuilder()
    .setName("untimeout")
    .setDescription("Timeout цуцлах")
    .addUserOption(o => o.setName("user").setDescription("Хэрэглэгч").setRequired(true)),

  new SlashCommandBuilder()
    .setName("warn")
    .setDescription("Хэрэглэгчид сануулга өгөх")
    .addUserOption(o => o.setName("user").setDescription("Хэрэглэгч").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Шалтгаан").setRequired(true)),

  new SlashCommandBuilder()
    .setName("warnings")
    .setDescription("Хэрэглэгчийн сануулгын түүх харах")
    .addUserOption(o => o.setName("user").setDescription("Хэрэглэгч").setRequired(true)),

  new SlashCommandBuilder()
    .setName("clear")
    .setDescription("Мессеж устгах")
    .addIntegerOption(o => o.setName("amount").setDescription("Устгах мессежийн тоо (1-100)").setRequired(true).setMinValue(1).setMaxValue(100)),

  new SlashCommandBuilder()
    .setName("lock")
    .setDescription("Суваг түгжих"),

  new SlashCommandBuilder()
    .setName("unlock")
    .setDescription("Суваг нээх"),

  new SlashCommandBuilder()
    .setName("slowmode")
    .setDescription("Slowmode тохируулах")
    .addIntegerOption(o => o.setName("seconds").setDescription("Секунд (0-21600)").setRequired(true).setMinValue(0).setMaxValue(21600)),

  new SlashCommandBuilder()
    .setName("setlog")
    .setDescription("Moderation Log суваг тохируулах")
    .addChannelOption(o => o.setName("channel").setDescription("Log суваг").addChannelTypes(ChannelType.GuildText).setRequired(true))
].map(command => command.toJSON());

async function sendLog(guild, embed) {
  const channelId = db.logs[guild.id];
  if (!channelId) return;

  const channel = guild.channels.cache.get(channelId);
  if (channel) {
    await channel.send({ embeds: [embed] }).catch(() => {});
  }
}

function getWarnings(guildId, userId) {
  const key = `${guildId}:${userId}`;
  if (!db.warnings[key]) db.warnings[key] = [];
  return db.warnings[key];
}

client.once("ready", () => {
  console.log(`${client.user.tag} амжилттай аслаа!`);
});

client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const { commandName, guild, member } = interaction;

  const adminCommands = [
    "ban", "kick", "timeout", "untimeout",
    "warn", "clear", "lock", "unlock",
    "slowmode", "setlog"
  ];

  if (adminCommands.includes(commandName) &&
      !member.permissions.has(PermissionFlagsBits.Administrator) &&
      !member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
    return interaction.reply({
      embeds: [makeEmbed("Эрх хүрэхгүй", "Энэ командыг ашиглах эрх танд байхгүй.", 0xFF3333)],
      ephemeral: true
    });
  }

  try {
    if (commandName === "warn") {
      const user = interaction.options.getUser("user");
      const reason = interaction.options.getString("reason");

      if (user.id === interaction.user.id || user.bot) {
        return interaction.reply({ embeds: [makeEmbed("Алдаа", "Өөртөө эсвэл ботод Warn өгөх боломжгүй.", 0xFF3333)], ephemeral: true });
      }

      const warnings = getWarnings(guild.id, user.id);

      warnings.push({
        reason,
        moderator: interaction.user.id,
        date: new Date().toISOString()
      });

      const count = warnings.length;
      saveDB();

      let action = "Сануулга амжилттай өглөө.";
      let color = 0x2878FF;

      if (count === 10) {
        const target = await guild.members.fetch(user.id).catch(() => null);
        if (target) {
          await target.kick("MODBOT: 10 Warn авсан").catch(() => {});
        }
        action = "10 Warn хүрсэн тул Auto Kick хийгдлээ.";
        color = 0xFFA500;
      }

      if (count === 20) {
        await guild.members.ban(user.id, { reason: "MODBOT: 20 Warn авсан" }).catch(() => {});
        action = "20 Warn хүрсэн тул Permanent Ban хийгдлээ.";
        color = 0xFF3333;
      }

      const embed = makeEmbed("Сануулга өгөгдлөө",
        `**Хэрэглэгч:** ${user}\n**Шалтгаан:** ${reason}\n**Warn:** ${count}/20\n**Модератор:** ${interaction.user}\n\n**Үйлдэл:** ${action}`,
        color
      );

      await interaction.reply({ embeds: [embed] });
      await sendLog(guild, embed);
    }

    else if (commandName === "warnings") {
      const user = interaction.options.getUser("user");
      const warnings = getWarnings(guild.id, user.id);

      const description = warnings.length
        ? warnings.slice(-10).map((w, i) =>
            `**${warnings.length - Math.min(10, warnings.length) + i + 1}.** ${w.reason}\nМодератор: <@${w.moderator}>`
          ).join("\n\n")
        : "Энэ хэрэглэгчид Warn байхгүй.";

      await interaction.reply({
        embeds: [makeEmbed("Warn түүх", `**Хэрэглэгч:** ${user}\n**Нийт:** ${warnings.length}/20\n\n${description}`)],
        ephemeral: true
      });
    }

    else if (commandName === "ban") {
      const user = interaction.options.getUser("user");
      const reason = interaction.options.getString("reason") || "Шалтгаан заагаагүй";
      await guild.members.ban(user.id, { reason });
      const embed = makeEmbed("Ban", `**Хэрэглэгч:** ${user}\n**Шалтгаан:** ${reason}`, 0xFF3333);
      await interaction.reply({ embeds: [embed] });
      await sendLog(guild, embed);
    }

    else if (commandName === "kick") {
      const user = interaction.options.getUser("user");
      const reason = interaction.options.getString("reason") || "Шалтгаан заагаагүй";
      await guild.members.kick(user.id, reason);
      const embed = makeEmbed("Kick", `**Хэрэглэгч:** ${user}\n**Шалтгаан:** ${reason}`, 0xFFA500);
      await interaction.reply({ embeds: [embed] });
      await sendLog(guild, embed);
    }

    else if (commandName === "timeout") {
      const user = interaction.options.getUser("user");
      const minutes = interaction.options.getInteger("minutes");
      const reason = interaction.options.getString("reason") || "Шалтгаан заагаагүй";
      const target = await guild.members.fetch(user.id);
      await target.timeout(minutes * 60000, reason);
      const embed = makeEmbed("Timeout", `**Хэрэглэгч:** ${user}\n**Хугацаа:** ${minutes} минут\n**Шалтгаан:** ${reason}`);
      await interaction.reply({ embeds: [embed] });
      await sendLog(guild, embed);
    }

    else if (commandName === "untimeout") {
      const user = interaction.options.getUser("user");
      const target = await guild.members.fetch(user.id);
      await target.timeout(null);
      const embed = makeEmbed("Timeout цуцлагдлаа", `**Хэрэглэгч:** ${user}`);
      await interaction.reply({ embeds: [embed] });
      await sendLog(guild, embed);
    }

    else if (commandName === "clear") {
      const amount = interaction.options.getInteger("amount");
      const messages = await interaction.channel.bulkDelete(amount, true);
      await interaction.reply({
        embeds: [makeEmbed("Мессеж устгалаа", `${messages.size} мессеж устгагдлаа.`)],
        ephemeral: true
      });
    }

    else if (commandName === "lock" || commandName === "unlock") {
      const locked = commandName === "lock";
      await interaction.channel.permissionOverwrites.edit(guild.roles.everyone, {
        SendMessages: locked ? false : null
      });
      const embed = makeEmbed(locked ? "Суваг түгжигдлээ" : "Суваг нээгдлээ",
        `${interaction.channel} ${locked ? "түгжигдлээ." : "нээлттэй боллоо."}`);
      await interaction.reply({ embeds: [embed] });
      await sendLog(guild, embed);
    }

    else if (commandName === "slowmode") {
      const seconds = interaction.options.getInteger("seconds");
      await interaction.channel.setRateLimitPerUser(seconds);
      const embed = makeEmbed("Slowmode тохируулагдлаа", `Хугацаа: **${seconds} секунд**`);
      await interaction.reply({ embeds: [embed] });
      await sendLog(guild, embed);
    }

    else if (commandName === "setlog") {
      const channel = interaction.options.getChannel("channel");
      db.logs[guild.id] = channel.id;
      saveDB();
      await interaction.reply({
        embeds: [makeEmbed("Log суваг тохируулагдлаа", `Moderation Log: ${channel}`)]
      });
    }

  } catch (error) {
    console.error(error);
    const reply = {
      embeds: [makeEmbed("Алдаа гарлаа", "Үйлдлийг гүйцэтгэж чадсангүй. Bot-ийн эрх болон Role байрлалыг шалгана уу.", 0xFF3333)],
      ephemeral: true
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(reply).catch(() => {});
    } else {
      await interaction.reply(reply).catch(() => {});
    }
  }
});

async function start() {
  if (!process.env.BOT_TOKEN || !process.env.CLIENT_ID || !process.env.GUILD_ID) {
    throw new Error("BOT_TOKEN, CLIENT_ID, GUILD_ID тохиргоо дутуу байна.");
  }

  const rest = new REST({ version: "10" }).setToken(process.env.BOT_TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
    { body: commands }
  );

  await client.login(process.env.BOT_TOKEN);
}

start().catch(console.error);
