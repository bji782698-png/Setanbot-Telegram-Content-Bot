// PATH: telegram-bot/src/handlers/user/userHandlers.js
const forceJoinService = require('../../services/forceJoin');
const settingsRepo = require('../../db/settings');
const usersRepo = require('../../db/users');
const contentRepo = require('../../db/content');
const foldersRepo = require('../../db/folders');
const referralsRepo = require('../../db/referrals');
const logger = require('../../utils/logger');
const { botUsername } = require('../../config/env');

async function handleStart(ctx) {
  const uid = ctx.from.id;
  const text = ctx.msg?.text || '';
  const referralMatch = text.match(/ref_(\d+)/);
  const referrerId = referralMatch ? Number(referralMatch[1]) : null;

  // Create or touch user
  await usersRepo.upsertUser(uid, referrerId);

  const settings = await settingsRepo.getAllSettings();
  let message = settings.start_message || 'Welcome to our content library!';
  const link = botUsername ? `\n\nYour referral link:\nhttps://t.me/${botUsername}?start=ref_${uid}` : '';
  message += link;

  const { InlineKeyboard } = require('grammy');
  const kb = new InlineKeyboard().text('✅ Check Join', 'check_join');

  try {
    if (settings.demo_image && settings.demo_image.trim()) {
      await ctx.replyWithPhoto(settings.demo_image, { caption: message, parse_mode: 'HTML', reply_markup: kb });
    } else {
      await ctx.reply(message, { parse_mode: 'HTML', reply_markup: kb });
    }
  } catch (err) {
    logger.warn('Demo image failed, sending text:', err.message);
    await ctx.reply(message, { parse_mode: 'HTML', reply_markup: kb });
  }
}

async function handleCheckJoin(ctx) {
  const uid = ctx.from.id;
  const { allJoined, missing, channels } = await forceJoinService.checkAllChannels(uid, { fresh: true });

  if (allJoined) {
    referralsRepo.markReferralValid(uid).catch((err) => logger.warn('markReferralValid failed:', err.message));
    const settings = await settingsRepo.getAllSettings();
    const { InlineKeyboard } = require('grammy');
    const kb = new InlineKeyboard();

    let needsVerification = false;
    if (settings.human_verify_enabled === 'true') {
      const user = await usersRepo.getUser(uid);
      needsVerification = !user?.human_verified;
    }

    // Always show both buttons if verification is needed
    if (needsVerification) {
      kb.text(settings.human_verify_button_text || '🔐 Verify', 'start_human_verify').row();
      kb.text(settings.videos_button_text, 'see_videos');
    } else {
      kb.text(settings.videos_button_text, 'see_videos');
    }

    const requestVerified = channels.some((channel) => channel.requires_approval);
    await ctx.answerCallbackQuery('✅ Verified!');
    await ctx.editMessageText(
      requestVerified
        ? '✅ Join request received and verified! You can now access our content library.'
        : '✅ Membership verified! You can now access our content library.',
      { reply_markup: kb }
    );
  } else {
    const { getChannelUrl } = require('../../services/forceJoin');
    const names = missing.map((ch) => {
      const name = ch.button_name || 'Channel';
      const url = getChannelUrl(ch);
      return url ? `${name} (${url})` : name;
    }).join('\n');
    await ctx.answerCallbackQuery({
      text: `❌ You haven't joined ${missing.length} channel(s) yet:\n\n${names}\n\nPlease join all channels and try again.`,
      show_alert: true,
    });
  }
}

async function handleStartVerification(ctx) {
  const uid = ctx.from.id;
  const { allJoined, channels } = await forceJoinService.checkAllChannels(uid);

  if (channels.length > 0 && !allJoined) {
    return ctx.answerCallbackQuery({
      text: '❌ Please join all required channels first, then click Check Join.',
      show_alert: true,
    });
  }

  await ctx.answerCallbackQuery();
  const humanVerify = require('./humanVerification');
  return humanVerify.startHumanVerification(ctx);
}

async function handleSeeVideos(ctx) {
  const uid = ctx.from.id;
  const settings = await settingsRepo.getAllSettings();
  
  // Check force join first
  const { allJoined, channels } = await forceJoinService.checkAllChannels(uid);

  if (channels.length > 0 && !allJoined) {
    return ctx.answerCallbackQuery({
      text: '❌ Please join all required channels first, then click Check Join.',
      show_alert: true,
    });
  }

  // Check human verification second
  if (settings.human_verify_enabled === 'true') {
    const user = await usersRepo.getUser(uid);
    if (!user?.human_verified) {
      return ctx.answerCallbackQuery({
        text: '⚠️ Please complete human verification first.',
        show_alert: true,
      });
    }
  }

  referralsRepo.markReferralValid(uid).catch((err) => logger.warn('markReferralValid failed:', err.message));
  usersRepo.touchActivity(uid).catch(() => {});
  await showFolderView(ctx, null);
  await ctx.answerCallbackQuery();
}

