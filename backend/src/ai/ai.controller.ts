import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AiService } from './ai.service';
import { ChatDto } from './dto/chat.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@Controller('ai')
@UseGuards(JwtAuthGuard)
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('chat')
  async chat(
    @CurrentUser('sub') userId: string,
    @Body() dto: ChatDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ conversation_id: string; response: string }> {
    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      throw new BadRequestException('Idempotency-Key header is required');
    }

    if (idempotencyKey.length > 128) {
      throw new BadRequestException(
        'Idempotency-Key header must not exceed 128 characters',
      );
    }

    return this.aiService.generateResponse(userId, dto, idempotencyKey);
  }
}
