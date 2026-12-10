import apiClient from "./client.js";

export interface AiChatRequest {
  message: string;
  conversation_id?: string;
  project_id?: string;
}

export interface AiChatResponse {
  conversation_id: string;
  response: string;
}

export interface AiChatErrorResponse {
  accepted?: true;
  conversation_id?: string;
  message?: string | string[];
  retryable?: boolean;
}

export interface AiConversation {
  id: string;
  title: string | null;
  project_id: string | null;
  updated_at: string;
}

export interface AiConversationMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

export interface AiConversationDetail {
  id: string;
  title: string | null;
  project_id: string | null;
  created_at: string;
  updated_at: string;
  messages: AiConversationMessage[];
}

export async function sendAiChat(
  request: AiChatRequest,
  idempotencyKey: string,
): Promise<AiChatResponse> {
  const response = await apiClient.post<AiChatResponse>("/ai/chat", request, {
    headers: {
      "Idempotency-Key": idempotencyKey,
    },
  });

  return response.data;
}

export async function retryAiChat(
  idempotencyKey: string,
): Promise<AiChatResponse> {
  const response = await apiClient.post<AiChatResponse>(
    "/ai/chat/retry",
    undefined,
    {
      headers: {
        "Idempotency-Key": idempotencyKey,
      },
    },
  );

  return response.data;
}

export async function getAiConversations(): Promise<AiConversation[]> {
  const response = await apiClient.get<AiConversation[]>("/ai/conversations");

  return response.data;
}

export async function getAiConversation(
  id: string,
): Promise<AiConversationDetail> {
  const response = await apiClient.get<AiConversationDetail>(
    `/ai/conversations/${id}`,
  );

  return response.data;
}

export async function deleteAiConversation(id: string): Promise<void> {
  await apiClient.delete(`/ai/conversations/${id}`);
}
