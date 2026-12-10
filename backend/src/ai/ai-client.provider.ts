import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';

export const OPENAI_CLIENT = Symbol('OPENAI_CLIENT');

export function createOpenAiClient(config: ConfigService): OpenAI {
  const apiKey = config.get<string>('OPENAI_API_KEY')?.trim();
  if (!apiKey) {
    throw new Error('Missing required environment variable: OPENAI_API_KEY');
  }

  return new OpenAI({
    apiKey,
    maxRetries: 0,
  });
}
