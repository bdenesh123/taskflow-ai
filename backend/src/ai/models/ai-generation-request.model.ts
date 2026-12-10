import { Model } from 'objection';

export type AiGenerationProcessingStage = 'claimed' | 'provider_started';

export class AiGenerationRequest extends Model {
  id!: string;
  user_id!: string;
  idempotency_key!: string;
  request_hash!: string;
  conversation_id!: string;
  user_message_id!: string;
  assistant_message_id!: string | null;
  status!: 'pending' | 'completed' | 'failed';
  processing_stage!: AiGenerationProcessingStage | null;
  tool_operations_started!: boolean;
  error_code!: string | null;
  created_at!: Date;
  updated_at!: Date;

  static tableName = 'ai_generation_requests';
  static idColumn = 'id';
}
