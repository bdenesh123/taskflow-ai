import type OpenAI from 'openai';

export const getTasksDeclaration: OpenAI.Responses.FunctionTool = {
  type: 'function',
  name: 'get_tasks',
  description:
    'Retrieve all active tasks belonging to a specific project. ' +
    'Use this when the user asks to view, list, or check tasks in a project.',
  parameters: {
    type: 'object',
    properties: {
      projectId: {
        type: 'string',
        description: 'The ID of the project whose tasks should be retrieved.',
      },
    },
    required: ['projectId'],
    additionalProperties: false,
  },
  strict: true,
};
