import { createHash } from 'node:crypto';

export interface AiRequestFingerprintInput {
  message: string;
  conversation_id?: string | null;
  project_id?: string | null;
}

export function createAiRequestFingerprint(
  input: AiRequestFingerprintInput,
): string {
  const payload = JSON.stringify({
    message: input.message,
    conversation_id: input.conversation_id ?? null,
    project_id: input.project_id ?? null,
  });

  return createHash('sha256').update(payload).digest('hex');
}
