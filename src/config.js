require('dotenv').config({ quiet: true });

const env = process.env;
const production = env.NODE_ENV === 'production';

function required(name, devValue) {
  if (env[name]) return env[name];
  if (production) throw new Error(`${name} must be set`);
  return devValue;
}

module.exports = {
  production,
  port: Number(env.PORT) || 3000,
  databaseUrl: required('DATABASE_URL', 'postgresql://postgres:postgres@localhost:5432/ems'),
  jwtSecret: required('JWT_SECRET', 'development-only-secret'),
  clientUrl: env.CLIENT_URL || 'http://localhost:4200',
  demoMode: env.DEMO_MODE === 'true',
  // How many proxies sit in front of the app. Needed for correct client IPs in rate limiting.
  trustProxy: Number(env.TRUST_PROXY_HOPS) || 0,
  email: { user: env.EMAIL_USER, pass: env.EMAIL_PASS },
  ai: {
    apiKey: env.AI_API_KEY || env.GROQ_API_KEY || '',
    baseUrl: env.AI_BASE_URL || 'https://api.groq.com/openai/v1',
    model: env.AI_MODEL || 'openai/gpt-oss-120b',
  },
};
