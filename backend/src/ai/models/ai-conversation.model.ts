import { Model } from 'objection';
import { User } from '../../users/models/user.model';

export class AiConversation extends Model {
  id!: string;
  user_id!: string;
  project_id!: string | null;
  title!: string | null;
  created_at!: Date;
  updated_at!: Date;
  deleted_at!: Date | null;
  user?: User;

  static tableName = 'ai_conversations';

  static idColumn = 'id';

  static relationMappings = {
    user: {
      relation: Model.BelongsToOneRelation,
      modelClass: User,
      join: {
        from: 'ai_conversations.user_id',
        to: 'users.id',
      },
    },
  };
}
