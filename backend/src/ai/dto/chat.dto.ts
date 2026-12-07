import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class ChatDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'message must not be empty or whitespace' })
  @MaxLength(4000)
  message!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, {
    message: 'conversation_id must contain only digits',
  })
  conversation_id?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, {
    message: 'project_id must contain only digits',
  })
  project_id?: string;
}
