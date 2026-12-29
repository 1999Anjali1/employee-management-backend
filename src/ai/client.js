const config = require('../config');
const { AppError } = require('../lib/errors');

const enabled = () => Boolean(config.ai.apiKey);

/** Calls any OpenAI-compatible API. The provider and model are settings, because models get retired. */
async function complete(body) {
  let response;
  try {
    response = await fetch(`${config.ai.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.ai.apiKey}` },
      body: JSON.stringify({ model: config.ai.model, temperature: 0.2, ...body }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new AppError(503, `The AI service did not answer (${err.name}).`);
  }
  if (!response.ok) {
    console.error('AI provider error', response.status, (await response.text()).slice(0, 300));
    throw new AppError(503, 'The AI service is not available right now.');
  }
  const message = (await response.json()).choices?.[0]?.message;
  if (!message) throw new AppError(503, 'The AI service gave an empty answer.');
  return message;
}

module.exports = { enabled, complete };
