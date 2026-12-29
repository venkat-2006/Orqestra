module.exports = {
  createWorkflowSchema: {
    body: {
      type: 'object',
      required: ['name', 'trigger_type', 'config'],

      properties: {
        name: {
          type: 'string'
        },

        trigger_type: {
          type: 'string',
          enum: ['manual', 'webhook', 'cron']
        },

        cron_expression: {
          type: 'string'
        },

        schedule_enabled: {
          type: 'boolean'
        },

        config: {
          type: 'object',
          required: ['steps'],

          properties: {
            steps: {
              type: 'array',

              items: {
                type: 'object',

                required: ['id', 'type'],

                properties: {
                  id: {
                    type: 'string'
                  },

                  type: {
                    type: 'string'
                  },

                  depends_on: {
                    type: 'array',

                    items: {
                      type: 'string'
                    }
                  }
                },

                additionalProperties: true
              }
            }
          }
        }
      },

      allOf: [
        {
          if: {
            properties: {
              trigger_type: {
                const: 'cron'
              }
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
