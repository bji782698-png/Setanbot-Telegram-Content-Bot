// PATH: telegram-bot/src/utils/buttonColors.js
// Auto-colors every inline button (Telegram Bot API `style` field):
//   success = green, primary = blue, danger = red
// Works for ALL keyboards in the bot automatically. To force a color on one
// button manually, set `style` on it yourself and it will not be overridden.

const RED = /(🗑|❌|⛔|🚫|🛑|\b(delete|remove|reject|cancel|block|disable|ban|stop|clear|reset)\b)/i;
const GREEN = /(✅|🟢|➕|💳|🛒|💰|🎁|\b(enable|add|create|approve|accept|buy|save|confirm|unblock|upload|next|done|check|access|join|start|deposit)\b)/i;

// Buttons that should stay plain (keypad digits etc.)
const PLAIN_LABEL = /^(\d|⌫)$/;

function pickStyle(btn) {
  if (btn.style) return btn.style;                 // manual override wins
  const label = String(btn.text || '');
  if (PLAIN_LABEL.test(label.trim())) return undefined;
  if (RED.test(label)) return 'danger';
  // "✅ Unblock" / "✅ Enable" are green, but "⬜"/"✅ perm toggles" fine as green too
  if (GREEN.test(label)) return 'success';
  return 'primary';                                 // everything else blue
}

function colorize(markup) {
  if (!markup || !Array.isArray(markup.inline_keyboard)) return markup;
  return {
    ...markup,
    inline_keyboard: markup.inline_keyboard.map((row) =>
      row.map((btn) => {
        const style = pickStyle(btn);
        return style ? { ...btn, style } : btn;
      })
    ),
  };
}

module.exports = { colorize, pickStyle };
