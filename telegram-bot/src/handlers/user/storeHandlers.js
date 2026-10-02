// PATH: telegram-bot/src/handlers/user/storeHandlers.js
const { InlineKeyboard } = require('grammy');
const { api } = require('../../services/telegram');
const settingsRepo = require('../../db/settings');
const store = require('../../db/store');
const forceJoinService = require('../../services/forceJoin');
const logger = require('../../utils/logger');

const DEFAULT_BTN = '🛒 Content Store';
const AWAIT_TTL_MS = 30 * 60 * 1000;
const awaiting = new Map(); // userId -> { rid, at }

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money = (n) => `₹${Number(n)}`;
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

async function gate(ctx) {
  const { allJoined, channels } = await forceJoinService.checkAllChannels(ctx.from.id);
  if (channels.length > 0 && !allJoined) {
    await ctx.answerCallbackQuery({
      text: '❌ Please join all required channels first, then click Check Join.',
      show_alert: true,
    });
    return false;
  }
  return true;
}

async function openStore(ctx) {
  if (!(await gate(ctx))) return;
  const [settings, items] = await Promise.all([settingsRepo.getAllSettings(), store.listItems(true)]);
  if (!items.length) {
    return ctx.answerCallbackQuery({ text: 'No items available yet.', show_alert: true });
  }
  const kb = new InlineKeyboard();
  for (const it of items) kb.text(`🛍 ${trunc(it.name, 30)} — ${money(it.price)}`, `store_item:${it.id}`).row();
  const text = `${settings.store_button_text || DEFAULT_BTN}\n\nSelect an item:`;
  if (ctx.callbackQuery?.message?.photo) {
    await ctx.deleteMessage().catch(() => {});
    await ctx.reply(text, { reply_markup: kb });
  } else {
    try { await ctx.editMessageText(text, { reply_markup: kb }); } catch { await ctx.reply(text, { reply_markup: kb }); }
  }
  await ctx.answerCallbackQuery();
}

async function showItem(ctx, id) {
  if (!(await gate(ctx))) return;
  const item = await store.getItem(id);
  const bought = item ? await store.hasApproved(ctx.from.id, id) : false;
  if (!item || (!item.is_active && !bought)) {
    return ctx.answerCallbackQuery({ text: 'Item not available.', show_alert: true });
  }
  const kb = new InlineKeyboard();
  if (bought) kb.text('🔓 Check / Access', `store_access:${id}`);
  else kb.text('💳 Buy Now', `store_buy:${id}`);
  kb.row().text('⬅️ Back', 'store_open');

  const caption = `🛍 ${item.name}\n\n${item.description || ''}\n\n💰 Price: ${money(item.price)}`;
  await ctx.answerCallbackQuery();
  await ctx.deleteMessage().catch(() => {});
  try {
    if (item.image && caption.length <= 1024) {
      await ctx.replyWithPhoto(item.image, { caption, reply_markup: kb });
    } else if (item.image) {
      await ctx.replyWithPhoto(item.image, { caption: `🛍 ${item.name}\n💰 Price: ${money(item.price)}` });
      await ctx.reply(caption, { reply_markup: kb });
    } else {
      await ctx.reply(caption, { reply_markup: kb });
    }
  } catch (err) {
    logger.warn('Store item send failed:', err.message);
    await ctx.reply(caption, { reply_markup: kb });
  }
}

async function buy(ctx, id) {
  if (!(await gate(ctx))) return;
  const item = await store.getItem(id);
  if (!item || !item.is_active) {
    return ctx.answerCallbackQuery({ text: 'Item not available.', show_alert: true });
  }
  const uid = ctx.from.id;
  if (await store.hasApproved(uid, id)) {
    return ctx.answerCallbackQuery({ text: 'You already own this item. Tap Check / Access.', show_alert: true });
  }
  const s = await settingsRepo.getAllSettings();
  if (!s.store_upi_id || !s.store_admin_group_id) {
    return ctx.answerCallbackQuery({ text: 'Payments are not available right now. Please contact admin.', show_alert: true });
  }
  let pay = await store.getOpenPayment(uid, id);
  if (pay?.status === 'pending') {
    return ctx.answerCallbackQuery({
      text: `⏳ Your payment ${pay.request_id} is already under review.`,
      show_alert: true,
    });
  }
  if (pay) {
    const r = await store.updatePayment(pay.request_id, { amount: item.price }, 'awaiting_proof');
    pay = r.row || pay;
  } else {
    pay = await store.createPayment({ itemId: id, userId: uid, amount: item.price });
  }
  awaiting.set(uid, { rid: pay.request_id, at: Date.now() });
  await ctx.answerCallbackQuery();

  if (s.store_qr_image) {
    await ctx.replyWithPhoto(s.store_qr_image, { caption: `📲 Scan to pay ${money(item.price)}` })
      .catch((e) => logger.warn('QR send failed:', e.message));
  }
  let text = `💳 <b>Payment for ${esc(item.name)}</b>\n\nAmount: <b>${money(item.price)}</b>\nUPI ID: <code>${esc(s.store_upi_id)}</code>\nRequest ID: <code>${pay.request_id}</code>`;
  if (s.store_payment_instructions) text += `\n\n${esc(s.store_payment_instructions)}`;
  text += `\n\n📸 After paying, send here:\n1) Payment screenshot (photo)\n2) UTR / Transaction ID (text)`;
  await ctx.reply(text, { parse_mode: 'HTML' });
}

