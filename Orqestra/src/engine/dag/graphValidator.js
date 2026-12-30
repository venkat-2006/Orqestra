function validateUniqueIds(workflowConfig) {
  const ids = new Set();

  for (const step of workflowConfig.steps) {

    if (ids.has(step.id)) {
      throw new Error(
        `Duplicate step id: ${step.id}`
      );
    }

    ids.add(step.id);
  }
}

function validateDependencies(workflowConfig) {

  const ids = new Set(
    workflowConfig.steps.map(
      step => step.id
    )
  );

  for (const step of workflowConfig.steps) {

    const dependencies =
      step.depends_on || [];

    for (const dep of dependencies) {

      if (!ids.has(dep)) {
        throw new Error(
          `Step ${step.id} depends on unknown step ${dep}`
        );
      }
    }
  }
}

function buildGraph(workflowConfig) {

  const graph = Object.create(null);

  for (const step of workflowConfig.steps) {

    graph[step.id] =
      step.depends_on || [];
  }

  return graph;
}

function detectCycles(workflowConfig) {

  const graph =
    buildGraph(workflowConfig);

  const visited = new Set();

  const visiting = new Set();

  function dfs(node) {

    if (visiting.has(node)) {
      throw new Error(
        'Cycle detected'
      );
    }

    if (visited.has(node)) {
      return;
    }

    visiting.add(node);

    for (const dep of graph[node]) {
      dfs(dep);
    }

    visiting.delete(node);

    visited.add(node);
  }

  for (const node of Object.keys(graph)) {
    dfs(node);
  }
}

function validateWorkflowGraph(workflowConfig) {

  validateUniqueIds(workflowConfig);

  validateDependencies(workflowConfig);

  detectCycles(workflowConfig);
  const steps = new Map(workflowConfig.steps.map(step => [step.id, step]));
  for (const step of steps.values()) {
    if (step.join !== undefined && (step.join !== 'any-selected' || (step.depends_on?.length ?? 0) < 2)) {
      throw new Error('An any-selected join requires at least two dependencies');
    }
    if (step.when !== undefined && (!step.when || Object.keys(step.when).length !== 2 ||
        !step.depends_on?.includes(step.when.branch) || steps.get(step.when.branch)?.type !== 'branch' ||
        !['then', 'else'].includes(step.when.path))) {
      throw new Error('A step must select then or else from a direct branch dependency');
    }
  }
}

module.exports = {
  validateWorkflowGraph
};
