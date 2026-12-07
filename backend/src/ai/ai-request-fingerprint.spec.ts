import { createAiRequestFingerprint } from './ai-request-fingerprint';

describe('createAiRequestFingerprint', () => {
  const baseInput = {
    message: 'Summarize the project',
    conversation_id: '123',
    project_id: '456',
  };

  it('returns the same hash for identical payloads', () => {
    expect(createAiRequestFingerprint(baseInput)).toBe(
      createAiRequestFingerprint({ ...baseInput }),
    );
  });

  it('returns different hashes for different messages', () => {
    expect(
      createAiRequestFingerprint({
        ...baseInput,
        message: 'Summarize the tasks',
      }),
    ).not.toBe(createAiRequestFingerprint(baseInput));
  });

  it('returns different hashes for different conversation IDs', () => {
    expect(
      createAiRequestFingerprint({
        ...baseInput,
        conversation_id: '789',
      }),
    ).not.toBe(createAiRequestFingerprint(baseInput));
  });

  it('returns different hashes for different project IDs', () => {
    expect(
      createAiRequestFingerprint({
        ...baseInput,
        project_id: '789',
      }),
    ).not.toBe(createAiRequestFingerprint(baseInput));
  });

  it('normalizes undefined optional IDs to null', () => {
    const omittedIds = createAiRequestFingerprint({
      message: baseInput.message,
    });

    expect(
      createAiRequestFingerprint({
        message: baseInput.message,
        conversation_id: null,
        project_id: null,
      }),
    ).toBe(omittedIds);
    expect(
      createAiRequestFingerprint({
        message: baseInput.message,
        conversation_id: undefined,
        project_id: null,
      }),
    ).toBe(omittedIds);
    expect(
      createAiRequestFingerprint({
        message: baseInput.message,
        conversation_id: null,
        project_id: undefined,
      }),
    ).toBe(omittedIds);
  });

  it('returns different hashes when message whitespace differs', () => {
    expect(
      createAiRequestFingerprint({
        ...baseInput,
        message: ' Summarize the project',
      }),
    ).not.toBe(createAiRequestFingerprint(baseInput));
  });

  it('returns a 64-character hexadecimal SHA-256 digest', () => {
    expect(createAiRequestFingerprint(baseInput)).toMatch(/^[a-f0-9]{64}$/);
  });
});
