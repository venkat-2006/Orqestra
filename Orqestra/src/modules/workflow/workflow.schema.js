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
        config: { type: 'object' }
      }
    }
  }
};