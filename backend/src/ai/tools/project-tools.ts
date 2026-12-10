import type OpenAI from 'openai';

export const listMyProjectsDeclaration: OpenAI.Responses.FunctionTool = {
  type: 'function',
  name: 'list_my_projects',
  description:
    "List all non-deleted projects accessible to the authenticated user. Use when asked to show or identify the user's projects; this tool does not require arguments.",
  parameters: {
    type: 'object',
    properties: {},
    required: [],
    additionalProperties: false,
  },
  strict: true,
};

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
