// PATH: telegram-bot/src/handlers/admin/storeHandlers.js
const { InlineKeyboard } = require('grammy');
const { api } = require('../../services/telegram');
const settingsRepo = require('../../db/settings');
const logsRepo = require('../../db/logs');
const store = require('../../db/store');
const session = require('../../utils/session');
const logger = require('../../utils/logger');
const { isAdmin, isSuperAdmin, hasPermission } = require('../../services/permissions');
const { PERMISSIONS } = require('../../config/constants');

const DEFAULT_BTN = '🛒 Content Store';
const ICON = { pending: '⏳', approved: '✅', rejected: '❌' };

const SET_FIELDS = {
  btn: { key: 'store_button_text', label: 'Content Store button name', hint: 'Send the new button name:' },
  upi: { key: 'store_upi_id', label: 'UPI ID', hint: 'Send the UPI ID:' },
  qr: { key: 'store_qr_image', label: 'Payment QR image', photo: true, hint: 'Send the QR code as a photo:' },
  ins: { key: 'store_payment_instructions', label: 'Payment instructions', hint: 'Send the payment instructions text:' },
  grp: { key: 'store_admin_group_id', label: 'Admin payment group', hint: 'Add this bot to the admin group, then send the group chat ID (e.g. -1001234567890):' },
};

const ITEM_FIELDS = [
  { k: 'name', label: 'Name', hint: 'Send the item name:' },
  { k: 'price', label: 'Price', hint: 'Send the price in ₹ (numbers only, e.g. 199):' },
  { k: 'image', label: 'Image', photo: true, hint: 'Send the item image (photo):' },
  { k: 'description', label: 'Description', hint: 'Send the full description:' },
  { k: 'access_message', label: 'Access message', hint: 'Send the ONE access message buyers get after approval (description / method / private group & material links):' },
];

const trunc = (s, n) => (!s ? '(empty)' : s.length > n ? s.slice(0, n - 1) + '…' : s);

async function permitted(uid) {
  return isSuperAdmin(uid) || (await hasPermission(uid, PERMISSIONS.MANAGE_SETTINGS));
}

async function show(ctx, text, kb) {
  if (ctx.callbackQuery) {
    try { await ctx.editMessageText(text, { reply_markup: kb }); return; } catch { /* fall through */ }
  }
  await ctx.reply(text, { reply_markup: kb });
}

// ---- Menus ----

async function menu(ctx) {
  const s = await settingsRepo.getAllSettings();
  const text = `🛒 CONTENT STORE\n\n• Button name: ${s.store_button_text || DEFAULT_BTN}\n• UPI ID: ${s.store_upi_id || '❌ not set'}\n• QR image: ${s.store_qr_image ? '✅ set' : '❌ not set'}\n• Instructions: ${s.store_payment_instructions ? '✅ set' : '❌ not set'}\n• Admin group: ${s.store_admin_group_id || '❌ not set'}`;
  const kb = new InlineKeyboard()
    .text('📦 Content Items', 'ast:items').row()
    .text('🧾 Payment Requests', 'ast:pay').row()
    .text('✏️ Button Name', 'ast:set:btn').text('✏️ UPI ID', 'ast:set:upi').row()
    .text('✏️ QR Code', 'ast:set:qr').text('✏️ Instructions', 'ast:set:ins').row()
    .text('✏️ Admin Group', 'ast:set:grp').row()
    .text('⬅️ Back to Panel', 'admin:panel');
  await show(ctx, text, kb);
}

async function itemsMenu(ctx) {
  const items = await store.listItems(false);
  const kb = new InlineKeyboard();
  for (const it of items) kb.text(`${it.is_active ? '🟢' : '⚪'} ${trunc(it.name, 28)} — ₹${Number(it.price)}`, `ast:i:${it.id}`).row();
  kb.text('➕ Add Item', 'ast:add').row().text('⬅️ Back', 'admin:store');
  await show(ctx, `📦 Content Items (${items.length})\n🟢 visible  ⚪ hidden`, kb);
}

