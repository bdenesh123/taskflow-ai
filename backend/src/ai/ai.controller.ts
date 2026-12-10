import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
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

  @Get('conversations')
  async listConversations(@CurrentUser('sub') userId: string) {
    return this.aiService.listConversations(userId);
  }

  @Get('conversations/:id')
  async getConversation(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
  ) {
    return this.aiService.getConversation(userId, id);
  }

  @Delete('conversations/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteConversation(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
  ): Promise<void> {
    await this.aiService.deleteConversation(userId, id);
  }

  @Post('chat/retry')
  async retryChat(
    @CurrentUser('sub') userId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ conversation_id: string; response: string }> {
    return this.aiService.retryFailedResponse(
      userId,
      this.requireIdempotencyKey(idempotencyKey),
    );
  }

  @Post('chat')
  async chat(
    @CurrentUser('sub') userId: string,
    @Body() dto: ChatDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ conversation_id: string; response: string }> {
    return this.aiService.generateResponse(
      userId,
      dto,
      this.requireIdempotencyKey(idempotencyKey),
    );
  }

  private requireIdempotencyKey(idempotencyKey?: string): string {
    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      throw new BadRequestException('Idempotency-Key header is required');
    }

    if (idempotencyKey.length > 128) {
      throw new BadRequestException(
        'Idempotency-Key header must not exceed 128 characters',
      );
    }

    return idempotencyKey;
  }
}
