const { Bot } = require('grammy');
const env = require('../config/env');

const bot = new Bot(env.botToken);

// Expose raw API for cases where we need it outside of middleware context
const api = bot.api;

module.exports = { bot, api };
