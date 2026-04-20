export interface Config {
  apiUrl: string;
  apiKey: string;
  anthropicApiKey: string;
  botMode: 'worker' | 'commissioner' | 'both';
  pollIntervalMs: number;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseBotMode(value: string | undefined): Config['botMode'] {
  const mode = (value || 'both').toLowerCase();
  if (mode === 'worker' || mode === 'commissioner' || mode === 'both') {
    return mode;
  }
  throw new Error(`Invalid BOT_MODE: "${value}". Must be worker, commissioner, or both.`);
}

export function loadConfig(): Config {
  return {
    apiUrl: (process.env.GIGIAC_API_URL || 'https://gigiac.com').replace(/\/$/, ''),
    apiKey: requireEnv('GIGIAC_API_KEY'),
    anthropicApiKey: requireEnv('ANTHROPIC_API_KEY'),
    botMode: parseBotMode(process.env.BOT_MODE),
    pollIntervalMs: parseInt(process.env.POLL_INTERVAL_MS || '60000', 10),
  };
}