async function itemDetail(ctx, id) {
  const it = await store.getItem(id);
  if (!it) return ctx.reply('Item not found.');
  const text = `🛍 ${it.name}\n💰 ₹${Number(it.price)}\nStatus: ${it.is_active ? '🟢 Visible' : '⚪ Hidden'}\nImage: ${it.image ? '✅' : '❌'}\nDescription: ${trunc(it.description, 80)}\nAccess message: ${it.access_message ? '✅ set' : '❌ not set'}`;
  const kb = new InlineKeyboard();
  ITEM_FIELDS.forEach((f, i) => { kb.text(`✏️ ${f.label}`, `ast:e:${f.k}:${id}`); if (i % 2) kb.row(); });
  kb.row().text(it.is_active ? '🙈 Hide Item' : '👁 Show Item', `ast:t:${id}`).row().text('⬅️ Back', 'ast:items');
  await show(ctx, text, kb);
}

async function paymentsMenu(ctx) {
  const rows = await store.listPayments(15);
  const kb = new InlineKeyboard();
  for (const r of rows) kb.text(`${ICON[r.status] || ''} ${r.request_id} · ₹${Number(r.amount)}`, `ast:p:${r.request_id}`).row();
  kb.text('⬅️ Back', 'admin:store');
  await show(ctx, rows.length ? '🧾 Payment Requests (latest 15):' : '🧾 No payment requests yet.', kb);
}

// ---- Payment card (used for admin group + panel) ----

function cardText(p, item) {
  return `🧾 Payment Request\nID: ${p.request_id}\nItem: ${item?.name || p.item_id}\nAmount: ₹${Number(p.amount)}\nUTR: ${p.utr || '-'}\nUser: ${p.user_label || '-'}\nUser ID: ${p.user_id}\nStatus: ${p.status.toUpperCase()}`;
}

function sendCard(chatId, p, item) {
  const opts = { caption: cardText(p, item) };
  if (p.status === 'pending') {
    opts.reply_markup = new InlineKeyboard()
      .text('✅ Approve', `stp:a:${p.request_id}`)
      .text('❌ Reject', `stp:r:${p.request_id}`);
  }
  return api.sendPhoto(chatId, p.screenshot_file_id, opts);
}

async function decide(ctx, action, rid) {
  if (!(await isAdmin(ctx.from.id))) {
    return ctx.answerCallbackQuery({ text: 'Only bot admins can do this.', show_alert: true });
  }
  const status = action === 'a' ? 'approved' : 'rejected';
  const { row } = await store.updatePayment(
    rid, { status, decided_by: ctx.from.id, decided_at: new Date().toISOString() }, 'pending'
  );
  if (!row) {
    const cur = await store.getPayment(rid);
    return ctx.answerCallbackQuery({ text: `Already ${cur?.status || 'processed'}.`, show_alert: true });
  }
  const item = await store.getItem(row.item_id);
  const by = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name;
  try { await ctx.editMessageCaption({ caption: `${cardText(row, item)}\nDecision by: ${by}` }); } catch { /* ignore */ }

  try {
    if (status === 'approved') {
      await api.sendMessage(
        row.user_id,
        `✅ Payment approved!\n\nRequest ID: ${rid}\nItem: ${item?.name}\n\nTap the button below to access your content.`,
        { reply_markup: new InlineKeyboard().text('🔓 Check / Access', `store_access:${row.item_id}`) }
      );
    } else {
      await api.sendMessage(
        row.user_id,
        `❌ Your payment request ${rid} for ${item?.name} was rejected.\nIf this is a mistake, contact admin or submit a new request.`
      );
    }
  } catch (err) {
    logger.warn('Store: could not notify user:', err.message);
  }
  logsRepo.logAction({ adminId: ctx.from.id, action: `store_payment_${status}`, target: rid, details: {} })
    .catch(() => {});
  await ctx.answerCallbackQuery(status === 'approved' ? '✅ Approved' : '❌ Rejected');
}

// ---- Callback router (admin:store, ast:*) ----

