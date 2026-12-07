import { Model } from 'objection';
import { AiConversation } from './ai-conversation.model';

export class AiMessage extends Model {
  id!: string;
  conversation_id!: string;
  role!: 'user' | 'assistant';
  content!: string;
  created_at!: Date;
  conversation?: AiConversation;

  static tableName = 'ai_messages';
  static idColumn = 'id';

  static relationMappings = {
    conversation: {
      relation: Model.BelongsToOneRelation,
      modelClass: AiConversation,
      join: {
        from: 'ai_messages.conversation_id',
        to: 'ai_conversations.id',
      },
    },
  };
}
