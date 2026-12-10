import { validate } from 'class-validator';
import { ChatDto } from './chat.dto';

describe('ChatDto', () => {
  it('accepts a 2,000-character message', async () => {
    const dto = Object.assign(new ChatDto(), {
      message: 'a'.repeat(2000),
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects a 2,001-character message', async () => {
    const dto = Object.assign(new ChatDto(), {
      message: 'a'.repeat(2001),
    });

    const errors = await validate(dto);

    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          property: 'message',
          constraints: expect.objectContaining({
            maxLength: expect.any(String),
          }),
        }),
      ]),
    );
  });
});
