const log = (id, message, depends_on = []) => ({ id, type: 'log', message, depends_on });
const collect = (id, depends_on) => ({ id, type: 'collect', depends_on });

export const catalog = [
  { id: 'parallel', name: 'Parallel data processing', category: 'Parallel processing', difficulty: 'Intermediate',
    description: 'Run two independent report steps and collect their results before writing a summary.',
    output: 'Two branch results in a single collection.',
    steps: [log('fetch-events', 'Events ready'), log('fetch-usage', 'Usage ready'),
      collect('merge-results', ['fetch-events','fetch-usage']), log('publish-summary','Summary ready',['merge-results'])] },
  { id: 'scheduled', name: 'Scheduled health check', category: 'Scheduling', difficulty: 'Intermediate',
    description: 'Check an allowlisted HTTPS endpoint every weekday and capture the result.',
    requirements: 'Allowlist the destination before running. The schedule exports paused.',
    output: 'HTTP status and a summary checkpoint.',
    cron: '0 9 * * 1-5',
    steps: [{ id: 'check-health', type: 'http', method:'GET', url:'https://example.com/', timeout:5000 },
      collect('capture-response',['check-health']), log('record-health','Health sample captured',['capture-response'])] },
  { id: 'retry', name:'Failure and retry', category:'Reliability', difficulty:'Intermediate', scenario:'transient',
    description:'Watch one simulated attempt back off and retry before a dependent step starts.',
    requirements:'The failure injection belongs to the demo. The exported workflow uses normal log actions.',
    output:'A successful retry and recorded attempt history.',
    steps:[log('request-report','Report received'), log('record-report','Report recorded',['request-report'])] },
  { id:'failure', name:'Dependency failure', category:'Reliability', difficulty:'Intermediate',scenario:'permanent',
    description:'A failed branch blocks its descendants while an independent branch completes.',
    requirements:'Failure is simulated. An ordinary step failure does not automatically enter the DLQ.',
    output:'One failed branch, one successful branch, and skipped dependents.',
    steps:[log('prepare-export','Export ready'),log('archive-audit','Audit ready'),
      collect('collect-export',['prepare-export']),log('finish-export','All done',['collect-export','archive-audit'])] },
  { id:'idempotency', name:'API idempotency',category:'Developer utilities',difficulty:'Beginner',
    description:'Send the same key twice to retrieve one execution identity. Try a different request with that key.',
    output:'One accepted execution, an identical receipt, and a conflict response.',
    steps:[log('accept-request','Request recorded'),collect('return-receipt',['accept-request'])] },
  { id:'hello', name:'Hello Orqestra',category:'Getting started',difficulty:'Beginner',
    description:'Create your first manual workflow and inspect its persisted output.',
    output:'A log message and its collected result.',
    steps:[log('say-hello','Hello from Orqestra'),collect('collect-hello',['say-hello'])] },
  { id:'projection', name:'Select fields from a report',category:'Data transformation',difficulty:'Beginner',
    description:'Keep only named fields from a prior step and inspect which fields were missing.',
    requirements:'Uses local log and select-fields actions. No network access or credentials are needed.',
    output:'The original message and an explicit list of absent fields.',
    steps:[log('make-report','Report ready'),
      { id:'select-fields',type:'select-fields',fields:['message','region'],depends_on:['make-report'] }] },
  { id:'typed-report', name:'Prepare a report request',category:'Data transformation',difficulty:'Beginner',
    description:'Collect a region and reporting period, then shape them into a structured result.',
    requirements:'Provide a region when running the workflow. Use non-secret values. All actions run locally.',
    output:'An object containing the region and reporting period.', demoInputs:{ region:'west',days:7 },
    inputs:[{ name:'region',type:'string',required:true },{ name:'days',type:'integer',default:7 }],
    steps:[{ id:'parameters',type:'workflow-inputs' },
      { id:'report-request',type:'select-fields',fields:['region','days'],depends_on:['parameters'] }] }
];

export const templateById = id => catalog.find(item => item.id === id);
export const workflowDocument = (template, steps = template.steps) => ({
  apiVersion: 'orqestra/v1', kind: 'Workflow',
  spec: { name: template.name, trigger_type: template.cron ? 'cron' : 'manual',
    ...(template.cron && { cron_expression: template.cron, schedule_enabled: false }),
    config: { steps, ...(template.inputs && { inputs: template.inputs }) } }
});