// Show a folder view (list of sub-folders + content). parentId null = root.
async function showFolderView(ctx, parentId) {
  let breadcrumb = [];
  if (parentId) {
    breadcrumb = await foldersRepo.getFolderPath(parentId);
  }

  const kb = await folderKeyboard(parentId, breadcrumb);

  let title;
  if (breadcrumb.length === 0) {
    title = '📚 Content Library\n\nSelect a category:';
  } else {
    const names = breadcrumb.map((f) => f.name).join(' › ');
    title = `📁 ${names}\n\nSelect an option:`;
  }

  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(title, { reply_markup: kb });
    } catch (err) {
      await ctx.reply(title, { reply_markup: kb });
    }
  } else {
    await ctx.reply(title, { reply_markup: kb });
  }
}

async function handleOpenFolder(ctx, folderId) {
  await showFolderView(ctx, folderId);
  await ctx.answerCallbackQuery();
}

async function handleViewContent(ctx, contentId) {
  const item = await contentRepo.getContent(contentId);
  if (!item || !item.is_active) {
    await ctx.answerCallbackQuery({ text: 'Content not available.', show_alert: true });
    return;
  }

  // Load settings and user
  const settings = await settingsRepo.getAllSettings();
  const uid = ctx.from.id;
  const user = await usersRepo.getUser(uid);

  // Render the content detail message
  const { getViewText, renderContentView } = require('../../utils/contentView');
  const text = getViewText(item, settings);
  const kb = await contentKeyboard(item, user, settings);

  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
    } catch (err) {
      await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
    }
  } else {
    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
  }

  await ctx.answerCallbackQuery();
}

async function handleUnlock(ctx, contentId) {
  const uid = ctx.from.id;
  const item = await contentRepo.getContent(contentId);

  if (!item) {
    await ctx.answerCallbackQuery({ text: 'Content not found.', show_alert: true });
    return;
  }

  if (item.unlock_type === 'free') {
    await usersRepo.addUnlockedContent(uid, contentId);
    await ctx.answerCallbackQuery({ text: '✅ Content unlocked!' });
    await handleViewContent(ctx, contentId);
  } else if (item.unlock_type === 'referral') {
    const settings = await settingsRepo.getAllSettings();
    const referralCount = await referralsRepo.getValidReferralCount(uid);

    if (referralCount >= item.referral_requirement) {
      await usersRepo.addUnlockedContent(uid, contentId);
      await ctx.answerCallbackQuery({ text: '✅ Content unlocked with referrals!' });
      await handleViewContent(ctx, contentId);
    } else {
      const needed = item.referral_requirement - referralCount;
      await ctx.answerCallbackQuery({
        text: `You need ${needed} more referral${needed > 1 ? 's' : ''} to unlock this.`,
        show_alert: true,
      });
    }
  }
}

async function contentKeyboard(item, user, settings) {
  const { InlineKeyboard } = require('grammy');
  const kb = new InlineKeyboard();

  const isUnlocked = await usersRepo.isContentUnlocked(user.telegram_id, item.id);

  if (!isUnlocked) {
    if (item.unlock_type === 'free') {
      kb.text('🔓 Unlock', `unlock:${item.id}`).row();
    } else if (item.unlock_type === 'referral') {
      kb.text('🔓 Unlock with Referrals', `unlock:${item.id}`).row();
    }
  }

  kb.text('📑 Details', `details:${item.id}`).row();
  kb.text('← Back', 'folder:null');

  return kb;
}

async function folderKeyboard(parentId, breadcrumb) {
  const { InlineKeyboard } = require('grammy');
  const kb = new InlineKeyboard();

  const folders = await foldersRepo.getFolderChildren(parentId);
  const content = await contentRepo.getRootContent(parentId);

  // Folders (2 per row)
  for (let i = 0; i < folders.length; i += 2) {
    const f1 = folders[i];
    kb.text(`📁 ${f1.name}`, `folder:${f1.id}`);
    if (folders[i + 1]) {
      kb.text(`📁 ${folders[i + 1].name}`, `folder:${folders[i + 1].id}`);
    }
    kb.row();
  }

  // Content (1 per row)
  for (const item of content) {
    kb.text(`📄 ${item.title}`, `content:${item.id}`).row();
  }

  // Back button
  if (parentId) {
    kb.text('🔙 Back', 'folder:null');
  }

  return kb;
}

module.exports = {
  handleStart,
  handleCheckJoin,
  handleStartVerification,
  handleSeeVideos,
  showFolderView,
  handleOpenFolder,
  handleViewContent,
  handleUnlock,
};