async function access(ctx, id) {
  if (!(await store.hasApproved(ctx.from.id, id))) {
    return ctx.answerCallbackQuery({
      text: '❌ Payment not approved yet. Access unlocks after admin approval.',
      show_alert: true,
    });
  }
  const item = await store.getItem(id);
  await ctx.answerCallbackQuery();
  await ctx.reply(item?.access_message || '⚠️ Access details are not set yet. Please contact admin.');
}

// ---- Payment proof collection (screenshot + UTR, any order) ----

function currentRid(uid) {
  const a = awaiting.get(uid);
  if (!a) return null;
  if (Date.now() - a.at > AWAIT_TTL_MS) { awaiting.delete(uid); return null; }
  return a.rid;
}

async function loadAwaiting(uid) {
  const rid = currentRid(uid);
  if (!rid) return null;
  const pay = await store.getPayment(rid);
  if (!pay || pay.status !== 'awaiting_proof') { awaiting.delete(uid); return null; }
  return pay;
}

const validUtr = (t) => /^[A-Za-z0-9]{6,35}$/.test(t);

async function handlePhoto(ctx) {
  const pay = await loadAwaiting(ctx.from.id);
  if (!pay) return false;
  const patch = { screenshot_file_id: ctx.message.photo[ctx.message.photo.length - 1].file_id };
  const cap = (ctx.message.caption || '').trim();
  if (cap && validUtr(cap)) patch.utr = cap.toUpperCase();
  const { row } = await store.updatePayment(pay.request_id, patch, 'awaiting_proof');
  return proceed(ctx, row || { ...pay, ...patch });
}

async function handleText(ctx) {
  const text = (ctx.message.text || '').trim();
  if (text.startsWith('/')) return false;
  const pay = await loadAwaiting(ctx.from.id);
  if (!pay) return false;
  if (!validUtr(text)) {
    await ctx.reply('⚠️ Please send a valid UTR / Transaction ID (6–35 letters/numbers) or your payment screenshot.');
    return true;
  }
  const { row } = await store.updatePayment(pay.request_id, { utr: text.toUpperCase() }, 'awaiting_proof');
  return proceed(ctx, row || { ...pay, utr: text.toUpperCase() });
}

async function proceed(ctx, pay) {
  if (!pay.screenshot_file_id) {
    await ctx.reply('✅ UTR saved. Now send the payment screenshot (photo).');
    return true;
  }
  if (!pay.utr) {
    await ctx.reply('✅ Screenshot received. Now send your UTR / Transaction ID as text.');
    return true;
  }
  return submit(ctx, pay);
}

async function submit(ctx, pay) {
  const uid = ctx.from.id;
  const s = await settingsRepo.getAllSettings();
  const label = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') +
    (ctx.from.username ? ` (@${ctx.from.username})` : '');

  const { row, error } = await store.updatePayment(pay.request_id, { status: 'pending', user_label: label }, 'awaiting_proof');
  if (error?.code === '23505') {
    await store.updatePayment(pay.request_id, { utr: null }, 'awaiting_proof');
    await ctx.reply('⚠️ This UTR was already submitted. Please send the correct UTR / Transaction ID.');
    return true;
  }
  if (error || !row) {
    await ctx.reply('⚠️ Something went wrong. Please try again.');
    return true;
  }
  try {
    const item = await store.getItem(row.item_id);
    const { sendCard } = require('../admin/storeHandlers');
    const msg = await sendCard(s.store_admin_group_id, row, item);
    await store.updatePayment(row.request_id, { admin_chat_id: msg.chat.id, admin_message_id: msg.message_id });
  } catch (err) {
    logger.error('Store: sending to admin group failed:', err.message);
    await store.updatePayment(row.request_id, { status: 'awaiting_proof' }, 'pending');
    await ctx.reply('⚠️ Could not send your request to admin. Please try again later.');
    return true;
  }
  awaiting.delete(uid);
  await ctx.reply(`✅ Payment request submitted!\nRequest ID: ${row.request_id}\n\nYou will be notified once admin reviews it.`);
  return true;
}

module.exports = { openStore, showItem, buy, access, handlePhoto, handleText };
