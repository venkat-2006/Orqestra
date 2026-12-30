const ActionError = require('./ActionError');

function providerRequest(step, url, method) {
  const mode = step.integration;
  if (mode === undefined) return null;
  if (!step.credential || method !== 'POST' || url.search || url.hash) {
    throw new ActionError('Integration needs a versioned credential and an approved POST endpoint');
  }
  const body = step.body;
  if (mode === 'slack-message' && url.href === 'https://slack.com/api/chat.postMessage' &&
      typeof body?.channel === 'string' && /^[CGD][A-Z0-9]{8,31}$/.test(body.channel) &&
      typeof body?.text === 'string' && body.text.length >= 1 && body.text.length <= 3000) {
    return { mode, body: { channel: body.channel, text: body.text, mrkdwn: false, unfurl_links: false, unfurl_media: false } };
  }
  if (mode === 'discord-webhook' && url.origin === 'https://discord.com' && /^\/api\/v10\/webhooks\/\d{16,22}$/.test(url.pathname) &&
      typeof body?.content === 'string' && body.content.length >= 1 && body.content.length <= 2000) {
    return { mode, body: { content: body.content, allowed_mentions: { parse: [] } } };
  }
  throw new ActionError('Invalid notification endpoint or message payload');
}

module.exports = providerRequest;
