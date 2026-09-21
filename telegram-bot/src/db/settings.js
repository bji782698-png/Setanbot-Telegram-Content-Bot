const supabase = require('./supabase');

const DEFAULTS = {
  welcome_text: '👋 Welcome to our content channel!\n\nTo access our exclusive videos, please join our required channels first.',
  demo_image: '',
  instructions_text: '👇 Follow these steps:\n1. Join all required channels\n2. Click "✅ Check Join"\n3. Access our video library',
  join_button_text: '📢 Join Channels',
  check_button_text: '✅ Check Join',
  videos_button_text: '📚 See Videos',
  back_button_text: '⬅️ Back',
  panel_button_text: '⚙️ Admin Panel',
  folders_button_text: '📁 Folders',
  storage_channel_id: '',
  bot_language: 'en',
  content_auto_delete_minutes: '0',
  referral_requirement_enabled: 'false',
  referral_daily_requirement: '0',
  referral_timezone: 'Asia/Calcutta',
};

async function getSetting(key) {
  const { data, error } = await supabase
    .from('settings')
    .select('value')
    .eq('key', key)
    .maybeSingle();
  if (error) throw error;
  if (data === null) return DEFAULTS[key] ?? null;
  return data.value;
}

async function getAllSettings() {
  const { data, error } = await supabase.from('settings').select('key, value');
  if (error) throw error;
  const map = {};
  for (const row of data) map[row.key] = row.value;
  return { ...DEFAULTS, ...map };
}

async function setSetting(key, value, updatedBy) {
  const { error } = await supabase
    .from('settings')
    .upsert({ key, value: String(value), updated_by: updatedBy, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw error;
}

module.exports = { getSetting, getAllSettings, setSetting, DEFAULTS };
