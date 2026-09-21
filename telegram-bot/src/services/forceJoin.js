const { api } = require('./telegram');
const forceJoinRepo = require('../db/forceJoin');
const joinRequestsRepo = require('../db/joinRequests');
const logger = require('../utils/logger');

// Check if a user is a member of a single channel
async function checkMembership(userId, channel) {
  const chatId = getVerificationChatId(channel);
  if (!chatId) {
    logger.warn(`Force-join: cannot verify channel "${channel.button_name}" — no channel_id, no username, and link is private. Set the numeric Channel ID in admin panel.`);
    return false;
  }

  try {
    const member = await api.getChatMember(chatId, userId);
    const status = member.status;
    logger.info(`Force-join check: user=${userId} channel="${channel.button_name}" chatId=${chatId} status=${status} is_member=${member.is_member}`);

    if (status === 'member' || status === 'administrator' || status === 'creator') return true;
    if (status === 'restricted' && member.is_member === true) return true;

    // A pending join request is not membership. The request must be approved
    // first; Telegram will then report member/restricted via getChatMember.
    if (channel.requires_approval) {
      const pending = await joinRequestsRepo.hasPendingRequest(userId, channel.id);
      logger.info(`Force-join: request channel, pending=${pending} for user=${userId} channel=${channel.id}`);
    }

    return false;
  } catch (err) {
    logger.error(`Force-join check failed: user=${userId} channel="${channel.button_name}" chatId=${chatId} error=${err.message}`);
    return false;
  }
}

// Telegram sends this update when an administrator approves or removes a
// requested member. Keep our request status in sync so Check Join can require
// actual approval instead of treating a pending request as verified.
async function recordChatMemberUpdate(chatId, member) {
  if (!member?.user?.id) return false;
  const status = member.status === 'member'
    || member.status === 'administrator'
    || member.status === 'creator'
    || (member.status === 'restricted' && member.is_member === true)
    ? 'approved'
    : member.status === 'kicked'
      ? 'declined'
      : 'left';
  await joinRequestsRepo.updateRequestStatus(member.user.id, chatId, status);
  logger.info(`Join request status updated: user=${member.user.id} chat=${chatId} status=${status}`);
  return true;
}

// Check all enabled channels. Returns { allJoined, missing }
async function checkAllChannels(userId) {
  const channels = await forceJoinRepo.listEnabledChannels();
  if (channels.length === 0) return { allJoined: true, missing: [] };

  const missing = [];
  for (const ch of channels) {
    const ok = await checkMembership(userId, ch);
    if (!ok) missing.push(ch);
  }
  return { allJoined: missing.length === 0, missing };
}

// Build the join URL for a channel — link takes priority, then username, then ID
function getChannelUrl(channel) {
  if (channel.channel_link) return channel.channel_link;
  if (channel.channel_username) return `https://t.me/${channel.channel_username}`;
  if (channel.channel_id) {
    return `https://t.me/c/${String(channel.channel_id).replace('-100', '')}`;
  }
  return null;
}

// Resolve a channel to a chat ID or @username that getChatMember can verify.
// Priority: numeric channel_id → @username → extract username from public link.
// Private invite links (t.me/+... or t.me/joinchat/...) cannot be verified
// without a numeric channel ID.
function getVerificationChatId(channel) {
  if (channel.channel_id) return channel.channel_id;
  if (channel.channel_username) return '@' + channel.channel_username;
  const match = String(channel.channel_link || '').match(/^https?:\/\/t\.me\/([A-Za-z0-9_]{4,})\/?$/);
  return match ? '@' + match[1] : null;
}

// Record a join request from the chat_join_request update
async function recordJoinRequest(chatId, userId) {
  try {
    const channels = await forceJoinRepo.listEnabledChannels();
    for (const ch of channels) {
      if (!ch.requires_approval) continue;
      let targetId = null;
      if (ch.channel_id) {
        targetId = ch.channel_id;
      } else if (ch.channel_username) {
        try {
          const chat = await api.getChat('@' + ch.channel_username);
          targetId = chat.id;
        } catch {
          continue;
        }
      }
      if (targetId && String(targetId) === String(chatId)) {
        await joinRequestsRepo.recordRequest(userId, chatId, ch.id);
        logger.info(`Join request recorded: user=${userId} chat=${chatId} channel="${ch.button_name}"`);
        return true;
      }
    }
    logger.warn(`Join request not matched: user=${userId} chat=${chatId} — no matching request channel found`);
    return false;
  } catch (err) {
    logger.error('Join request recording error:', err.message);
    return false;
  }
}

module.exports = {
  checkMembership,
  checkAllChannels,
  getChannelUrl,
  recordJoinRequest,
  recordChatMemberUpdate,
};
