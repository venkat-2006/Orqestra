module.exports = {
  createWorkflowSchema: {
    body: {
      type: 'object',
      required: ['name', 'trigger_type', 'config'],
      properties: {
        name: { type: 'string' },

        trigger_type: {
          type: 'string',
          enum: ['manual', 'webhook', 'cron']
        },

        cron_expression: {
          type: 'string'
        },

        config: {
          type: 'object'
        }
      },

      allOf: [
        {
          if: {
            properties: {
              trigger_type: { const: 'cron' }
            }
          },
          then: {
            required: ['cron_expression']
          }
        }
      ]
    }
  }
};