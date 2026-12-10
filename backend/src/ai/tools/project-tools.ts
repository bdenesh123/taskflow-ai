import type OpenAI from 'openai';

export const getProjectDetailsDeclaration: OpenAI.Responses.FunctionTool = {
  type: 'function',
  name: 'get_project_details',
  description:
    "Retrieve a project's details when the user asks about its information, description, status, or deadline.",
  parameters: {
    type: 'object',
    properties: {
      projectId: {
        type: 'string',
        description: 'The ID of the project whose details should be retrieved.',
      },
    },
    required: ['projectId'],
    additionalProperties: false,
  },
  strict: true,
};