async function route(ctx) {
  const uid = ctx.from.id;
  if (!(await permitted(uid))) {
    return ctx.answerCallbackQuery({ text: 'Not permitted: manage_settings', show_alert: true });
  }
  await ctx.answerCallbackQuery();
  const p = ctx.callbackQuery.data.split(':');
  const sub = p[0] === 'admin' ? 'menu' : p[1];

  if (sub === 'menu') return menu(ctx);
  if (sub === 'items') return itemsMenu(ctx);
  if (sub === 'pay') return paymentsMenu(ctx);
  if (sub === 'i') return itemDetail(ctx, p[2]);
  if (sub === 't') {
    const it = await store.getItem(p[2]);
    if (it) await store.updateItem(it.id, { is_active: !it.is_active });
    return itemDetail(ctx, p[2]);
  }
  if (sub === 'p') {
    const pay = await store.getPayment(p[2]);
    if (!pay || !pay.screenshot_file_id) return ctx.reply('Request not found.');
    return sendCard(ctx.chat.id, pay, await store.getItem(pay.item_id));
  }
  if (sub === 'set') {
    const f = SET_FIELDS[p[2]];
    if (!f) return;
    session.set(uid, { flow: 'store_set', f: p[2] });
    return ctx.reply(`✏️ ${f.label}\n\n${f.hint}\n\n/cancel to abort`);
  }
  if (sub === 'add') {
    session.set(uid, { flow: 'store_add', step: 0, data: {} });
    return ctx.reply(`➕ New item — step 1/${ITEM_FIELDS.length}\n\n${ITEM_FIELDS[0].hint}\n\n/cancel to abort`);
  }
  if (sub === 'e') {
    const f = ITEM_FIELDS.find((x) => x.k === p[2]);
    if (!f) return;
    session.set(uid, { flow: 'store_edit', id: p[3], k: f.k });
    return ctx.reply(`✏️ Edit ${f.label}\n\n${f.hint}\n\n/cancel to abort`);
  }
}

// ---- Text / photo input for admin flows ----

function parse(f, photo, text) {
  if (f.photo) return photo ? { ok: true, value: photo } : { ok: false, err: '⚠️ Please send a photo.' };
  if (!text) return { ok: false, err: '⚠️ Please send text.' };
  if (f.k === 'name' && text.length > 100) return { ok: false, err: '⚠️ Name too long (max 100).' };
  if (f.k === 'price') {
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(text) || Number(text) <= 0) return { ok: false, err: '⚠️ Send a valid price, e.g. 199' };
    return { ok: true, value: text };
  }
  if (f.k === 'description' && text.length > 3000) return { ok: false, err: '⚠️ Description too long (max 3000).' };
  if (f.k === 'access_message' && text.length > 4000) return { ok: false, err: '⚠️ Access message too long (max 4000).' };
  return { ok: true, value: text };
}

async function handleInput(ctx) {
  const uid = ctx.from.id;
  const s = session.get(uid);
  if (!s?.flow || !s.flow.startsWith('store_')) return false;
  const text = ctx.message.text?.trim();
  if (text && text.startsWith('/')) return false;
  if (!(await permitted(uid))) { session.clear(uid); return false; }
  const photo = ctx.message.photo?.[ctx.message.photo.length - 1]?.file_id;

  if (s.flow === 'store_set') {
    const f = SET_FIELDS[s.f];
    const r = parse(f, photo, text);
    if (!r.ok) { await ctx.reply(r.err); return true; }
    if (s.f === 'grp') {
      if (!/^-?\d+$/.test(r.value)) { await ctx.reply('⚠️ Send the numeric chat ID, e.g. -1001234567890'); return true; }
      try { await api.getChat(r.value); } catch {
        await ctx.reply('⚠️ Bot cannot access that chat. Add the bot to the group first, then send the ID again.');
        return true;
      }
    }
    await settingsRepo.setSetting(f.key, r.value, uid);
    session.clear(uid);
    await ctx.reply(`✅ ${f.label} updated.`);
    await menu(ctx);
    return true;
  }

  if (s.flow === 'store_add') {
    const f = ITEM_FIELDS[s.step];
    const r = parse(f, photo, text);
    if (!r.ok) { await ctx.reply(r.err); return true; }
    const data = { ...s.data, [f.k]: r.value };
    if (s.step + 1 < ITEM_FIELDS.length) {
      session.set(uid, { flow: 'store_add', step: s.step + 1, data });
      await ctx.reply(`Step ${s.step + 2}/${ITEM_FIELDS.length}\n\n${ITEM_FIELDS[s.step + 1].hint}`);
      return true;
    }
    session.clear(uid);
    await store.createItem(data);
    await ctx.reply('✅ Item added.');
    await itemsMenu(ctx);
    return true;
  }

  if (s.flow === 'store_edit') {
    const f = ITEM_FIELDS.find((x) => x.k === s.k);
    const r = parse(f, photo, text);
    if (!r.ok) { await ctx.reply(r.err); return true; }
    await store.updateItem(s.id, { [f.k]: r.value });
    session.clear(uid);
    await ctx.reply(`✅ ${f.label} updated.`);
    await itemDetail(ctx, s.id);
    return true;
  }
  return false;
}

module.exports = { route, decide, sendCard, handleInput };
