const {
  buildGraph
} = require('./engine/dag/graphBuilder');

const workflowConfig = {
  steps: [
    {
      id: 'build',
      type: 'log'
    },

    {
      id: 'test',
      type: 'log',
      depends_on: ['build']
    },

    {
      id: 'lint',
      type: 'log',
      depends_on: ['build']
    },

    {
      id: 'deploy',
      type: 'log',
      depends_on: ['test', 'lint']
    }
  ]
};

const graph =
  buildGraph(workflowConfig);

console.log(
  JSON.stringify(
    graph,
    null,
    2
  )
);