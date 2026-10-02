// PATH: telegram-bot/src/db/store.js
const crypto = require('crypto');
const supabase = require('./supabase');

async function listItems(activeOnly = false) {
  let q = supabase.from('store_items').select('*').order('created_at', { ascending: true });
  if (activeOnly) q = q.eq('is_active', true);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

async function getItem(id) {
  const { data, error } = await supabase.from('store_items').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

async function createItem(fields) {
  const { data, error } = await supabase.from('store_items').insert(fields).select().single();
  if (error) throw error;
  return data;
}

async function updateItem(id, patch) {
  const { error } = await supabase.from('store_items').update(patch).eq('id', id);
  if (error) throw error;
}

function newRequestId() {
  return `PAY-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

// Unique request_id is enforced by the DB; retry on the (very unlikely) collision.
async function createPayment({ itemId, userId, amount }) {
  for (let i = 0; i < 5; i++) {
    const { data, error } = await supabase
      .from('store_payments')
      .insert({ request_id: newRequestId(), item_id: itemId, user_id: userId, amount })
      .select()
      .single();
    if (!error) return data;
    if (error.code !== '23505') throw error;
  }
  throw new Error('Could not generate a unique payment request id');
}

async function getOpenPayment(userId, itemId) {
  const { data, error } = await supabase
    .from('store_payments')
    .select('*')
    .eq('user_id', userId)
    .eq('item_id', itemId)
    .in('status', ['awaiting_proof', 'pending'])
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

async function hasApproved(userId, itemId) {
  const { data, error } = await supabase
    .from('store_payments')
    .select('id')
    .eq('user_id', userId)
    .eq('item_id', itemId)
    .eq('status', 'approved')
    .limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}

async function getPayment(requestId) {
  const { data, error } = await supabase.from('store_payments').select('*').eq('request_id', requestId).maybeSingle();
  if (error) throw error;
  return data;
}

// Atomic: only updates when current status matches `fromStatus` (if given).
async function updatePayment(requestId, patch, fromStatus = null) {
  let q = supabase.from('store_payments').update(patch).eq('request_id', requestId);
  if (fromStatus) q = q.eq('status', fromStatus);
  const { data, error } = await q.select().maybeSingle();
  return { row: data || null, error };
}

async function listPayments(limit = 15) {
  const { data, error } = await supabase
    .from('store_payments')
    .select('*')
    .neq('status', 'awaiting_proof')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data || [];
}

module.exports = {
  listItems, getItem, createItem, updateItem,
  createPayment, getOpenPayment, hasApproved, getPayment, updatePayment, listPayments,
};
