const supabase = require('./supabase');

// Record that a user sent a join request to a chat
async function recordRequest(userId, chatId, channelRecordId) {
  const { error } = await supabase
    .from('join_requests')
    .upsert(
      { user_id: userId, chat_id: chatId, channel_record_id: channelRecordId || null },
      { onConflict: 'user_id,chat_id' }
    );
  if (error) throw error;
}

// Check if a user has a pending join request for a specific channel record
async function hasRequest(userId, channelRecordId) {
  const { data, error } = await supabase
    .from('join_requests')
    .select('id')
    .eq('user_id', userId)
    .eq('channel_record_id', channelRecordId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

// Remove a join request record (e.g., after user is approved or leaves)
async function removeRequest(userId, chatId) {
  const { error } = await supabase
    .from('join_requests')
    .delete()
    .eq('user_id', userId)
    .eq('chat_id', chatId);
  if (error) throw error;
}

module.exports = { recordRequest, hasRequest, removeRequest };
