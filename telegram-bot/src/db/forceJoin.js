const supabase = require('./supabase');

async function listChannels() {
  const { data, error } = await supabase
    .from('force_join_channels')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data;
}

async function listEnabledChannels() {
  const { data, error } = await supabase
    .from('force_join_channels')
    .select('*')
    .eq('is_enabled', true)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data;
}

async function addChannel({ channelId, channelUsername, channelLink, buttonName, requiresApproval }) {
  const { data, error } = await supabase
    .from('force_join_channels')
    .insert({
      channel_id: channelId || null,
      channel_username: channelUsername || null,
      channel_link: channelLink || null,
      button_name: buttonName || 'Join Channel',
      requires_approval: requiresApproval || false,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateChannel(id, patch) {
  const { data, error } = await supabase
    .from('force_join_channels')
    .update(patch)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteChannel(id) {
  const { error } = await supabase.from('force_join_channels').delete().eq('id', id);
  if (error) throw error;
}

async function countChannels() {
  const { count, error } = await supabase
    .from('force_join_channels')
    .select('*', { count: 'exact', head: true });
  if (error) throw error;
  return count;
}

module.exports = { listChannels, listEnabledChannels, addChannel, updateChannel, deleteChannel, countChannels };
